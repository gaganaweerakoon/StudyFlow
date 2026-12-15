import test from 'node:test'
import assert from 'node:assert/strict'
import {digest,records} from '../../src/sync/protocol.ts'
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

test('bidirectional tasks, exact occurrence, offline restart and lost reply over authenticated LAN',async t=>{
  const {host,client}=await createLanTestPair()
  t.after(()=>{host.close();client.close()})
  const {hostChannel:h,clientChannel:c}=await establishLanChannels(host,client)
  const pc=device('pc1'),phone=device('phone1')
  const exchange=pairExchange(pc.owner,h,boundPairStore(pc.store,pc.owner,h.pairId,h.peer))
  let offline=false,drop=false,dropped=0
  const windows=()=>new Replica(pc.sessions,pc.owner,pc.store,exchange.local)
  const mobile=()=>new Replica(phone.sessions,phone.owner,phone.store,async(_,request)=>{
    if (offline) throw Error('Offline')
    const reply=await c.openJson(await exchange.receive(await c.sealJson(request)))
    if (drop && request.kind==='push') {dropped++;throw Error('Reply lost after commit')}
    return reply
  },{wait:async()=>{}})
  let win=windows(),android=mobile()
  await win.setMode({kind:'peer',peerId:'phone1',pairId:h.pairId})
  await android.setMode({kind:'peer',peerId:'pc1',pairId:h.pairId})
  const {subject,task,planner}=pilot.operations
  async function write(replica, template, operationId, entityId, baseRevision, action, changedFields){
    const sender=replica===win?{origin:'windows',deviceId:'pc1'}:{origin:'android',deviceId:'phone1'}
    const op={...template,...sender,operationId,entityId,baseRevision,action,changedFields}
    op.payloadDigest=await digest(op)
    assert.equal((await replica.commit(op)).status,'committed')
    return op
  }
  const run=async (...clients)=>{
    for(const replica of clients) assert.equal(await replica.sync('reconnect'),'synced')
  }
  const row=async (replica,id)=>records((await replica.snapshot()).journal).get(id)
  for(const op of [subject,task]) assert.equal((await win.commit(op)).status,'committed')
  const occurrence={...planner.changedFields,taskId:null,seriesId:'series',recurrence:'weekly'}
  for(const date of ['2026-12-15','2026-12-22'])
    await write(win,planner,'add-'+date,'day-'+date,0,'create',{...occurrence,date,originalDate:date})
  await run(win,android)
  assert.equal((await row(android,'T1')).revision,1)
  offline=true
  const created=await write(android,task,'from-phone','T2',0,'create',{...task.changedFields,title:'Mechanics'})
  assert.equal(await android.sync(),'unavailable')
  await write(win,task,'finish','T1',1,'edit',{completed:true})
  android=mobile()
  win=windows()
  assert.deepEqual((await android.snapshot()).routes[0].pending,['from-phone'])
  assert.deepEqual((await win.snapshot()).routes[0].pending,['finish'])
  offline=false
  drop=true
  assert.equal(await android.sync(),'unavailable')
  assert.equal(dropped,3)
  drop=false
  android=mobile()
  await run(win,android)
  assert.equal((await row(android,'T1')).fields.completed,true)
  assert.equal((await row(win,'T2')).revision,1)
  await write(android,task,'reopen','T1',2,'edit',{completed:false})
  await write(android,planner,'move','day-2026-12-15',1,'edit',{date:'2026-12-16',wallTime:'09:30'})
  await run(android,win)
  assert.equal((await row(win,'T1')).fields.completed,false)
  assert.equal((await row(win,'day-2026-12-15')).fields.date,'2026-12-16')
  assert.equal((await row(win,'day-2026-12-22')).revision,1)
  await write(win,task,'edit-phone','T2',1,'edit',{title:'Mechanics revision'})
  await run(win,android)
  assert.equal((await row(android,'T2')).fields.title,'Mechanics revision')
  await write(win,task,'remove-phone','T2',2,'delete',{})
  await run(win,android)
  assert.equal((await android.commit(created)).status,'committed')
  await run(android,win)
  for(const replica of [win,android]){
    const state=await replica.snapshot()
    assert.equal(state.journal.changes.filter(op=>op.operationId==='from-phone').length,1)
    assert.equal(records(state.journal).get('T2').deleted,true)
    assert.deepEqual(state.routes[0].pending,[])
    assert.equal(state.routes[0].cursor,10)
  }
  assert.deepEqual(records((await win.snapshot()).journal),records((await android.snapshot()).journal))
})
