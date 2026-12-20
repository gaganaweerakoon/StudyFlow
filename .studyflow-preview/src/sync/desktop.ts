import type {Session,Sessions} from '../account/session.ts'
import type {AccountPort,Device} from '../account/identity.ts'
import type {Replica,ReplicaStore,ReplicaState,Mode,Trigger} from './replica.ts'

const entity='sync:replica:v1'
type Row={revision:number,data:ReplicaState}
export interface DesktopPort {
  read(handle:string):Promise<Row|null>
  commit(handle:string,expected:number,operation:string,value:ReplicaState):
    Promise<{entity:string,operation:string,revision:number}>
}

// B's Boundary is the only native writer. E binds its restricted methods
// once at unlock. Never resolve the currently displayed account on callback.
export function desktopStore(sessions:Sessions, original:Session, handle:string, port:DesktopPort):ReplicaStore {
  const check=()=>{
    sessions.check(original)
    if (!handle) throw Error('Missing verified handle')
  }
  function scope(data:ReplicaState) {
    if (data.project!==original.project || data.journal.ownerUid!==original.uid ||
        data.journal.workspaceId!==original.workspace) throw Error('Wrong workspace')
  }
  return {
    async read(){
      check()
      const row=await port.read(handle)
      check()
      if (row) scope(row.data)
      return structuredClone(row)
    },
    async save(expected,nonce,data){
      check()
      scope(data)
      const operation='sync:'+nonce
      const result=await port.commit(handle,expected,operation,structuredClone(data))
      check()
      if (result.entity!==entity || result.operation!==operation || result.revision!==expected+1)
        throw Error('Invalid native receipt')
      return result.revision
    },
  }
}

type Peers={
  list():Promise<{peers:Device[],deviceName:string}>
  revoke(id:string):Promise<void>
}
type SyncResult=Awaited<ReturnType<Replica['sync']>>
type Watch=(mode:Exclude<Mode,'independent'>,changed:()=>void,signal:AbortSignal)=>()=>void

// One foreground subscription per active route. Watch receives invalidations
// only. Peer revocation and mode changes synchronously stop the old listener.
export function desktopSync(sessions:Sessions, owner:Session, replica:Replica, peers:Peers, watch:Watch) {
  sessions.check(owner)
  let generation=0
  let unsubscribe:(()=>void)|undefined
  let controller:AbortController|undefined
  let lastRun:Promise<SyncResult>|undefined
  function stop(){
    generation++
    controller?.abort()
    controller=undefined
    const remove=unsubscribe
    unsubscribe=undefined
    remove?.()
  }
  owner.signal.addEventListener('abort',stop,{once:true})
  function check(session:Session=owner) {
    sessions.check(session)
    if (session!==owner) throw Error('Wrong session')
  }
  async function open(trigger:Trigger='startup'){
    check()
    stop()
    const current=generation
    const {mode}=await replica.snapshot()
    check()
    if (mode==='independent' || current!==generation) return 'stopped'
    const active=controller=new AbortController()
    const live=()=>current===generation && !active.signal.aborted && !owner.signal.aborted
    const stopIfCurrent=()=>{if (current===generation) stop()}
    let ready=false
    let pending=false
    let running:Promise<SyncResult>|undefined
    // A hint carries no data. If a pull is already running, remember the hint
    // and pull again after it finishes; coalescing into that pull can miss a
    // change committed after its final page was read.
    const run=(first:Trigger):Promise<SyncResult>=>{
      if (running) return running
      const previous=lastRun
      running=(async()=>{
        // Assign the promise before running even with a synchronous watcher.
        await Promise.resolve()
        try {
          // Reopening the same route must not join an older, almost-done pull.
          if (previous) await previous.catch(()=>undefined)
          let next=first
          while (live()) {
            pending=false
            const status=await replica.sync(next, active.signal)
            if (!live()) return 'stopped'
            // Respect pause/error states; retry via an explicit resume or a
            // subsequent connectivity or foreground notification.
            if (!pending || (status!=='synced' && status!=='conflict')) return status
            next='notification'
          }
          return 'stopped'
        } finally { running=undefined }
      })()
      lastRun=running
      return running
    }
    const notify=()=>{
      if (!live()) return
      pending=true
      if (ready && !running) void run('notification').catch(stopIfCurrent)
    }
    let remove:()=>void
    try { remove=watch(mode,notify,active.signal) }
    catch (error) { stopIfCurrent();throw error }
    if (!live()) {remove();return 'stopped'}
    unsubscribe=remove
    ready=true
    return run(trigger)
  }
  const account:Pick<AccountPort,'status'|'revoke'>={
    async status(session){
      check(session)
      const [info,state]=await Promise.all([peers.list(),replica.snapshot()])
      check(session)
      return {deviceName:info.deviceName,peers:info.peers.map(({id,name,revoked})=>({id,name,revoked})),
        mode:state.mode==='independent'?'local':state.mode.kind==='peer'?'paired':'online',
        pending:new Set(state.routes.flatMap(r=>r.pending)).size}
    },
    async revoke(session,id){
      check(session)
      const {peers:known}=await peers.list()
      check(session)
      if (id===owner.device || !known.some(p=>p.id===id && !p.revoked)) throw Error('Unknown peer')
      const current=(await replica.snapshot()).mode
      if (current!=='independent' && current.kind==='peer' && current.peerId===id) stop()
      check(session)
      // Revoke through the protected store first, including any live socket.
      await peers.revoke(id)
      check(session)
      const {mode}=await replica.snapshot()
      if (mode!=='independent' && mode.kind==='peer' && mode.peerId===id) await replica.setMode('independent')
      check(session)
    },
  }
  return {account,open,stop,async select(mode:Mode){
    check()
    stop()
    const current=generation
    await replica.setMode(mode)
    check()
    return current===generation ? open('manual') : 'stopped'
  }}
}

export async function diagnosticExport(replica:Replica,backup:'unknown'|'current'|'stale'|'failed'='unknown'){
  const {mode,routes}=await replica.diagnostics()
  return {version:1,mode,backup:['current','stale','failed'].includes(backup)?backup:'unknown',
    routes:routes.map(({route,pending,oldestPendingMs,failedAcks,conflicts,paused})=>({
      route,pending,oldestPendingMs,failedAcks,conflicts,paused,
      action:paused==='quota'?'Wait for available quota and resume':
        paused==='denied'?'Verify account and device access':
        paused==='version'?'Update both devices':
        paused==='rebaseline'?'Reconcile the full history':
        conflicts?'Review both drafts':paused?'Check connection and retry':'None',
    }))}
}
