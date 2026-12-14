// Run separately in a fresh emulator after building the synthetic example.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {initializeApp,deleteApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'
import {Sessions} from '../../src/account/session.ts'
import {Replica} from '../../src/sync/replica.ts'
import {databaseId,demo} from '../../src/sync/environment.ts'
import {emulatorForeground} from './foreground.mjs'
import {createSharedQuota} from './quota.mjs'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}

test('SQLite to named emulator, reply lost three times, reopen and catch up',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080')
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099')
  const app=initializeApp({projectId:demo}),auth=getAuth(app),db=getFirestore(app,databaseId)
  t.after(async()=>{await db.terminate();await deleteApp(app)})
  const uid='ownerA',workspace='pilot1',device='pc1'
  const email='ownerA@example.invalid',password=crypto.randomUUID()
  await auth.createUser({uid,email,password,emailVerified:true})
  await auth.setCustomUserClaims(uid,{device_id:device,device_epoch:1})
  const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})})
  assert.equal(response.status,200)
  const bearer='Bearer '+(await response.json()).idToken
  const root=db.doc('users/ownerA/workspaces/pilot1')
  await root.collection('devices').doc(device).set({ownerUid:uid,workspaceId:workspace,deviceId:device,
    epoch:1,enabled:true,read:true,write:true})
  const folder=mkdtempSync(join(tmpdir(),'studyflow-'))
  const child=spawn('src-tauri/sync-store/target/debug/examples/synthetic',[folder],{stdio:['pipe','pipe','inherit']})
  const exited=once(child,'exit')
  t.after(async()=>{child.stdin.end();await exited;rmSync(folder,{recursive:true,force:true})})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  async function rpc(msg) {
    child.stdin.write(JSON.stringify(msg)+'\n')
    return JSON.parse((await lines.next()).value)
  }
  const store={read:()=>rpc({kind:'read'}),save:(expected,nonce,value)=>rpc({kind:'save',expected,nonce,value})}
  const sessions=new Sessions()
  const owner=sessions.open({project:demo,uid,workspace,device,googleSub:'test'})
  const quota=createSharedQuota()
  const statuses=[]
  let wake
  const bind=(session,sessions)=>emulatorForeground(app,auth,db,{session,sessions,quota,
    getBearer:async()=>bearer,onStatus:status=>{statuses.push(status);wake?.()}})
  const {transport,watch}=bind(owner,sessions)
  const controller=new AbortController()
  const cloud={kind:'cloud'}
  const other=new Sessions(), wrong=other.open({project:demo,uid:'ownerB',workspace,device,googleSub:'different'})
  assert.deepEqual(await bind(wrong,other).transport(cloud,{kind:'pull',cursor:0},controller.signal),{status:'denied'})
  assert.deepEqual(await transport({kind:'peer'},{kind:'pull',cursor:0},controller.signal),{status:'denied'})
  assert.throws(()=>watch({kind:'peer'},()=>{},controller.signal))
  let losses=0
  const create=()=>new Replica(sessions,owner,store,async(_,req,signal)=>{
    const result=await transport(cloud,req,signal)
    if (req.operation?.operationId==='task') {
      assert.deepEqual(result,pilot.steps[1].expected)
      losses++
      throw Error('Lost response')
    }
    return result
  },{wait:async()=>{}})
  let replica=create()
  await replica.setMode({kind:'cloud'})
  for (const op of [pilot.operations.subject,pilot.operations.task])
    assert.equal((await replica.commit(op)).status,'committed')
  assert.equal((await root.get()).exists,false)
  assert.equal(await replica.sync('reconnect'),'unavailable')
  assert.equal(losses,3)
  assert.deepEqual((await replica.snapshot()).routes[0].pending,['task'])
  await rpc({kind:'reopen'})
  replica=create()
  assert.equal(await replica.sync('startup'),'synced')
  const state=await replica.snapshot()
  assert.equal(state.routes[0].cursor,2)
  assert.deepEqual(state.routes[0].pending,[])
  assert.equal(state.journal.changes.length,2)
  assert.equal((await root.collection('changes').get()).size,2)
  assert.equal((await root.collection('receipts').get()).size,2)
  assert.equal(losses,3)

  // Only an empty invalidation reaches the desktop, even when the root changes.
  let hints=0
  function next(){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('No foreground event')),8000)
      wake=()=>{clearTimeout(timer);resolve()}
    })
  }
  let event=next()
  const stop=watch(cloud,(...args)=>{assert.deepEqual(args,[]);hints++;wake()},controller.signal)
  t.after(stop)
  await event
  assert.equal(hints,1)
  event=next()
  await root.update({testGeneration:1})
  await event
  assert.equal(hints,2)
  assert.ok(quota.diagnostic().used.updates>=2)
  await root.collection('devices').doc(device).update({enabled:false})
  event=next()
  await root.update({testGeneration:2})
  await event
  assert.deepEqual(statuses,['denied'])
  assert.equal(hints,2)
  assert.deepEqual(await transport(cloud,{kind:'pull',cursor:0},controller.signal),{status:'denied'})
  // Reopen after membership restoration with a depleted budget. The
  // subscription must not send any invalidation or substitute an empty page.
  await root.collection('devices').doc(device).update({enabled:true})
  quota.pause()
  event=next()
  watch(cloud,()=>{hints++;wake()},controller.signal)
  await event
  assert.deepEqual(statuses,['denied','quota'])
  assert.equal(hints,2)
  assert.deepEqual(await transport(cloud,{kind:'pull',cursor:0},controller.signal),{status:'quota'})
  controller.abort()
  assert.deepEqual(await transport(cloud,{kind:'pull',cursor:0},controller.signal),{status:'denied'})
})
