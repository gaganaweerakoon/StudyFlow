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
    aud:demo,device_id:'pc',device_epoch:1,exp:Math.ceil(Date.now()/1000)+60}
  for (const patch of [{sub:'B'},{aud:'other'},{iss:'other'},{exp:0},{device_id:null},{email_verified:false}]) {
    const auth={verifyIdToken:async(_,revoke)=>{assert.ok(revoke);return {...valid,...patch}}}
    await assert.rejects(verifySync(auth,demo,'Bearer fake','pilot1'),/denied/)
  }
})
