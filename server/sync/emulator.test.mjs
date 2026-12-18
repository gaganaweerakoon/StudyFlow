import test from 'node:test'
import assert from 'node:assert/strict'
import {initializeApp,deleteApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'
import {initializeApp as client, deleteApp as close} from 'firebase/app'
import {getFirestore as store,connectFirestoreEmulator,doc,getDocFromServer,setDoc,
  getDocs,collection,serverTimestamp,setLogLevel} from 'firebase/firestore'
import pilot from '../../contracts/sync/v1/pilot.json' with {type:'json'}
import {databaseId,demo,sharedDatabases} from '../../src/sync/environment.ts'
import {digest} from '../../src/sync/protocol.ts'
import {emulatorFocusInbox,focusInboxScope} from '../auth/focusInbox.mjs'
import {emulatorExchange,maxExchangeBytes} from './exchange.mjs'
import {createSharedQuota} from './quota.mjs'

test('A13 and A05 • isolated Auth + named Firestore',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080')
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099')
  const app=initializeApp({projectId:demo}), auth=getAuth(app), db=getFirestore(app,databaseId)
  t.after(async()=>{await db.terminate(); await deleteApp(app)})
  const exchange=emulatorExchange(app,auth,db)
  const inbox=emulatorFocusInbox(app,auth,db)
  assert.throws(() => emulatorExchange(app,auth,getFirestore(app,'(default)')),/Unexpected sync target/)
  const workspace='users/ownerA/workspaces/pilot1'
  const users={}
  // Both devices sign in to the same account. Resetting the password when
  // the phone joins would revoke the desktop token across a second boundary.
  const passwords=new Map()
  setLogLevel('silent')
  for (const [name,uid,device] of [['pc','ownerA','pc1'],['phone','ownerA','phone1'],['other','ownerB','pc1'],['guest']]) {
    const instance=client({projectId:demo},name)
    t.after(()=>close(instance))
    const fs=store(instance,databaseId)
    let token
    if (uid) {
      const email=uid+'@example.invalid'
      if (!passwords.has(uid)) {
        const password=crypto.randomUUID()
        await auth.createUser({uid,email,emailVerified:true,password})
        passwords.set(uid,password)
      }
      const password=passwords.get(uid)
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
  for (const [user,device] of [[pc,'pc1'],[phone,'phone1']]) {
    const claims=await auth.verifyIdToken(user.bearer.slice(7),true)
    assert.equal(claims.uid,'ownerA')
    assert.equal(claims.device_id,device)
  }
  const denied=p=>assert.rejects(p,{code:'permission-denied'})
  const profile=doc(pc.fs,'users/ownerA')
  await setDoc(profile,{uid:'ownerA',email:'ownerA@example.invalid',displayName:'Synthetic',
    createdAt:serverTimestamp(),updatedAt:serverTimestamp()})
  assert.ok((await getDocFromServer(profile)).exists())
  await denied(getDocs(collection(pc.fs,'users')))
  await denied(getDocFromServer(doc(pc.fs,'test/connection')))
  await denied(setDoc(doc(pc.fs,'users/ownerA/tasks/T1'),{title:'no'}))
  await denied(setDoc(profile,{createdAt:serverTimestamp(),updatedAt:serverTimestamp()},{merge:true}))
  await denied(setDoc(profile,{displayName:'X'.repeat(121),updatedAt:serverTimestamp()},{merge:true}))
  await denied(setDoc(profile,{role:'admin',updatedAt:serverTimestamp()},{merge:true}))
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
  for (const input of [null, [], {kind:'pull'}, {kind:'pull',cursor:-1},
    {kind:'pull',cursor:0,ownerUid:'ownerB'},
    {kind:'push',operation:{...pilot.operations.subject,changedFields:{title:'x'.repeat(maxExchangeBytes)}}}]) {
    assert.deepEqual(await exchange(pc.bearer,'pilot1',input),{status:'invalid'})
  }
  const page=await exchange(phone.bearer,'pilot1',{kind:'pull',cursor:1})
  assert.equal(page.entries.length,8)
  assert.equal(page.entries.at(-1).operation.action,'delete')
  const memberRef=db.doc(workspace+'/devices/pc1')
  const grantId='grant1'
  const grantPath=workspace+'/focusGrants/'+grantId
  const grant={grantId,ownerUid:'ownerA',workspaceId:'pilot1',deviceId:'pc1',epoch:1,
    principal:'pip1',subjectId:'S1',scope:focusInboxScope,expires:Date.now()+60000,revoked:false,
    excluded:'PRIVATE_FOCUS_CANARY'}
  await db.doc(grantPath).set(grant)
  assert.deepEqual(await inbox.authorize(pc.bearer,'pilot1',grantId),{status:'denied'})
  await memberRef.update({focusInbox:true})
  const verified=await inbox.authorize(pc.bearer,'pilot1',grantId)
  assert.equal(verified.status,'verified')
  assert.ok(verified.permission.expires > Date.now() && verified.permission.expires <= Date.now()+30_000)
  assert.deepEqual(verified.permission,{project:demo,uid:'ownerA',workspace:'pilot1',grantId,
    principal:'pip1',scope:focusInboxScope,subjectId:'S1',expires:verified.permission.expires,revoked:false})
  await denied(getDocFromServer(doc(pc.fs,grantPath)))
  await denied(setDoc(doc(pc.fs,grantPath),{...grant,subjectId:'other'}))
  for (const user of [guest,other,phone]) {
    assert.deepEqual(await inbox.authorize(user.bearer,'pilot1',grantId),{status:'denied'})
    assert.deepEqual(await inbox.revoke(user.bearer,'pilot1',grantId),{status:'denied'})
  }
  assert.deepEqual(await inbox.authorize(pc.bearer,'other',grantId),{status:'denied'})
  assert.deepEqual(await inbox.authorize(pc.bearer,'pilot1','x/other'),{status:'denied'})
  for (const patch of [{epoch:2},{scope:'focus.past.delete'},{ownerUid:'ownerB'},{expires:0}]) {
    await db.doc(grantPath).set({...grant,...patch})
    assert.deepEqual(await inbox.authorize(pc.bearer,'pilot1',grantId),{status:'denied'})
  }
  await db.doc(grantPath).set(grant)

  const start = Date.UTC(2026,11,14)
  let now = start
  const quota = createSharedQuota({now:() => now,allowances:{reads:200,writes:10,updates:100}})
  const limited = emulatorExchange(app,auth,db,{quota})
  const limitedInbox = emulatorFocusInbox(app,auth,db,{quota})
  assert.equal(quota.observe(sharedDatabases.B,start,{writes:4}),true)
  assert.equal(quota.observe(sharedDatabases.C,start,{writes:4}),true)
  const workspaceId = 'quota'
  const limitedRoot = db.doc('users/ownerA/workspaces/'+workspaceId)
  await limitedRoot.collection('devices').doc('pc1').set({deviceId:'pc1',epoch:1,
    ownerUid:'ownerA',workspaceId,enabled:true,read:true,write:true})
  const pending = {...pilot.operations.subject,workspaceId}
  pending.payloadDigest = await digest(pending)
  assert.deepEqual(await limited(pc.bearer,workspaceId,{kind:'push',operation:pending}),{status:'quota'})
  assert.equal((await limitedRoot.get()).exists,false)
  assert.equal((await limitedRoot.collection('receipts').doc(pending.operationId).get()).exists,false)
  assert.deepEqual(await limited(pc.bearer,workspaceId,{kind:'pull',cursor:0}),{status:'quota'})
  assert.deepEqual(await limitedInbox.authorize(pc.bearer,'pilot1',grantId),{status:'quota'})
  const diagnostic = limited.diagnostic()
  assert.equal(diagnostic.quota.level,'exhausted')
  for (const canary of [pending.changedFields.title,'ownerA','pilot1','pc1','pip1',
    'PRIVATE_FOCUS_CANARY',pc.bearer,grantPath]) assert.equal(JSON.stringify(diagnostic).includes(canary),false)
  now = diagnostic.quota.resetAt
  const delivered = await limited(pc.bearer,workspaceId,{kind:'push',operation:pending})
  assert.equal(delivered.status,'accepted')
  assert.deepEqual(await limited(pc.bearer,workspaceId,{kind:'push',operation:pending}),delivered)
  assert.equal((await limitedRoot.collection('changes').get()).size,1)
  const limitedReceipt=limitedRoot.collection('receipts').doc(pending.operationId)
  await limitedReceipt.update({'result.excluded':'PRIVATE_RECEIPT_CANARY'})
  await denied(getDocFromServer(doc(pc.fs,limitedReceipt.path)))
  assert.deepEqual(await limited(pc.bearer,workspaceId,{kind:'push',operation:pending}),delivered)

  const corrupt='corrupt'
  const corruptRoot=db.doc('users/ownerA/workspaces/'+corrupt)
  await corruptRoot.set({sequence:1})
  await corruptRoot.collection('devices').doc('pc1').set({deviceId:'pc1',epoch:1,
    ownerUid:'ownerA',workspaceId:corrupt,enabled:true,read:true,write:true})
  const validOperation={...pilot.operations.subject,workspaceId:corrupt}
  validOperation.payloadDigest=await digest(validOperation)
  const wrongOwner={...validOperation,ownerUid:'ownerB'}
  wrongOwner.payloadDigest=await digest(wrongOwner)
  const entry=corruptRoot.collection('changes').doc('1')
  for (const invalid of [
    {operation:validOperation,sequence:2,revision:1},
    {operation:wrongOwner,sequence:1,revision:1},
    {operation:{...validOperation,changedFields:{title:'PRIVATE_HISTORY_CANARY'}},sequence:1,revision:1},
  ]) {
    await entry.set(invalid)
    assert.deepEqual(await exchange(pc.bearer,corrupt,{kind:'pull',cursor:0}),{status:'rebaseline'})
    assert.deepEqual(await exchange(pc.bearer,corrupt,{kind:'push',operation:validOperation}),{status:'rebaseline'})
  }
  await entry.set({operation:validOperation,sequence:1,revision:1})
  assert.deepEqual(await exchange(pc.bearer,corrupt,{kind:'push',operation:validOperation}),{status:'rebaseline'})
  assert.equal((await corruptRoot.get()).get('sequence'),1)

  let verifiedToken, release
  const checking=new Promise(resolve => { verifiedToken=resolve })
  const waiting=new Promise(resolve => { release=resolve })
  const delayedAuth={app,async verifyIdToken(...args) {
    const token=await auth.verifyIdToken(...args)
    verifiedToken()
    await waiting
    return token
  }}
  const delayedInbox=emulatorFocusInbox(app,delayedAuth,db)
  const delayed=delayedInbox.authorize(pc.bearer,'pilot1',grantId)
  await checking
  assert.deepEqual(await inbox.revoke(pc.bearer,'pilot1',grantId),{status:'revoked'})
  assert.deepEqual(await inbox.revoke(pc.bearer,'pilot1',grantId),{status:'revoked'})
  release()
  const confirmed={status:'revoked',revocation:{project:demo,uid:'ownerA',workspace:'pilot1',device:'pc1',grantId,
    scope:focusInboxScope,principal:'pip1',subjectId:'S1'}}
  assert.deepEqual(await delayed,confirmed)
  assert.deepEqual(await inbox.authorize(pc.bearer,'pilot1',grantId),confirmed)
  const expiredAuth={app,async verifyIdToken(...args) { return {...await auth.verifyIdToken(...args),exp:0} }}
  const expiredInbox=emulatorFocusInbox(app,expiredAuth,db)
  assert.deepEqual(await expiredInbox.authorize(pc.bearer,'pilot1',grantId),{status:'denied'})
  for (const user of [guest,other,phone])
    assert.deepEqual(await inbox.authorize(user.bearer,'pilot1',grantId),{status:'denied'})
  await memberRef.update({epoch:2})
  assert.deepEqual(await inbox.authorize(pc.bearer,'pilot1',grantId),{status:'denied'})
  await denied(getDocFromServer(doc(pc.fs,receipt)))
  assert.equal((await push(pc,pilot.operations.task)).status,'denied')
  await memberRef.update({epoch:1,enabled:false})
  await denied(getDocFromServer(doc(pc.fs,receipt)))
  assert.equal((await push(pc,pilot.operations.task)).status,'denied')
  await auth.updateUser('ownerA',{disabled:true})
  assert.equal((await push(phone,pilot.operations.past)).status,'denied')
})
