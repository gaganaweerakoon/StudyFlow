import type { Session } from '../account/session';
import { applyStudy, type StudyState } from '../study/operations';
import { canonical, digest, validate, type Operation } from '../sync/protocol';
import type { Applied, FocusRepository, PastFocus, Permission, Review } from './dispatcher';

// Private owner snapshot. Only projected Operation rows can enter a delivery queue.
export interface FocusSnapshot {
  study: StudyState;
  grants: Permission[];
  reviews: Review[];
  effects: Applied[];
  outbox: Operation[];
  outcomes?: {operationId:string; state:'failed'|'conflicted'}[];
}
export interface OwnerStore {
  // Supply an isolated draft, CAS on success with the original owner epoch.
  update(session: Session, change: (draft: FocusSnapshot) => void): Promise<void>;
  read(session: Session): Promise<FocusSnapshot>;
}
function checkOwner(s: Session, state: StudyState) {
  if (s.signal.aborted || s.project !== state.project || s.uid !== state.ownerUid ||
      s.workspace !== state.workspaceId) throw new Error('Inactive workspace');
}
function one<T>(rows:T[], match:(row:T)=>boolean) {
  const found = rows.filter(match);
  if (found.length > 1) throw new Error('Ambiguous identity');
  return found[0];
}
function interval(c: PastFocus) {
  return {subjectId:c.subjectId,zone:c.zone,start:new Date(c.startMs).toISOString(),
    end:new Date(c.endMs).toISOString(),breaks:[]};
}

// Compute before acquiring the transaction. Never dispatch a projection directly.
async function focusProjection(s: Session, c: PastFocus, createdAt: string) {
  const op: Operation = {protocolVersion:1,operationId:c.operationId,ownerUid:s.uid,workspaceId:s.workspace,
    deviceId:s.device,entityType:'focus',entityId:c.entityId,baseRevision:0,action:'create',
    changedFields:{...interval(c),source:'manual'},origin:'windows',createdAt,payloadDigest:''};
  op.payloadDigest = await digest(op);
  if (await validate(op) || c.endMs-c.startMs > 86400000) throw new Error('Unsupported Focus projection');
  return op;
}

function focusRepository(store: OwnerStore, now = Date.now, envelope?: Operation): FocusRepository {
  const projected = envelope && structuredClone(envelope);
  return {
    async atomic(s, apply) {
      await store.update(s, draft => {
        checkOwner(s,draft.study);
        apply({
          grant:id=>one(draft.grants,g=>g.grantId===id),
          review:id=>one(draft.reviews,r=>r.request.operationId===id),
          applied:id=>one(draft.effects,e=>e.request.operationId===id),
          hasSubject:id=>draft.study.subjects.filter(x=>x===id).length===1,
          revision:id=>one(draft.study.history,h=>h.id===id)?.versions.length ?? 0,
          createPast(c) {
            const state=draft.study;
            if (state.subjects.includes(c.entityId) || [...state.tasks,...state.blocks,...state.goals]
              .some(row=>row.id===c.entityId)) throw new Error('Occupied ID');
            const result=applyStudy(state,{project:s.project,ownerUid:s.uid,workspaceId:s.workspace,
              operationId:c.operationId,baseRevision:state.revision,
              action:{kind:'record',id:c.entityId,past:{...interval(c),source:'pip'}}},now());
            if (result.status!=='prepared') throw new Error('Study operation rejected');
            draft.study=result.next;
          },
          save(effect) {
            draft.effects.push(effect);
            if (projected) draft.outbox.push(projected);
          }
        });
        checkOwner(s,draft.study);
      });
    },
    async committed(s,id) {
      const {study,effects}=await store.read(s);
      return readFocusEvidence(s,id,{study,effects});
    }
  };
}

import { dispatchPastFocus } from './dispatcher';
import type { Sessions } from '../account/session';

export async function recordApprovedFocus(sessions: Sessions, session: Session, store: OwnerStore,
  request: PastFocus, route: 'independent' | 'outbox', now = Date.now) {
  sessions.check(session);
  const command=structuredClone(request);
  const projection=route==='outbox'
    ? await focusProjection(session,command,new Date(now()).toISOString()) : undefined;
  return dispatchPastFocus(sessions,session,focusRepository(store,now,projection),command,now);
}

export function readFocusEvidence(s:Session,id:string,{study,effects}:Pick<FocusSnapshot,'study'|'effects'>) {
  checkOwner(s,study);
  const effect=one(effects,e=>e.request.operationId===id);
  const op=one(study.receipts,r=>r.operationId===id);
  const row=op && one(study.history,h=>h.id===op.entityId);
  // A later correction or cancellation changes the current row, not the
  // immutable evidence backing the original creation receipt.
  const past=row?.versions[0];
  if (!effect || !op || !row || !past || past.source!=='pip' || past.breaks.length ||
      canonical(JSON.parse(op.request)) !== canonical([op.revision-1,{kind:'record',id:row.id,past}]))
    throw new Error('Missing committed effect');
  return {effect,record:{project:study.project,uid:study.ownerUid,workspace:study.workspaceId,
    entityId:row.id,operationId:op.operationId,revision:1,subjectId:past.subjectId,
    startMs:Date.parse(past.start),endMs:Date.parse(past.end),zone:past.zone}};
}
