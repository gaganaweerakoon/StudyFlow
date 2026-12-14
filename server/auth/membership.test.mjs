import test from 'node:test'
import assert from 'node:assert/strict'
import {demo} from '../../src/sync/environment.ts'
import {b64,ec,fromB64,importPublicKey,signatureAlgorithm} from '../../src/sync/lan/wire.ts'
import {createEmulatorMembershipAuthority,membershipChallengeBytes,workspaceMembershipBytes} from './membership.mjs'

async function keyPair() {
  const keys = await crypto.subtle.generateKey(ec('ECDSA'),false,['sign','verify'])
  return {privateKey:keys.privateKey,publicKey:b64(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)))}
}

async function setup(t) {
  const previousHost = process.env.FIREBASE_AUTH_EMULATOR_HOST
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
  t.after(() => {
    if (previousHost === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST
    else process.env.FIREBASE_AUTH_EMULATOR_HOST = previousHost
  })
  const [signing,enrollment,otherKey] = await Promise.all([keyPair(),keyPair(),keyPair()])
  const start = Date.UTC(2026,11,14)
  const clock = {now:start}
  const bearer = 'Bearer synthetic-token'
  const request = {workspace:'pilot1',publicKey:enrollment.publicKey}
  const token = {
    uid:'ownerA',sub:'ownerA',aud:demo,iss:'https://securetoken.google.com/'+demo,
    email_verified:true,email:'synthetic@example.invalid',exp:start/1000+300,
    firebase:{sign_in_provider:'google.com',identities:{'google.com':['google-sub-a']}},
  }
  const membership = {project:demo,uid:'ownerA',workspace:request.workspace,googleSub:'google-sub-a',
    enabled:true,canEnroll:true,epoch:1,expiresAt:start+300_000}
  const state = {denied:false,unavailable:false,verified:0,read:0,checkAtRead:undefined}
  const auth = {app:{options:{projectId:demo}},async verifyIdToken(raw,revoke) {
    assert.equal(revoke,true)
    state.verified++
    if (state.denied || raw !== bearer.slice(7)) throw Object.assign(Error('PRIVATE_AUTH_CANARY'),{code:'auth/id-token-revoked'})
    if (state.unavailable) throw Object.assign(Error('PRIVATE_PROVIDER_CANARY'),{code:'app/network-error'})
    return structuredClone(token)
  }}
  const readMembership = async owner => {
    state.read++
    await state.checkAtRead?.(state.read)
    return owner.uid === membership.uid && owner.workspace === membership.workspace ? {...membership} : null
  }
  const config = {auth,readMembership,authoritySigningKey:signing.privateKey,now:() => clock.now}
  return {config,authority:createEmulatorMembershipAuthority(config),start,clock,bearer,
    request,token,membership,signing,enrollment,otherKey,state}
}

async function possession(challenge,key) {
  const signature = await crypto.subtle.sign(signatureAlgorithm,key,membershipChallengeBytes(challenge))
  return {nonce:challenge.nonce,signature:b64(new Uint8Array(signature))}
}

test('verified Google workspace membership precedes device reservation and uses exact native wire bytes',async t => {
  const f = await setup(t)
  const result = await f.authority.begin(f.bearer,f.request)
  assert.equal(result.status,'challenge')
  const {challenge} = result
  const fields = [demo,'ownerA','pilot1','google-sub-a',f.enrollment.publicKey,challenge.nonce,1,f.start+30000]
  assert.deepEqual(membershipChallengeBytes(challenge),
    new TextEncoder().encode(JSON.stringify(['studyflow-lan',1,'workspace-membership-challenge',...fields])))
  const issued = await f.authority.issue(f.bearer,await possession(challenge,f.enrollment.privateKey))
  assert.equal(issued.status,'issued')
  const {proof,...signed} = issued.membership
  assert.deepEqual(signed,challenge)
  assert.deepEqual(workspaceMembershipBytes(signed),
    new TextEncoder().encode(JSON.stringify(['studyflow-lan',1,'workspace-membership',...fields])))
  const authorityKey = await importPublicKey(f.signing.publicKey,'ECDSA')
  const signature = fromB64(proof,64)
  assert.equal(await crypto.subtle.verify(signatureAlgorithm,authorityKey,signature,workspaceMembershipBytes(signed)),true)
  for (const patch of [{uid:'ownerB'},{workspace:'other'},{googleSub:'other'},{epoch:2},
    {publicKey:f.otherKey.publicKey},{nonce:'wrong'},{expiresAt:signed.expiresAt+1}]) {
    assert.equal(await crypto.subtle.verify(signatureAlgorithm,authorityKey,signature,
      workspaceMembershipBytes({...signed,...patch})),false)
  }
  assert.equal(await crypto.subtle.verify(signatureAlgorithm,authorityKey,signature,membershipChallengeBytes(signed)),false)
  for (const field of ['deviceId','deviceEpoch','email','accessToken']) assert.equal(Object.hasOwn(signed,field),false)
  assert.equal(f.state.verified,3)
  assert.equal(f.state.read,3)
})

test('Firebase token, immutable Google subject and unrevoked workspace all must match',async t => {
  const f = await setup(t)
  await assert.rejects(async () => createEmulatorMembershipAuthority({
    ...f.config,auth:{...f.config.auth,app:{options:{projectId:'real-project'}}},
  }),{message:'Invalid emulator membership authority'})
  for (const patch of [
    {aud:'other'},{iss:'other'},{sub:'ownerB'},{uid:'ownerB'},{email_verified:false},{exp:0},
    {firebase:{...f.token.firebase,tenant:'other'}},
    {firebase:{...f.token.firebase,sign_in_provider:'password'}},
    {firebase:{...f.token.firebase,identities:{'google.com':['google-sub-other']}}},
    {firebase:{...f.token.firebase,identities:{'google.com':['google-sub-a','google-sub-other']}}},
  ]) {
    const prior = {...f.token}
    Object.assign(f.token,patch)
    assert.deepEqual(await f.authority.begin(f.bearer,f.request),{status:'denied'})
    Object.assign(f.token,prior)
  }
  for (const patch of [{googleSub:'other'},{enabled:false},{canEnroll:false},{expiresAt:0},{epoch:0},{project:'other'}]) {
    const prior = {...f.membership}
    Object.assign(f.membership,patch)
    assert.deepEqual(await f.authority.begin(f.bearer,f.request),{status:'denied'})
    Object.assign(f.membership,prior)
  }
  assert.deepEqual(await f.authority.begin(f.bearer,{...f.request,workspace:'other'}),{status:'denied'})
  assert.deepEqual(await f.authority.begin(f.bearer,{...f.request,uid:'ownerB'}),{status:'invalid'})
  assert.deepEqual(await f.authority.begin('Bearer not-a-token',f.request),{status:'denied'})
  f.state.unavailable = true
  assert.deepEqual(await f.authority.begin(f.bearer,f.request),{status:'unavailable'})
})

test('one fresh exact key proof, with expiry capped by token and membership',async t => {
  const f = await setup(t)
  f.membership.expiresAt = f.start+10_000
  f.token.exp = f.start/1000+8
  const begin = async () => (await f.authority.begin(f.bearer,f.request)).challenge
  let challenge = await begin()
  assert.equal(challenge.expiresAt,f.start+8000)
  const key = f.enrollment.privateKey
  const answer = await possession(challenge,key)
  assert.deepEqual(await f.authority.issue('Bearer wrong',answer),{status:'denied'})
  const outcomes = await Promise.all([
    f.authority.issue(f.bearer,answer),
    f.authority.issue(f.bearer,answer),
  ])
  assert.deepEqual(outcomes.map(x => x.status).sort(),['denied','issued'])

  challenge = await begin()
  assert.deepEqual(await f.authority.issue(f.bearer,await possession(challenge,f.otherKey.privateKey)),{status:'denied'})
  assert.deepEqual(await f.authority.issue(f.bearer,await possession(challenge,key)),{status:'denied'})
  challenge = await begin()
  assert.deepEqual(await f.authority.issue(f.bearer,await possession({...challenge,workspace:'other'},key)),{status:'denied'})
  challenge = await begin()
  f.clock.now = challenge.expiresAt
  const expired = await possession(challenge,key)
  assert.deepEqual(await f.authority.issue(f.bearer,expired),{status:'denied'})
})

test('epoch changes, session abort and revocation before grant delivery deny issuance',async t => {
  const f = await setup(t)
  const begin = async () => (await f.authority.begin(f.bearer,f.request)).challenge
  let challenge = await begin()
  const key = f.enrollment.privateKey
  f.membership.epoch++
  assert.deepEqual(await f.authority.issue(f.bearer,await possession(challenge,key)),{status:'denied'})
  const controller = new AbortController()
  challenge = await begin()
  controller.abort()
  assert.deepEqual(await f.authority.issue(f.bearer,await possession(challenge,key),{signal:controller.signal}),
    {status:'denied'})

  challenge = await begin()
  let arrive
  let resume
  const checked = new Promise(resolve => { arrive=resolve })
  const waiting = new Promise(resolve => { resume=resolve })
  const nextCheck = f.state.read+2
  f.state.checkAtRead = async index => {
    if (index === nextCheck) {
      arrive()
      await waiting
    }
  }
  const pending = f.authority.issue(f.bearer,await possession(challenge,key))
  await checked
  f.membership.enabled = false
  resume()
  assert.deepEqual(await pending,{status:'denied'})
})
