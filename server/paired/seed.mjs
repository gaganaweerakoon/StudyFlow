// Local-only approval path. Never dispatch this from a peer message.
import {PairBaseline,baselineFingerprint} from '../../src/sync/baseline.ts'
import {canonical,submit} from '../../src/sync/protocol.ts'

export function reviewedSeed(sessions,owner,channel,store) {
  // The same native transaction must read both records under the current
  // handle, then CAS both revisions before saving only the pair journal.
  const read=async()=>{
    sessions.check(owner)
    channel.check()
    const row=await store.readReplica()
    sessions.check(owner)
    channel.check()
    return row.data
  }
  return new PairBaseline(sessions,owner,read,async(plan,signal)=>{
    const check=()=>{
      sessions.check(owner)
      channel.check()
      signal.throwIfAborted()
    }
    check()
    const {peer,pairId}=channel
    const {fingerprint,...fields}=plan
    if (peer.project!==owner.project || peer.uid!==owner.uid || peer.workspace!==owner.workspace ||
        plan.pair.peerId!==peer.deviceId || plan.pair.pairId!==pairId ||
        await baselineFingerprint(fields)!==fingerprint) throw Error('Pair changed')
    const replica=await store.readReplica()
    const state=replica.data
    const recheck=new PairBaseline(sessions,owner,async()=>state,()=>{throw Error("Preview only")})
    const latest=await recheck.preview({source:plan.source,pair:plan.pair,entityIds:plan.entityIds},signal)
    if (latest.fingerprint!==fingerprint) throw Error("Stale approval")
    if (state.activation!==plan.activation || canonical(state.mode)!==canonical(plan.pair) ||
        state.project!==owner.project || state.journal.ownerUid!==owner.uid ||
        state.journal.workspaceId!==owner.workspace) throw Error('Selection changed')
    const source=state.routes.find(r=>canonical(r.route)===canonical(plan.source))
    if (!source || source.paused || source.cursor!==source.entries.length) throw Error('Source unavailable')
    const bound={project:owner.project,ownerUid:owner.uid,workspaceId:owner.workspace,
      hostDevice:owner.device,peerDevice:peer.deviceId,pairId,version:1}
    const row=await store.read()
    const value=row?structuredClone(row.data):{...bound,entries:[]}
    if (Object.entries(bound).some(([k,v])=>value[k]!==v) ||
        value.entries.length!==plan.targetEntries.length || value.entries.length+plan.sourceEntries.length>128)
      throw Error('Target changed')
    const journal={ownerUid:owner.uid,workspaceId:owner.workspace,changes:[]}
    const append=async operation=>{
      check()
      if (![owner.device,peer.deviceId].includes(operation.deviceId)) throw Error('Device changed')
      const before=journal.changes.length
      const receipt=await submit(journal,{uid:owner.uid,workspaceId:owner.workspace,deviceId:operation.deviceId},
        operation,Number.POSITIVE_INFINITY)
      if (receipt.status!=='accepted'||receipt.sequence!==before+1) throw Error('History changed')
      return {operation,revision:receipt.revision,sequence:receipt.sequence}
    }
    for (const [i,entry] of value.entries.entries()) {
      if (entry.operation.payloadDigest!==plan.targetEntries[i] ||
          canonical(entry)!==canonical(await append(entry.operation))) throw Error('Target changed')
    }
    for (const entry of plan.sourceEntries) {
      if (canonical(source.entries[entry.sequence-1])!==canonical(entry) || entry.operation.action==='delete')
        throw Error('Source changed')
      value.entries.push(await append(entry.operation))
    }
    check()
    if (plan.sourceEntries.length) {
      const revision=row?.revision??0
      const saved=await store.seed(replica.revision,revision,value,check)
      check()
      if (saved!==revision+1) throw Error('Refresh pair history')
    }
    return {status:'seeded',count:plan.sourceEntries.length}
  })
}
