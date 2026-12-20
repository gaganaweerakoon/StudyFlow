import {focusStore, type FocusPort} from '../account/nativeStore';
import type {Session, Sessions} from '../account/session';
import {verifyFocusEffect, checkFocusGrant, checkedFocusRequest, sameFocusRequest, type PastFocus, type Permission} from '../assistant/dispatcher';
import {readFocusEvidence, recordApprovedFocus, type OwnerStore} from '../assistant/focusRepository';

export interface InboxGateway {
  // A trusted adapter to C's authorize. Credentials never enter the request or snapshot.
  authorize(session:Session, grantId:string, signal:AbortSignal):Promise<
    {status:'verified';permission:Permission} | {status:'denied'|'unavailable'|'quota'}>;
}

export function bindFocusInbox(sessions:Sessions, s:Session, handle:string, port:FocusPort,
  gateway?:InboxGateway, now=Date.now) {
  sessions.check(s);
  if (!gateway || !handle) return;
  const unchanged=Symbol('unchanged');
  function checkLocal(grants:Permission[], id:string) {
    const local=grants.filter(g=>g.grantId===id);
    if (local.length>1 || local.some(g=>g.revoked!==false)) throw Error('Revoked grant');
  }
  const raw=focusStore(sessions,s,handle,port);
  const listeners=new Set<()=>void>();
  const store:OwnerStore={read:raw.read,async update(session,change){
    try { await raw.update(session,change); }
    catch (err) { if(err===unchanged) return; throw err; }
    for (const notify of listeners) {
      try { notify(); } catch { /* Observers cannot change the commit outcome. */ }
    }
  }};
  async function authorize(c:PastFocus) {
    sessions.check(s);
    const result=await gateway!.authorize(s,c.grantId,s.signal);
    sessions.check(s);
    if (result.status!=='verified') throw new Error('Inbox access unavailable');
    const permission=structuredClone(result.permission);
    checkFocusGrant(s,c,permission,now());
    return permission;
  }
  async function propose(input:PastFocus) {
    const c=checkedFocusRequest(s,input);
    const permission=await authorize(c);
    await store.update(s,d=>{
      checkLocal(d.grants,c.grantId);
      checkFocusGrant(s,c,permission,now());
      const prior=d.reviews.filter(r=>r.request.operationId===c.operationId);
      if (prior.length) {
        if (prior.length!==1 || !sameFocusRequest(prior[0].request,c)) throw Error('Operation collision');
        throw unchanged;
      }
      if (d.study.subjects.filter(id=>id===c.subjectId).length!==1 ||
          d.study.history.some(h=>h.id===c.entityId) ||
          d.study.receipts.some(r=>r.operationId===c.operationId)) throw Error('Stale target');
      d.reviews.push({request:c,state:'pending',expires:now()+300000});
    });
  }
  // This local UI action is deliberately separate from gateway delivery.
  async function review(displayed:PastFocus, decision:'approved'|'declined'|'cancelled') {
    const c=checkedFocusRequest(s,displayed);
    if (!['approved','declined','cancelled'].includes(decision)) throw Error('Invalid decision');
    const lease=decision==='approved'?await authorize(c):undefined;
    await store.update(s,d=>{
      const rows=d.reviews.filter(r=>r.request.operationId===c.operationId);
      const row=rows[0];
      if (rows.length!==1 || !sameFocusRequest(row.request,c) ||
          d.effects.some(e=>e.request.operationId===c.operationId) ||
          !(row.state==='pending' || (decision==='cancelled' && row.state==='approved')))
        throw Error('Stale review');
      if (lease) {
        checkLocal(d.grants,c.grantId);
        checkFocusGrant(s,c,lease,now());
        if (!Number.isSafeInteger(row.expires) || row.expires<=now() ||
            d.study.history.some(h=>h.id===c.entityId)) throw Error('Stale review');
      }
      row.state=decision;
    });
  }
  async function apply(input:PastFocus,route:'independent'|'outbox') {
    const c=checkedFocusRequest(s,input);
    const lease=await authorize(c);
    // Use a fresh, in-memory permission for this one attempt. The persisted
    // grant table must neither substitute for verification nor cache the lease.
    const scoped:OwnerStore={read:store.read,update:(session,change)=>store.update(session,draft=>{
      checkLocal(draft.grants,lease.grantId);
      const count=draft.effects.length;
      const grants=draft.grants;
      draft.grants=[lease];
      try {
        change(draft);
        if (draft.effects.length===count) throw unchanged;
        draft.outcomes=draft.outcomes?.filter(o=>o.operationId!==c.operationId);
      } finally { draft.grants=grants; }
    })};
    try {
      return await recordApprovedFocus(sessions,s,scoped,c,route,now);
    } catch(error) {
      sessions.check(s);
      await store.update(s,d=>{
        if (d.effects.some(e=>e.request.operationId===c.operationId) ||
            !d.reviews.some(r=>r.state==='approved' && sameFocusRequest(r.request,c))) throw unchanged;
        const rows=(d.outcomes??[]).filter(r=>r.operationId!==c.operationId);
        const conflict=d.study.history.some(row=>row.id===c.entityId);
        d.outcomes=[...rows,{operationId:c.operationId,state:conflict?'conflicted':'failed'}];
      });
      throw error;
    }
  }
  async function read(){
    const data=await store.read(s);
    for (const row of data.reviews) {
      checkedFocusRequest(s,row.request);
      if(!Number.isSafeInteger(row.expires)) throw Error('Invalid review');
    }
    for(const {request} of data.effects) {
      const c=checkedFocusRequest(s,request);
      const {record,effect}=readFocusEvidence(s,c.operationId,data);
      verifyFocusEffect(effect,c);
      const reviews=data.reviews.filter(r=>r.request.operationId===c.operationId);
      if (reviews.length!==1 || !sameFocusRequest(reviews[0].request,c) || reviews[0].state!=='approved')
        throw Error('Missing review');
      if(record.entityId!==c.entityId || record.zone!==c.zone || record.subjectId!==c.subjectId ||
          record.startMs!==c.startMs || record.endMs!==c.endMs) throw Error('Unverified history');
    }
    return data;
  }
  return {propose,review,apply,read,subscribe(listener:()=>void) {
    listeners.add(listener);
    return () => {listeners.delete(listener);};
  }};
}
