// Integration adapters. Only call from the verified host and only with its
// current session. Never use a grant or an incoming phone flag to authenticate.
import {records} from '../../src/sync/protocol.ts'
import {requirePilot} from './study.mjs'

export async function achievementInput(study){
  const {owner,replica}=study
  const before=await study.store.read()
  const state=await study.status()
  const data=await replica.snapshot()
  const rows=records(data.journal)
  const history=[],acceptedPhone=new Set(),pending=new Set(state.overlaps.flatMap(x=>x.ids))
  for(const op of data.journal.changes){
    if(op.entityType!=='focus'||op.action!=='create')continue
    const row=rows.get(op.entityId)
    if(row.deleted)continue
    const run=state.evidence.find(r=>r.id===op.entityId&&r.revision===row.revision)
    if(!run||row.fields.source!=='timer'){pending.add(op.entityId);continue}
    const source=op.origin==='android'?'phone':'pc'
    const {start,end,breaks,zone,subjectId}=row.fields
    // Integrity of the authenticated source takes precedence over an origin label.
    if((source==='phone'&&op.deviceId!=='phone1')||(source==='pc'&&op.deviceId!=='pc1')){
      pending.add(op.entityId)
      continue
    }
    if(source==='phone')acceptedPhone.add(op.entityId)
    history.push({id:op.entityId,subjectId,source,interval:{start,end,breaks,zone,subjectId,source},
      durationMinutes:run.spans.reduce((sum,s)=>sum+s.end-s.start,0)/60000,qualityRating:0})
  }
  requirePilot(!owner.signal.aborted&&before?.revision===(await study.store.read())?.revision)
  return {scope:{owner:owner.uid,workspace:owner.workspace},history,review:{acceptedPhone,pending},
    replicaRevision:before?.revision??0}
}

// Invoke after A confirms its ledger. B decides when to present or dismiss.
// This is a per-device receipt. It does not imply cross-device announcement consensus.
export async function recordDelivery(study,event,kind){
  const owner=study.owner
  requirePilot(!owner.signal.aborted&&event?.schema_version===1&&event.owner===owner.uid&&
    event.workspace===owner.workspace&&event.historical===false&&typeof event.grant_key==='string')
  const key=JSON.parse(event.grant_key)
  requirePilot(Array.isArray(key)&&key.length===5&&key[0]===event.owner&&key[1]===event.workspace&&
    key[2]===event.achievement_id&&key[3]===event.tier&&JSON.stringify(key)===event.grant_key)
  return study.receipt(event.grant_key,kind)
}

// Proposed host contract for D. The release lead provides the actual native
// writer barrier and holds it across this check and installer handoff.
export function acceptCheckpoint(fence,receipt){
  requirePilot(fence && receipt && fence.frozen===true && fence.flushed===true &&
    Number.isSafeInteger(fence.epoch)&&fence.epoch>0 && Number.isSafeInteger(fence.revision)&&fence.revision>=0 &&
    Number.isSafeInteger(fence.pending)&&fence.pending>=0 && fence.pendingDurable===true &&
    typeof fence.ownerKey==='string'&&fence.ownerKey.length>0 && fence.schema===1 &&
    typeof fence.digest==='string'&&/^[0-9a-f]{64}$/.test(fence.digest) &&
    ['ownerKey','epoch','revision','pending','schema','digest'].every(k=>receipt[k]===fence[k])&&
    receipt.verified===true && receipt.readableByTarget===true && receipt.restoredDigest===fence.digest)
  return true
}
