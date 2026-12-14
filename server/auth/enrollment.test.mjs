import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../../src/account/session.ts'
import {demo} from '../../src/sync/environment.ts'
import {signedLanEnrollment} from '../../src/sync/lan/enrollment.ts'
import {b64,ec,signatureAlgorithm} from '../../src/sync/lan/wire.ts'
import {createLanEnrollmentAuthority,enrollmentChallengeBytes} from './enrollment.mjs'

async function keyPair() {
  const keys = await crypto.subtle.generateKey(ec('ECDSA'), false, ['sign','verify'])
  return {privateKey:keys.privateKey, publicKey:b64(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)))}
}

async function setup() {
  const [signing,device,otherDevice] = await Promise.all([keyPair(),keyPair(),keyPair()])
  const start = Date.UTC(2026,11,14)
  let now = start
  const sessions = new Sessions()
  const otherSessions = new Sessions()
  const identity = {project:demo,uid:'ownerA',workspace:'workspace1',device:'pc1',googleSub:'synthetic-google-sub'}
  const session = sessions.open(identity)
  const other = otherSessions.open({...identity,uid:'ownerB'})
  const rows = new Map([
    [session,{session,publicKey:device.publicKey,platform:'windows',label:'Synthetic PC',epoch:1,expiresAt:start+3_600_000,enabled:true}],
    [other,{session:other,publicKey:otherDevice.publicKey,platform:'windows',label:'Other PC',epoch:1,expiresAt:start+3_600_000,enabled:true}],
  ])
  const verifyOnline = async handle => {
    if (handle !== session && handle !== other) return null
    return rows.get(handle)
  }
  const authority = createLanEnrollmentAuthority({authoritySigningKey:signing.privateKey,verifyOnline,now:() => now})
  return {authority,device,otherDevice,signing,sessions,session,other,rows,start,setTime:value => {now=value},verifyOnline}
}

async function answer(challenge, key) {
  const signature = await crypto.subtle.sign(signatureAlgorithm,key,enrollmentChallengeBytes(challenge))
  return {nonce:challenge.nonce,signature:b64(new Uint8Array(signature))}
}

test('verified native enrollment and refresh issue C3 credentials after new device-key proof', async () => {
  const f = await setup()
  const initial = await f.authority.begin(f.session)
  assert.equal(initial.status,'challenge')
  const proof = await answer(initial.challenge,f.device.privateKey)
  const first = await f.authority.issue(f.session,proof)
  assert.equal(first.status,'issued')
  assert.equal(first.deviceEpoch,1)
  assert.equal(first.credential.project,demo)
  assert.equal(first.credential.uid,f.session.uid)
  assert.equal(first.credential.workspace,f.session.workspace)
  assert.equal(first.credential.deviceId,f.session.device)
  assert.equal(first.credential.publicKey,f.device.publicKey)
  assert.equal(first.credential.expiresAt,f.start+15*60_000)
  const text = JSON.stringify(first)
  assert.equal(text.includes(f.session.googleSub),false)
  assert.equal(text.includes(initial.challenge.nonce),false)

  let active = true
  const verifier = signedLanEnrollment(f.signing.publicKey,async () => active)
  assert.equal(await verifier.verify(first.credential),true)
  assert.equal(await verifier.verify({...first.credential,deviceId:'phone'}),false)
  assert.equal(await verifier.verify({...first.credential,publicKey:f.otherDevice.publicKey}),false)
  active = false
  assert.equal(await verifier.verify(first.credential),false)
  assert.deepEqual(await f.authority.issue(f.session,proof),{status:'denied'})

  f.setTime(f.start+60_000)
  const refresh = await f.authority.begin(f.session)
  assert.notEqual(refresh.challenge.nonce,initial.challenge.nonce)
  const replacement = await f.authority.issue(f.session,await answer(refresh.challenge,f.device.privateKey))
  assert.equal(replacement.status,'issued')
  assert.ok(replacement.credential.expiresAt > first.credential.expiresAt)
})

test('proof is exact, one-use, time-bounded and scoped to online session and device generation', async () => {
  const f = await setup()
  assert.deepEqual(await f.authority.begin({...f.session}),{status:'denied'})
  const start = async () => (await f.authority.begin(f.session)).challenge
  let challenge = await start()
  const switched = await answer(challenge,f.device.privateKey)
  assert.deepEqual(await f.authority.issue(f.other,switched),{status:'denied'})
  const concurrent = await Promise.all([
    f.authority.issue(f.session,switched),f.authority.issue(f.session,switched),
  ])
  assert.deepEqual(concurrent.map(x => x.status).sort(),['denied','issued'])

  challenge = await start()
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.otherDevice.privateKey)),{status:'denied'})
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'denied'})
  challenge = await start()
  assert.deepEqual(await f.authority.issue(f.session,await answer({...challenge,label:'Changed'},f.device.privateKey)),{status:'denied'})
  challenge = await start()
  f.setTime(challenge.expiresAt)
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'expired'})

  challenge = await start()
  f.rows.get(f.session).epoch = 2
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'denied'})
  challenge = await start()
  f.rows.get(f.session).publicKey = f.otherDevice.publicKey
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'denied'})
  f.rows.get(f.session).enabled = false
  assert.deepEqual(await f.authority.begin(f.session),{status:'denied'})
})

test('revocation or account leave while signing prevents a late credential', async () => {
  const f = await setup()
  let count = 0
  let checking
  let resume
  const reached = new Promise(resolve => {checking=resolve})
  const proceed = new Promise(resolve => {resume=resolve})
  const authority = createLanEnrollmentAuthority({authoritySigningKey:f.signing.privateKey,
    now:() => f.start,
    verifyOnline:async handle => {
      count++
      if (count === 3) {
        checking()
        await proceed
      }
      return f.verifyOnline(handle)
    },
  })
  const {challenge} = await authority.begin(f.session)
  const pending = authority.issue(f.session,await answer(challenge,f.device.privateKey))
  await reached
  const noop = async () => {}
  await f.sessions.leave(f.session,{stopJobs:noop,clearViews:noop,flush:noop,close:noop})
  f.sessions.open(f.session)
  resume()
  assert.deepEqual(await pending,{status:'denied'})
})

test('unsupported target and unavailable online verifier fail closed with redacted status', async () => {
  const f = await setup()
  const authority = createLanEnrollmentAuthority({authoritySigningKey:f.signing.privateKey,
    now:() => f.start,
    verifyOnline:async () => {throw Error('PRIVATE_PROVIDER_TOKEN')},
  })
  assert.deepEqual(await authority.begin(f.session),{status:'unavailable'})
  const unauthorized = createLanEnrollmentAuthority({authoritySigningKey:f.signing.privateKey,
    now:() => f.start,
    verifyOnline:async () => ({...f.rows.get(f.session),session:{...f.session,project:'live'}}),
  })
  assert.deepEqual(await unauthorized.begin(f.session),{status:'denied'})
})
