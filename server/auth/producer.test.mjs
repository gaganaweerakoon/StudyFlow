import test from 'node:test'
import assert from 'node:assert/strict'
import {sign,generateKeyPairSync} from 'node:crypto'
import {producerMessage,verifyFocusProducer} from './producer.mjs'

test('detached producer proof binds recipient, session, request and expiry to a pinned principal key',async()=>{
  const pair=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const {privateKey,publicKey}=pair()
  const controller=new AbortController(), signal=controller.signal
  const claims={project:'demo-studyflow',uid:'student',workspace:'ws',device:'pc',generation:1,
    sessionNonce:'nonce',principal:'pip',subjectId:'math',grantId:'grant',scope:'focus.past.create',digest:'1'.repeat(64)}
  let now=1000
  const verify=verifyFocusProducer(async()=>publicKey,()=>now)
  const proof=expires=>expires+'.'+sign('sha256',producerMessage(claims,expires),
    {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
  const valid=proof(31000)
  assert.deepEqual(await verify(valid,claims,signal),{...claims,expires:31000})
  for (const k of Object.keys(claims)) assert.equal(await verify(valid,{...claims,[k]:'other'},signal),undefined)
  for (const input of [proof(31001),proof(999),'0'+valid,valid+'=',valid.replace('31000','30999')])
    assert.equal(await verify(input,claims,signal),undefined)
  for(const wrong of [privateKey,pair().publicKey,null])
    assert.equal(await verifyFocusProducer(()=>wrong,()=>now)(valid,claims,signal),undefined)
  now=31000
  assert.equal(await verify(valid,claims,signal),undefined)
  controller.abort()
  assert.equal(await verify(proof(32000),claims,signal),undefined)
})
