// The pair log lives in the same private CAS row as the replica, so a mode
// switch, local edit or competing approval invalidates a stale seed attempt.
// Pair secrets stay exclusively in the protected peer vault.
export function boundPairStore(replicaStore,owner,pairId,peer) {
  let activation
  async function current(){
    owner.signal.throwIfAborted()
    const row=await replicaStore.read()
    owner.signal.throwIfAborted()
    const data=row?.data
    if (!data || data.project!==owner.project || data.journal.ownerUid!==owner.uid ||
        data.journal.workspaceId!==owner.workspace || data.mode.kind!=='peer' ||
        data.mode.pairId!==pairId || data.mode.peerId!==peer.deviceId ||
        peer.uid!==owner.uid || peer.workspace!==owner.workspace || peer.project!==owner.project)
      throw Error('Inactive pair')
    activation??=data.activation
    if (data.activation!==activation) throw Error('Pair session changed')
    return structuredClone(row)
  }
  function pair(data){
    const logs=data.pairJournals??[]
    const rows=logs.filter(r=>r.data.pairId===pairId)
    if (rows.length>1) throw Error('Ambiguous pair')
    return rows[0]
  }
  async function replace(replicaRevision,expected,nonce,value,check){
    const {data,revision}=await current()
    if ((replicaRevision!==undefined && revision!==replicaRevision) ||
        (pair(data)?.revision??0)!==expected || value.pairId!==pairId) throw Error('Stale pair')
    const keep=(data.pairJournals??[]).filter(r=>r.data.pairId!==pairId)
    data.pairJournals=[...keep,{revision:expected+1,data:value}]
    check()
    const saved=await replicaStore.save(revision,nonce,data)
    check()
    if (saved!==revision+1) throw Error('Refresh replica')
    return expected+1
  }
  return {
    readReplica:current,
    async read(){return pair((await current()).data)},
    save:(expected,nonce,value,check)=>replace(undefined,expected,nonce,value,check),
    seed:(revision,expected,value,check)=>replace(revision,expected,crypto.randomUUID(),value,check),
  }
}
