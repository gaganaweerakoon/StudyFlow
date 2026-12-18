import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {openStudy,evidence} from './study.mjs'
import {sqlitePort,deviceKey,dial} from './store.mjs'
import {hostPilot} from './broker.mjs'
import {connectPhone} from './client.mjs'

const at=Date.parse('2026-12-12T23:50:00+05:30')
function fixture(t){
  const folder=mkdtempSync(join(tmpdir(),'study-c-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const key=randomBytes(32)
  const file=p=>join(folder,p+'.sqlite')
  let wall=at
  const clock=()=>({wall,elapsed:wall-at,boot:1})
  const open=(platform,fail)=>sqlitePort(file(platform),key,platform,clock,fail)
  return {open,key,file,tick:minutes=>{wall+=minutes*60000}}
}
test('two SQLite files, signed challenge, TCP pair, dropped completion, restart twice, conflict and revocation',async t=>{
  const f=fixture(t)
  let a,w,pc,phone,server,client,phoneKey,drop=false,lost=0
  const start=async()=>{
    a=f.open('android');w=f.open('windows')
    phoneKey=await deviceKey(a,'signer')
    phone=openStudy('android',a,{wait:async()=>{}})
    pc=openStudy('windows',w)
  }
  async function stop(){
    client?.close();server?.close()
    await phone.close();await pc.close()
  }
  async function pair(){
    let code
    server=await hostPilot({study:pc,port:w,address:'127.0.0.1',phoneKey:phoneKey.publicKey,
      confirm:v=>{code=v.code;return code}})
    const config=server.config
    const network=async(host,port)=>{
      const socket=await dial(host,port)
      return {...socket,async send(frame,reply){
        const answer=await socket.send(frame,reply)
        // First sync frame pulls. Discard the encrypted push reply after
        // server-side acceptance, then prove acceptance in the PC pair journal.
        if(drop && frame.sequence && w.read('replica').data.pairJournals[0].data.entries.some(e=>e.operation.changedFields.completed===true)){
          lost++;drop=false;throw Error('Dropped response')
        }
        return answer
      }}
    }
    client=await connectPhone({study:phone,port:a,key:phoneKey,dial:network,config,confirm:v=>{
      code??=v.code
      return v.code
    }})
  }
  const sync=async(...list)=>{for(const s of list)assert.equal(await s.sync(),'synced')}
  await start()
  t.after(async()=>{client?.close();server?.close();a.close();w.close()})
  await phone.capture('2026-12-12')
  assert.deepEqual((await phone.status()).daily,{})
  await phone.timer('start');f.tick(10);await phone.timer('pause')
  await stop();await start()
  f.tick(5);await phone.timer('resume');f.tick(15);await phone.timer('finish')
  await stop();await start()
  assert.deepEqual((await phone.status()).daily,{'2026-12-12 Asia/Colombo':600,'2026-12-13 Asia/Colombo':900})
  assert.equal((await phone.status()).planned,90)
  assert.deepEqual((await phone.status()).evidence,[])
  await pair()
  assert.equal(await phone.share(),4)
  await sync(phone,pc)
  assert.equal((await pc.status()).task.title,'Mechanics exercise')
  await pc.edit('Windows rename',1)
  await sync(pc,phone)
  assert.equal((await phone.status()).task.title,'Windows rename')
  await phone.edit(null,2)
  drop=true
  assert.equal(await phone.sync(),'unavailable')
  assert.equal(lost,1)
  assert.equal((await phone.status()).pending,1)
  for(let i=0;i<2;i++){
    await stop();await start();await pair();await sync(phone,pc)
    for(const s of [phone,pc]){
      const state=await s.status()
      assert.equal(state.pending,0)
      assert.equal(state.task.revision,3)
      assert.equal(state.task.completed,true)
      assert.equal(state.milestones.length,1)
      assert.equal(state.evidence.length,1)
      assert.deepEqual(state.daily,{'2026-12-12 Asia/Colombo':600,'2026-12-13 Asia/Colombo':900})
      const changes=(await s.replica.snapshot()).journal.changes
      assert.equal(changes.filter(o=>o.entityType==='task'&&o.action==='create').length,1)
      assert.equal(changes.filter(o=>o.changedFields.completed===true).length,1)
      assert.equal(changes.filter(o=>o.entityType==='planner').length,1)
    }
    if(process.env.STUDYFLOW_A_ROOT){
      const {verifyBronze}=await import('./bronze-fixture.mjs')
      const {recordDelivery}=await import('./handshake.mjs')
      const event=await verifyBronze(phone,a)
      assert.deepEqual(await verifyBronze(pc,w),event)
      assert.equal(await recordDelivery(phone,event,'presented'),i===0)
      assert.equal(await recordDelivery(phone,event,'dismissed'),i===0)
      t.diagnostic('A evaluator and durable Bronze ledger verified on both stores')
    }
    assert.equal(await phone.receipt('fixture-grant-key','presented'),i===0)
    assert.equal(await phone.receipt('fixture-grant-key','dismissed'),i===0)
  }
  await phone.edit('Phone draft',3);await pc.edit('PC draft',3)
  await sync(pc);await phone.sync()
  await stop();await start();await pair()
  const [review]=(await phone.status()).reviews
  assert.equal(review.mine,'Phone draft')
  assert.equal(review.other,'PC draft')
  await phone.resolve(review.id,'other')
  await sync(phone,pc)
  assert.equal((await phone.status()).task.title,'PC draft')
  await server.revoke()
  await phone.edit('Retain locally',4)
  assert.notEqual(await phone.sync(),'synced')
  assert.equal((await phone.status()).pending,1)
  const old=phone
  await stop()
  await assert.rejects(old.status())
  await start()
  await assert.rejects(pair())
  assert.equal((await phone.status()).pending,1)
  await stop()
})
test('no write success on full disk, interrupted finish recovery and repeated snapshot restore',async t=>{
  const f=fixture(t)
  let fail='replica'
  const port=f.open('android',name=>{if(fail===name)throw Error('full')})
  const phone=openStudy('android',port)
  await assert.rejects(phone.capture('2026-12-12'),/full/)
  assert.equal(port.read('replica'),null)
  fail=''
  await phone.capture('2026-12-12');await phone.timer('start');f.tick(10)
  fail='replica'
  await assert.rejects(phone.timer('finish'),/full/)
  assert.ok(port.read('timer').data.intent)
  await phone.close()
  assert.throws(()=>sqlitePort(f.file('android'),randomBytes(32),'android'))
  assert.throws(()=>sqlitePort(f.file('android'),f.key,'windows'))
  for(let i=0;i<2;i++){
    const path=f.file('restored'+i)
    copyFileSync(f.file('android'),path)
    const restored=openStudy('android',sqlitePort(path,f.key,'android'))
    await restored.status();await restored.status()
    assert.equal((await restored.replica.snapshot()).journal.changes.length,4)
    await restored.close()
  }
})
test('process killed between SQLite mutation and receipt rolls back',t=>{
  const f=fixture(t)
  const db=f.open('android')
  db.save('sample',0,'n1',{value:1});db.close()
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',`
    import {sqlitePort} from './dev/connected/store.mjs'
    const db=sqlitePort(process.argv[1],Buffer.from(process.env.TEST_KEY,'hex'),'android',null,()=>process.exit(77))
    db.save('sample',1,'n2',{value:2})`,f.file('android')],{env:{...process.env,TEST_KEY:f.key.toString('hex')}})
  assert.equal(child.status,77,child.stderr.toString())
  const opened=f.open('android')
  assert.deepEqual(opened.read('sample'),{revision:1,data:{value:1}})
  assert.equal(opened.save('sample',1,'n2',{value:2}),2)
  assert.equal(opened.save('sample',1,'n2',{value:2}),2)
  assert.throws(()=>opened.save('sample',1,'n2',{value:3}))
  opened.close()
})
test('overlap preserves originals, excludes disputed time and keeps both tails',()=>{
  const changes=['windows','android'].map((origin,i)=>({origin,action:'create',entityId:'run'+i,entityType:'focus',
    changedFields:{subjectId:'physics',zone:'Asia/Colombo',start:new Date(at+i*300000).toISOString(),
      end:new Date(at+600000+i*300000).toISOString(),breaks:[]}}))
  const result=evidence({changes})
  assert.equal(result.review.length,1)
  assert.equal(result.runs.length,2)
  assert.equal(result.settled.length,0)
  assert.deepEqual(Object.values(result.daily),[300,300])
})
test('invitation alone, substituted signers and expired sessions cannot authorize a new edit',async t=>{
  const f=fixture(t),w=f.open('windows'),a=f.open('android')
  const pc=openStudy('windows',w),phone=openStudy('android',a,{wait:async()=>{}})
  let time=Date.now()
  const now=()=>time,key=await deviceKey(a,'signer'),other=await deviceKey(a,'different')
  await assert.rejects(hostPilot({study:pc,port:w,address:'0.0.0.0',phoneKey:key.publicKey,now}))
  const server=await hostPilot({study:pc,port:w,address:'127.0.0.1',phoneKey:key.publicKey,now,confirm:v=>v.code})
  t.after(async()=>{server.close();await pc.close();await phone.close()})
  const connect=signer=>connectPhone({study:phone,port:a,config:server.config,now,dial,key:signer,confirm:v=>v.code})
  await assert.rejects(connect({publicKey:key.publicKey,sign:other.sign}))
  assert.equal(w.read('replica'),null)
  await connect(key)
  time+=16*60_000
  await phone.capture('2026-12-12')
  assert.equal((await phone.status()).online,false)
  assert.equal(await phone.sync(),'unavailable')
  assert.equal((await phone.status()).pending,3)
  assert.equal((await pc.status()).task,null)
})
