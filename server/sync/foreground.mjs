import {requireMembership} from '../auth/sync.mjs'
import {emulatorContext} from './emulatorContext.mjs'
import {emulatorExchange} from './exchange.mjs'
import {demo} from '../../src/sync/environment.ts'

// Trusted local emulator host only. No Admin object or raw snapshot crosses
// the invalidation boundary. A listener never writes the replica directly.
export function emulatorForeground(app,auth,db,{sessions,session,getBearer,onStatus,quota}) {
  sessions.check(session)
  if (session.project!==demo || typeof getBearer!=='function' || typeof onStatus!=='function')
    throw Error('Verified emulator host required')
  const context=emulatorContext(app,auth,db,quota)
  const exchange=emulatorExchange(app,auth,db,{quota,owner:session})
  let listener

  async function transport(route,request,signal) {
    if (route?.kind!=='cloud') return {status:'denied'}
    const current=listener
    try {
      const active=AbortSignal.any([signal,session.signal])
      active.throwIfAborted()
      sessions.check(session)
      const bearer=await getBearer(session,active)
      active.throwIfAborted()
      const result=await exchange(bearer,session.workspace,request,{signal:active})
      sessions.check(session)
      if (!active.aborted && current===listener && ['quota','version','denied','rebaseline'].includes(result.status))
        current?.()
      return active.aborted?{status:'denied'}:result
    } catch {return {status:signal.aborted||session.signal.aborted?'denied':'unavailable'}}
  }

  function watch(route,notify,signal) {
    sessions.check(session)
    if (route?.kind!=='cloud' || signal.aborted) throw Error('Inactive cloud route')
    listener?.()
    const controller=new AbortController()
    const active=AbortSignal.any([controller.signal,signal,session.signal])
    let unsubscribe,timer,checking=false,dirty=false
    const stop=()=>controller.abort()
    listener=stop
    active.addEventListener('abort',()=>{
      clearTimeout(timer)
      unsubscribe?.()
      if (listener===stop) listener=undefined
    },{once:true})
    function fail(status) {
      if (active.aborted) return
      stop()
      onStatus(status)
    }
    async function authorize() {
      const bearer=await getBearer(session,active)
      return context.authorized(bearer,session.workspace,active,async(actor,root,tx,charge)=>{
        if (actor.uid!==session.uid || actor.deviceId!==session.device) return {status:'denied'}
        charge({reads:1})
        const member=await tx.get(root.collection('devices').doc(actor.deviceId))
        requireMembership(member.data(),actor,'read',active)
        return {status:'verified',root,expires:actor.expires}
      })
    }
    async function drain() {
      if (checking) return
      checking=true
      try {
        while (dirty && !active.aborted) {
          dirty=false
          const result=await authorize()
          if (active.aborted) return
          if (result.status!=='verified') return fail(result.status)
          sessions.check(session)
          notify()
        }
      } catch {fail('unavailable')}
      finally {checking=false}
    }
    async function start() {
      const result=await authorize()
      if (active.aborted) return
      if (result.status!=='verified') return fail(result.status)
      const remaining=result.expires-Date.now()
      if (remaining<=0) return fail('denied')
      timer=setTimeout(()=>fail('denied'),Math.min(remaining,2147483647))
      unsubscribe=result.root.onSnapshot(()=>{
        if (active.aborted) return
        if (!context.chargeSnapshot()) return fail('quota')
        dirty=true
        void drain()
      },err=>fail(err?.code===8?'quota':[7,16].includes(err?.code)?'denied':'unavailable'))
      if (active.aborted) unsubscribe()
    }
    void start().catch(()=>fail('unavailable'))
    return stop
  }
  return Object.freeze({transport,watch})
}
