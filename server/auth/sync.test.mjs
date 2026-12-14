import test from 'node:test'
import assert from 'node:assert/strict'
import {verifySync} from './sync.mjs'
import {checkTarget,databaseId,demo} from '../../src/sync/environment.ts'

test('reject missing, default and unrelated targets',()=>{
  for (const database of [undefined,'','(default)','db-b','db-c'])
    assert.throws(()=>checkTarget(demo,database,'emulator'))
  assert.throws(()=>checkTarget('other',databaseId,'pilot'))
  assert.throws(()=>checkTarget(demo,databaseId,'pilot'))
  assert.equal(checkTarget(demo,databaseId,'emulator').database,databaseId)
})
test('service requires verified, enrolled, current Firebase identity',async()=>{
  const valid={uid:'A',sub:'A',email_verified:true,iss:'https://securetoken.google.com/'+demo,
    aud:demo,device_id:'pc',device_epoch:1,exp:Math.ceil(Date.now()/1000)+60,
    firebase:{sign_in_provider:'google.com'}}
  for (const patch of [{sub:'B'},{aud:'other'},{iss:'other'},{exp:0},{exp:String(valid.exp)},
    {device_id:null},{device_epoch:0},{device_epoch:1.1},{email_verified:false},{firebase:undefined},
    {firebase:{sign_in_provider:'anonymous'}},{firebase:{...valid.firebase,tenant:'other'}}]) {
    const auth={verifyIdToken:async(_,revoke)=>{assert.ok(revoke);return {...valid,...patch}}}
    await assert.rejects(verifySync(auth,demo,'Bearer fake','pilot1'),/denied/)
  }
  const auth={verifyIdToken:async(token,revoke)=>{
    assert.equal(token,'fake')
    assert.equal(revoke,true)
    return valid
  }}
  assert.deepEqual(await verifySync(auth,demo,'Bearer fake','pilot1'),{
    uid:'A',workspaceId:'pilot1',deviceId:'pc',epoch:1,expires:valid.exp*1000})
  for (const bearer of ['', 'Basic fake', 'Bearer malformed token', 'Bearer '+'x'.repeat(16384)]) {
    await assert.rejects(verifySync(auth,demo,bearer,'pilot1'),{message:'denied'})
  }
  await assert.rejects(verifySync(auth,demo,'Bearer fake','X/other'),{message:'denied'})
})

test('Firebase failures preserve categories and redact provider details',async()=>{
  for (const [code,message] of [['auth/id-token-revoked','denied'],['auth/user-disabled','denied'],
    ['app/network-error','unavailable'],['auth/internal-error','unavailable']]) {
    const auth={verifyIdToken:async()=>{throw Object.assign(Error('PRIVATE_TOKEN'),{code})}}
    await assert.rejects(verifySync(auth,demo,'Bearer fake','pilot1'),{message})
  }
})
