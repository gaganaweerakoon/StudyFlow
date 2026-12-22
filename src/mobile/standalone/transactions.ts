import {validateFiles} from './files';
import {categories} from '../../companion/records';
import {decodePhone,encodePhone,project} from './projection';
import {backup,copies,type workspace} from './storage';
import {freshJournal,recordChanges} from './journal';
import type {Client,Plan} from './client';
import {schema,type Data} from './model';

type Store=Awaited<ReturnType<typeof workspace>>;
type Reply=Awaited<ReturnType<Client['send']>>;
export async function prepare(store:Store,source:Data,reply:Extract<Reply,{action:'prepare'}>,
  live:boolean,check:()=>void,plan?:Plan){
  // Editors construct fields in UI order. Compare the same validated shape
  // as IndexedDB and the decoded peer, including File versus Blob wrappers.
  source=schema.parse(source);
  const {phoneRev:rev,tx,pc,raw,choices,planId,reviewed}=reply;
  const state=store.journal();
  if(!state.peer||state.pc!==pc||state.rev!==rev||state.receipt||state.baseline===tx)
    throw Error('Refresh the phone before preparing changes.');
  const next=decodePhone(raw);
  await validateFiles(next.notes);
  const changes=(await recordChanges(freshJournal(),source,{...source,...next})).pending;
  if(reviewed){
    if(!plan||plan.id!==planId||plan.phoneRev!==rev||plan.pcRev!==reply.pcRev)
      throw Error('Approval does not match the current review.');
    const approved=new Map<string,string>();
    for(const [id,choice] of Object.entries(choices)){
      const row=plan.rows.find(r=>r.id===id);
      if(!row?.options.includes(choice)||row.kind==='unsupported')throw Error('Invalid approval.');
      approved.set(row.key,choice);
    }
    // Keep-both creates one new ID for the exact original phone row.
    const copiesNeeded=new Set([...approved].filter(([,v])=>v==='both').map(([k])=>k));
    for(const change of changes){
      const choice=approved.get(change.key);
      if(choice&&choice!=='phone')continue;
      const category=categories.find(k=>change.key.startsWith(k+'/'));
      if(!category||change.deleted)throw Error('Deferred record changed.');
      const added=next[category].find(row=>category+'/'+row.id===change.key);
      const original=source[category].find(row=>copiesNeeded.has(category+'/'+row.id)&&
        JSON.stringify({...row,id:added?.id})===JSON.stringify(added));
      if(!added||!original||source[category].some(row=>row.id===added.id))
        throw Error('Deferred record changed.');
      copiesNeeded.delete(category+'/'+original.id);
    }
    if(copiesNeeded.size)throw Error('Missing retained phone copy.');
  }else{
    if(changes.some(op=>op.deleted||op.key.startsWith('exceptions/')))throw Error('Review required for removals.');
    for(const log of next.logs){
      const prior=source.logs.find(row=>row.id===log.id);
      if(JSON.stringify(prior?.handoff)!==JSON.stringify(log.handoff))
        throw Error('Review timer transfers first.');
    }
    const prior=JSON.parse(await encodePhone(source)).notes;
    const assets=(rows:typeof prior)=>rows.filter((n:Data['notes'][number])=>n.assets.length)
      .map((n:Data['notes'][number])=>[n.id,n.assets]).sort(([a]:string[],[b]:string[])=>a.localeCompare(b));
    if(JSON.stringify(assets(prior))!==JSON.stringify(assets(JSON.parse(raw).notes)))
      throw Error('Review attachment changes first.');
  }
  if(source.timer&&next.logs.some(row=>row.id===source.timer?.id))throw Error('Finish the current timer first.');
  const selected=Object.keys(choices);
  if(reviewed){
    if(!selected.length)throw Error('No approved changes.');
    const time=await copies.add(source);
    const copy=await copies.read(time);
    if(await backup(copy)!==await backup(source))throw Error('Recovery copy verification failed.');
  }else{
    const before=project(source);
    if(!live && changes.length)
      throw Error('Review required after reconnect.');
    for(const category of categories){
      const ids=new Set(next[category].map(row=>row.id));
      if(before[category].some(row=>!ids.has(row.id)))throw Error('Review required for deletions.');
    }
  }
  check();
  const peer=state.peer;
  await store.transition(rev,j=>{
    check();
    if(j.stage&&j.stage.tx!==tx)throw Error('Resolve the previous transfer first.');
    j.stage={tx,pc,raw,rev,peer,selected,choices,planId};
  });
}

export async function applyCommit(store:Store,reply:Extract<Reply,{action:'commit'}>,check:()=>void){
  return store.transition(reply.phoneRev,(j,current)=>{
    check();
    const stage=j.stage;
    if(!stage||stage.tx!==reply.tx||stage.rev!==j.rev||stage.pc!==reply.pc||
       stage.peer!==j.peer||stage.raw!==reply.raw)throw Error('Unmatched Windows commit. Recovery required.');
    const records=decodePhone(stage.raw);
    j.rev++;
    j.receiptRev=j.rev;
    j.receipt=j.baseline=stage.tx;
    j.applied=stage.selected;
    delete j.stage;
    return {...current,...records,lan:{peer:stage.peer,at:Date.now(),phone:{},pc:{}}};
  });
}
export async function acknowledge(store:Store,tx:string){
  const state=store.journal();
  await store.transition(state.rev,j=>{
    if(j.receipt!==tx||j.baseline!==tx)throw Error('Stale receipt.');
    const applied=new Set(j.applied);
    j.pending=j.pending.filter(op=>op.rev>=(j.receiptRev??j.rev)||!applied.has(op.key));
    delete j.receipt;
    delete j.receiptRev;
    delete j.applied;
  });
}
