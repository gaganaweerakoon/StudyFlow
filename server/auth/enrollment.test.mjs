import test from 'node:test'
import assert from 'node:assert/strict'
import {Sessions} from '../../src/account/session.ts'
import {demo} from '../../src/sync/environment.ts'
import {signedLanEnrollment} from '../../src/sync/lan/enrollment.ts'
import {b64,ec,fromB64,importPublicKey,signatureAlgorithm} from '../../src/sync/lan/wire.ts'
import {createLanEnrollmentAuthority,enrollmentChallengeBytes,workspaceIssuanceBytes} from './enrollment.mjs'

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
  assert.deepEqual(Object.keys(first).sort(),['credential','deviceEpoch','status'])
  assert.equal(Object.hasOwn(initial.challenge,'membershipNonce'),false)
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

const reservationNonce = value => b64(new Uint8Array(32).fill(value))

test('reserved device issuance signs nonce, membership epoch, credential proof and both expiry bounds',async () => {
  const f = await setup()
  const record = f.rows.get(f.session)
  const membershipNonce = reservationNonce(1)
  const membershipEpoch = 7
  Object.assign(record,{membershipNonce,membershipEpoch,epoch:4})
  const {challenge} = await f.authority.begin(f.session)
  const challengeWire = ['studyflow-lan',1,'enrollment-challenge',challenge.nonce,challenge.expiresAt,
    demo,'ownerA','workspace1','pc1','windows','Synthetic PC',f.device.publicKey,4,
    f.session.generation,membershipNonce,membershipEpoch]
  assert.deepEqual(enrollmentChallengeBytes(challenge),new TextEncoder().encode(JSON.stringify(challengeWire)))
  const issued = await f.authority.issue(f.session,await answer(challenge,f.device.privateKey))
  assert.equal(issued.status,'issued')
  assert.equal(issued.issuance.deviceEpoch,4)
  assert.equal(issued.issuance.expiresAt,challenge.expiresAt)
  assert.ok(issued.issuance.expiresAt < issued.credential.expiresAt)
  const verifier = signedLanEnrollment(f.signing.publicKey,async () => true)
  assert.equal(await verifier.verify(issued.credential),true)

  const verifyKey = await importPublicKey(f.signing.publicKey,'ECDSA')
  const fields = [membershipNonce,membershipEpoch,issued.credential.proof,4,issued.issuance.expiresAt]
  const bytes = new TextEncoder().encode(JSON.stringify(['studyflow-lan',1,'workspace-issuance',...fields]))
  assert.deepEqual(workspaceIssuanceBytes(...fields),bytes)
  const proof = fromB64(issued.issuance.proof,64)
  assert.equal(await crypto.subtle.verify(signatureAlgorithm,verifyKey,proof,bytes),true)
  for (const [index,alternate] of [[0,reservationNonce(2)],[1,8],[2,issued.issuance.proof],[3,5],[4,fields[4]+1]]) {
    const altered = fields.with(index,alternate)
    assert.equal(await crypto.subtle.verify(signatureAlgorithm,verifyKey,proof,workspaceIssuanceBytes(...altered)),false)
  }

  record.membershipNonce = reservationNonce(2)
  const clipped = (await f.authority.begin(f.session)).challenge
  record.expiresAt = f.start+5000
  const newer = await f.authority.issue(f.session,await answer(clipped,f.device.privateKey))
  assert.equal(newer.status,'issued')
  assert.equal(newer.issuance.expiresAt,newer.credential.expiresAt)
  assert.ok(newer.issuance.expiresAt < clipped.expiresAt)
})

test('stale, stripped, malformed and expired reservations never fall back to ordinary enrollment',async () => {
  const f = await setup()
  const record = f.rows.get(f.session)
  const start = async () => (await f.authority.begin(f.session)).challenge
  for (const patch of [{membershipNonce:reservationNonce(2)},{membershipEpoch:2},
    {membershipNonce:undefined,membershipEpoch:undefined}]) {
    Object.assign(record,{membershipNonce:reservationNonce(1),membershipEpoch:1})
    const challenge = await start()
    Object.assign(record,patch)
    assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'denied'})
  }
  Object.assign(record,{membershipNonce:reservationNonce(1),membershipEpoch:0})
  assert.deepEqual(await f.authority.begin(f.session),{status:'denied'})
  Object.assign(record,{membershipNonce:'short',membershipEpoch:1})
  assert.deepEqual(await f.authority.begin(f.session),{status:'invalid'})
  Object.assign(record,{membershipNonce:reservationNonce(1),membershipEpoch:1})
  const challenge = await start()
  f.setTime(challenge.expiresAt)
  assert.deepEqual(await f.authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'expired'})
})

test('issuer rechecks workspace membership nonce and epoch after signing the receipt',async () => {
  const f = await setup()
  const record = f.rows.get(f.session)
  for (const patch of [{membershipNonce:reservationNonce(2)},{membershipEpoch:2}]) {
    Object.assign(record,{membershipNonce:reservationNonce(1),membershipEpoch:1})
    let checks = 0
    const authority = createLanEnrollmentAuthority({authoritySigningKey:f.signing.privateKey,
      now:() => f.start,
      verifyOnline:async handle => {
        if (++checks === 3) Object.assign(record,patch)
        return f.verifyOnline(handle)
      }})
    const {challenge} = await authority.begin(f.session)
    assert.deepEqual(await authority.issue(f.session,await answer(challenge,f.device.privateKey)),{status:'denied'})
    assert.equal(checks,3)
  }
})
