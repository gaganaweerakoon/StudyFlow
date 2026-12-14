import test from 'node:test'
import assert from 'node:assert/strict'
import {desktopSync} from './desktop.ts'

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
function harness({initialHint=false}={}){
  const ownerController=new AbortController()
  const owner={device:'pc1',signal:ownerController.signal}
  let mode={kind:'cloud'},calls=[],watchers=[]
  const sessions={check(s){if(s!==owner||owner.signal.aborted)throw Error('Session expired')}}
  const replica={async snapshot(){return {mode,routes:[]}},async setMode(v){mode=v},sync(trigger){const call={trigger,...deferred()};calls.push(call);return call.promise}}
  const desktop=desktopSync(sessions,owner,replica,{async list(){return {peers:[],deviceName:'PC'}},async revoke(){}},(_mode,notify,signal)=>{const w={notify,signal,removed:false};watchers.push(w);if(initialHint)notify();return ()=>{w.removed=true}})
  return {desktop,calls,watchers,ownerController}
}

test('notifications during final pull are coalesced into a trailing cycle, not lost',async()=>{
  const {desktop,calls,watchers}=harness({initialHint:true})
  const startup=desktop.open();await flush()
  assert.deepEqual(calls.map(c=>c.trigger),['startup'])
  watchers[0].notify();watchers[0].notify();await flush()
  assert.equal(calls.length,1)
  calls[0].resolve('synced');await flush()
  assert.deepEqual(calls.map(c=>c.trigger),['startup','notification'])
  watchers[0].notify();calls[1].resolve('synced');await flush()
  assert.equal(calls.length,3)
  calls[2].resolve('synced');assert.equal(await startup,'synced')
  await flush();assert.equal(calls.length,3)
  watchers[0].notify();await flush();assert.equal(calls.length,4)
  calls[3].resolve('synced');await flush();desktop.stop()
})

test('stop drops queued notifications and stale watcher callbacks',async()=>{
  const {desktop,calls,watchers}=harness()
  const run=desktop.open();await flush();watchers[0].notify();desktop.stop()
  assert.equal(watchers[0].removed,true);assert.equal(watchers[0].signal.aborted,true)
  calls[0].resolve('synced');assert.equal(await run,'stopped')
  watchers[0].notify();await flush();assert.equal(calls.length,1)
})

test('reopen drains previous generation before starting fresh pull',async()=>{
  const {desktop,calls,watchers}=harness()
  const first=desktop.open();await flush();watchers[0].notify()
  const second=desktop.open('foreground');await flush();assert.equal(calls.length,1)
  watchers[0].notify();watchers[1].notify()
  calls[0].resolve('synced');assert.equal(await first,'stopped');await flush()
  assert.deepEqual(calls.map(c=>c.trigger),['startup','foreground'])
  calls[1].resolve('synced');assert.equal(await second,'synced');desktop.stop()
})

test('quota or denial does not cause a busy retry',async()=>{
  const {desktop,calls,watchers}=harness()
  const run=desktop.open();await flush();watchers[0].notify();calls[0].resolve('quota')
  assert.equal(await run,'quota');await flush();assert.equal(calls.length,1);desktop.stop()
})

test('owner abort prevents queued notification from crossing session boundary',async()=>{
  const {desktop,calls,watchers,ownerController}=harness()
  const run=desktop.open();await flush();watchers[0].notify();ownerController.abort()
  calls[0].resolve('synced');assert.equal(await run,'stopped');watchers[0].notify();await flush();assert.equal(calls.length,1)
})
