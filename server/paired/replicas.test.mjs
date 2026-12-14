import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../../src/account/session.ts'
import {Replica} from '../../src/sync/replica.ts'
import {createLanTestPair,establishLanChannels} from '../../src/sync/lan/test-support.mjs'
import {pairExchange} from './endpoint.mjs'
import {boundPairStore} from './store.mjs'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}

function device(id) {
  const sessions=new Sessions()
  const owner=sessions.open({project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:id,googleSub:'synthetic'})
  let row
  const store={
    async read(){return structuredClone(row)},
    async save(expected,nonce,value){
      if ((row?.revision??0)!==expected) throw Error('Stale CAS')
      row={revision:expected+1,data:structuredClone(value)}
      return row.revision
    },
  }
  return {sessions,owner,store}
}
test('two isolated client replicas converge over authenticated frames and independent mode closes access',async()=>{
  const {host,client}=await createLanTestPair()
  const {hostChannel:h,clientChannel:c}=await establishLanChannels(host,client)
  const pc=device('pc1'),phone=device('phone1')
  const store=boundPairStore(pc.store,pc.owner,h.pairId,h.peer)
  const exchange=pairExchange(pc.owner,h,store)
  const win=new Replica(pc.sessions,pc.owner,pc.store,exchange.local)
  const android=new Replica(phone.sessions,phone.owner,phone.store,async(_,req)=>
    c.openJson(await exchange.receive(await c.sealJson(req))))
  await win.setMode({kind:'peer',peerId:'phone1',pairId:h.pairId})
  await android.setMode({kind:'peer',peerId:'pc1',pairId:h.pairId})
  for (const op of [pilot.operations.subject,pilot.operations.task]) await win.commit(op)
  assert.equal(await win.sync(),'synced')
  assert.equal(await android.sync(),'synced')
  await android.commit(pilot.operations.past)
  assert.equal(await android.sync(),'synced')
  assert.equal(await win.sync(),'synced')
  const a=await win.snapshot(),b=await android.snapshot()
  assert.deepEqual(a.journal,b.journal)
  assert.equal(a.journal.changes.length,3)
  assert.equal(b.routes[0].cursor,3)
  assert.equal(a.routes[0].acks.length,2)
  assert.equal(b.routes[0].acks.length,1)
  await win.setMode('independent')
  await assert.rejects(store.read(),/Inactive/)
  await win.setMode({kind:'peer',peerId:'phone1',pairId:h.pairId})
  await assert.rejects(store.read(),/changed/)
  host.close()
  client.close()
})
