import test from 'node:test'
import assert from 'node:assert/strict'
import {initializeApp,deleteApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'
import {initializeApp as client, deleteApp as close} from 'firebase/app'
import {getFirestore as store,connectFirestoreEmulator,doc,getDocFromServer,setDoc,
  getDocs,collection,serverTimestamp,setLogLevel} from 'firebase/firestore'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}
import {databaseId,demo} from '../../src/sync/environment.ts'
import {emulatorExchange} from './exchange.mjs'

test('A13 and A05 • isolated Auth + named Firestore',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080')
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099')
  const app=initializeApp({projectId:demo}), auth=getAuth(app), db=getFirestore(app,databaseId)
  t.after(async()=>{await db.terminate(); await deleteApp(app)})
  const exchange=emulatorExchange(app,auth,db)
  const workspace='users/ownerA/workspaces/pilot1'
  const users={}
  setLogLevel('silent')
  for (const [name,uid,device] of [['pc','ownerA','pc1'],['phone','ownerA','phone1'],['other','ownerB','pc1'],['guest']]) {
    const instance=client({projectId:demo},name)
    t.after(()=>close(instance))
    const fs=store(instance,databaseId)
    let token
    if (uid) {
      const email=uid+'@example.invalid', password=crypto.randomUUID()
      if (name!=='phone') await auth.createUser({uid,email,emailVerified:true,password})
      else await auth.updateUser(uid,{password})
      await auth.setCustomUserClaims(uid,{device_id:device,device_epoch:1})
      const response=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',
        {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})})
      assert.equal(response.status,200)
      token=(await response.json()).idToken
    }
    connectFirestoreEmulator(fs,'127.0.0.1',8080,token?{mockUserToken:token}:{})
    users[name]={fs,bearer:token?'Bearer '+token:''}
  }
  const {pc,phone,other,guest}=users
  const denied=p=>assert.rejects(p,{code:'permission-denied'})
  const profile=doc(pc.fs,'users/ownerA')
  await setDoc(profile,{uid:'ownerA',email:'ownerA@example.invalid',displayName:'Synthetic',
    createdAt:serverTimestamp(),updatedAt:serverTimestamp()})
  assert.ok((await getDocFromServer(profile)).exists())
  await denied(getDocs(collection(pc.fs,'users')))
  await denied(getDocFromServer(doc(pc.fs,'test/connection')))
  await denied(setDoc(doc(pc.fs,'users/ownerA/tasks/T1'),{title:'no'}))
  for (const u of [other,guest]) await denied(getDocFromServer(doc(u.fs,'users/ownerA')))
  const push=(user,operation)=>exchange(user.bearer,'pilot1',{kind:'push',operation})
  assert.equal((await push(pc,pilot.operations.subject)).status,'denied')
  for (const deviceId of ['pc1','phone1']) await db.doc(workspace+'/devices/'+deviceId).set({
    deviceId,epoch:1,ownerUid:'ownerA',workspaceId:'pilot1',enabled:true,read:true,write:true})
  for (const step of pilot.steps) {
    const u=!step.principal?guest:step.principal.uid==='ownerB'?other:step.principal.deviceId==='pc1'?pc:phone
    assert.deepEqual(await push(u,pilot.operations[step.operation]),step.expected,step.operation)
  }
  const receipt=workspace+'/receipts/task'
  assert.ok((await getDocFromServer(doc(pc.fs,receipt))).exists())
  for (const u of [other,guest,phone]) await denied(getDocFromServer(doc(u.fs,receipt)))
  await denied(getDocs(collection(pc.fs,workspace+'/receipts')))
  for (const path of ['receipts/task','devices/pc1','changes/10','heads/T1'])
    await denied(setDoc(doc(pc.fs,workspace+'/'+path),{sequence:10}))
  for (const title of [{token:'CANARY'},'a'.repeat(121)]) {
    const result=await push(pc,{...pilot.operations.subject,changedFields:{title}})
    assert.deepEqual(result,{status:'invalid'})
  }
  const page=await exchange(phone.bearer,'pilot1',{kind:'pull',cursor:1})
  assert.equal(page.entries.length,8)
  assert.equal(page.entries.at(-1).operation.action,'delete')
  await db.doc(workspace+'/devices/pc1').update({enabled:false})
  await denied(getDocFromServer(doc(pc.fs,receipt)))
  assert.equal((await push(pc,pilot.operations.task)).status,'denied')
  await auth.updateUser('ownerA',{disabled:true})
  assert.equal((await push(phone,pilot.operations.past)).status,'denied')
})
