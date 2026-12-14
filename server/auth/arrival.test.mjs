import assert from 'node:assert/strict'
import test from 'node:test'
import fixture from '../../docs/parallel/E/a10.json' with {type: 'json'}
import {Sessions} from '../../src/account/session.ts'
import {bindFocusInbox} from '../../src/desktop/focusInbox.ts'
import {bindFocusArrival, focusArrivalDigest} from './arrival.mjs'

const command = fixture.request
const noop = async () => {}
const teardown = {stopJobs: noop, clearViews: noop, flush: noop, close: noop}
const identity = ({project, uid, workspace}) => ({project, uid, workspace, googleSub: `sub-${uid}`, device: 'pc'})
const defer = () => {
  let done
  const pending = new Promise(resolve => { done = resolve })
  return {pending, done}
}

function setup({sessions = new Sessions(), input = command} = {}) {
  const session = sessions.open(identity(input), true)
  const {project, uid, workspace, grantId, principal, subjectId, scope} = input
  const state = {now: fixture.now, bearer: `Bearer synthetic-${uid}`, access: 'verified', calls: [], notifications: [], proofs: new Map()}
  const db = {revision: 1, data: {
    study: {project, ownerUid: uid, workspaceId: workspace, subjects: [subjectId], tasks: [], history: [], receipts: [],
      goals: [], blocks: [], revision: 2},
    effects: [], reviews: [], outbox: [], grants: [],
  }}
  const port = {
    async read(handle) {
      assert.equal(handle, `handle-${uid}`)
      await state.readBarrier?.()
      return structuredClone(db)
    },
    async commit(handle, expected, operation, data) {
      assert.equal(handle, `handle-${uid}`)
      await state.commitBarrier?.()
      sessions.check(session)
      if (expected !== db.revision) throw Error('CAS miss')
      db.data = structuredClone(data)
      return {entity: 'focus', operation, revision: ++db.revision}
    },
  }
  const lease = () => ({project, uid, workspace, principal, grantId, scope, subjectId,
    expires: state.leaseExpiry ?? fixture.now + 1000, revoked: false})
  const service = {
    async authorize(bearer, workspaceId, requestedGrant, {signal}) {
      state.calls.push({kind: 'authorize', signal})
      await state.serviceBarrier?.(signal)
      if (bearer !== `Bearer synthetic-${uid}` || workspaceId !== workspace || requestedGrant !== grantId)
        return {status: 'denied'}
      if (state.access === 'revoked') return {status: 'revoked', revocation: {
        project, uid, workspace, device: session.device, grantId, scope, principal, subjectId, ...state.revocationPatch,
      }}
      return state.access === 'verified' ? {status: 'verified', permission: lease()} : {status: state.access}
    },
    async revoke(bearer, workspaceId, requestedGrant) {
      state.calls.push({kind: 'revoke'})
      if (bearer !== `Bearer synthetic-${uid}` || workspaceId !== workspace || requestedGrant !== grantId)
        return {status: 'denied'}
      state.access = 'denied'
      return {status: 'revoked'}
    },
  }
  const binder = bindFocusArrival({sessions, session, service, now: () => state.now,
    getBearer: async original => { assert.equal(original, session); return state.bearer },
    verifyProof: async (proof, expected, signal) => {
      state.verifications = (state.verifications ?? 0) + 1
      await state.proofBarrier?.(expected, signal)
      return state.proofs.get(proof)
    },
    onRevoked: async (original, revokedGrantId, signal) => {
      assert.equal(original, session)
      sessions.check(original)
      signal.throwIfAborted()
      state.notifications.push(revokedGrantId)
      db.data.grants = [...db.data.grants.filter(item => item.grantId !== revokedGrantId),
        {...lease(), grantId: revokedGrantId, revoked: true}]
      db.revision++
    },
  })
  const inbox = bindFocusInbox(sessions, session, `handle-${uid}`, port, binder.gateway, () => state.now)
  const arrival = binder.attach(inbox)
  function issue(token = 'proof', proposed = input, patch = {}) {
    state.proofs.set(token, {...binder.binding, principal, grantId, subjectId, scope,
      digest: focusArrivalDigest(proposed), expires: fixture.now + 100, ...patch})
  }
  issue()
  return {sessions, session, state, db, arrival, inbox, issue, binder}
}

test('verified structured arrival proposes once and requires a separate local approval', async () => {
  const {arrival, inbox, db, state} = setup()
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'proposed'})
  assert.equal(db.data.reviews[0].state, 'pending')
  assert.equal(db.data.study.history.length, 0)
  assert.deepEqual(db.data.effects, [])
  assert.deepEqual(db.data.outbox, [])
  assert.deepEqual(db.data.grants, [])
  const proposed = db.revision
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'proposed'})
  assert.equal(db.revision, proposed)
  assert.equal(state.calls.filter(call => call.kind === 'authorize').length, 2)
  await assert.rejects(inbox.apply(command, 'outbox'))
  await inbox.review(command, 'approved')
  assert.deepEqual(await inbox.apply(command, 'outbox'), fixture.receipt)
  assert.equal(db.data.study.history.length, 1)
  assert.equal(db.data.outbox.length, 1)
})

test('altered payloads and missing or mismatched authorization leave the store untouched', async () => {
  const {arrival, db, issue, state} = setup()
  issue('other-owner', command, {uid: 'ownerB'})
  issue('other-device', command, {device: 'other'})
  issue('other-generation', command, {generation: 0})
  issue('other-principal', command, {principal: 'forged'})
  issue('other-subject', command, {subjectId: 'forged'})
  issue('wrong-scope', command, {scope: 'other'})
  issue('expired', command, {expires: fixture.now})
  for (const proof of [undefined, '', 'unknown', 'other-owner', 'other-device', 'other-generation', 'other-principal',
    'other-subject', 'wrong-scope', 'expired']) assert.deepEqual(await arrival.arrive(command, proof), {status: 'denied'})
  for (const input of [null, {...command, endMs: command.endMs - 1}, {...command, principal: 'forged'},
    {...command, uid: 'ownerB'}, {...command, zone: 'Mars/Olympus'}, {...command, extra: 'CANARY'}])
    assert.deepEqual(await arrival.arrive(input, 'proof'), {status: 'denied'})
  assert.equal(state.calls.length, 0)
  assert.equal(db.revision, 1)
  state.bearer = ''
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'unavailable'})
  assert.equal(state.calls.length, 0)
  state.bearer = `Bearer synthetic-${command.uid}`
  state.access = 'denied'
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'denied'})
  state.access = 'quota'
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'quota'})
  const forged = {...command, principal: 'forged'}
  issue('signed-but-ungranted', forged, {principal: 'forged'})
  state.access = 'verified'
  assert.deepEqual(await arrival.arrive(forged, 'signed-but-ungranted'), {status: 'denied'})
  assert.equal(db.revision, 1)
})

test('arrival proof expiry constrains the E lease even after provider verification', async () => {
  const {arrival, state, db} = setup()
  const started = defer()
  const release = defer()
  state.readBarrier = async () => { started.done(); await release.pending }
  const request = arrival.arrive(command, 'proof')
  await started.pending
  state.now += 100
  release.done()
  assert.deepEqual(await request, {status: 'denied'})
  assert.equal(db.revision, 1)
})

test('revoke writes a local marker and aborts stale in-flight authorizations', async () => {
  const {arrival, state, db} = setup()
  const started = defer()
  const release = defer()
  state.serviceBarrier = async signal => { started.done(signal); await release.pending }
  const request = arrival.arrive(command, 'proof')
  const signal = await started.pending
  assert.deepEqual(await arrival.revoke(command.grantId), {status: 'revoked'})
  assert.equal(signal.aborted, true)
  release.done()
  assert.deepEqual(await request, {status: 'denied'})
  assert.deepEqual(state.notifications, [command.grantId])
  assert.equal(db.data.grants[0].revoked, true)
  assert.deepEqual(db.data.reviews, [])
})

test('native CAS fences an already returned lease when revocation wins the store race', async () => {
  const {arrival, state, db} = setup()
  const started = defer()
  const release = defer()
  state.commitBarrier = async () => { started.done(); await release.pending }
  const request = arrival.arrive(command, 'proof')
  await started.pending
  assert.deepEqual(await arrival.revoke(command.grantId), {status: 'revoked'})
  release.done()
  assert.deepEqual(await request, {status: 'denied'})
  assert.equal(db.revision, 2)
  assert.equal(db.data.grants[0].revoked, true)
  assert.deepEqual(db.data.reviews, [])
})

test('account change rejects a late proof and old callbacks cannot revoke the next account', async () => {
  const first = setup()
  const started = defer()
  const release = defer()
  first.state.proofBarrier = async (_expected, signal) => { started.done(signal); await release.pending }
  const request = first.arrival.arrive(command, 'proof')
  const signal = await started.pending
  await first.sessions.leave(first.session, teardown)
  const second = setup({sessions: first.sessions, input: {...command, uid: 'ownerB'}})
  assert.equal(signal.aborted, true)
  release.done()
  assert.deepEqual(await request, {status: 'denied'})
  assert.deepEqual(await first.arrival.revoke(command.grantId), {status: 'denied'})
  assert.deepEqual(await first.binder.gateway.authorize(second.session, command.grantId, second.session.signal), {status: 'denied'})
  assert.deepEqual(first.state.notifications, [])
  assert.deepEqual(second.state.notifications, [])
  assert.deepEqual(await second.arrival.revoke('grant-other-account'), {status: 'denied'})
  assert.deepEqual(second.state.notifications, [])
  assert.deepEqual(await second.arrival.arrive({...command, uid: 'ownerB'}, 'proof'), {status: 'proposed'})
  assert.deepEqual(first.db.data.reviews, [])
  assert.equal(second.db.data.reviews.length, 1)
})

test('a proof for a prior process cannot replay against the same enrollment and generation', async () => {
  const prior = setup()
  const reopened = setup()
  assert.equal(prior.session.generation, reopened.session.generation)
  assert.notEqual(prior.binder.binding.sessionNonce, reopened.binder.binding.sessionNonce)
  reopened.state.proofs.set('old-proof', prior.state.proofs.get('proof'))
  assert.deepEqual(await reopened.arrival.arrive(command, 'old-proof'), {status: 'denied'})
  assert.equal(reopened.db.revision, 1)
})

test('provider hints have no authority and recheck previously verified grants', async () => {
  const {arrival, inbox, db, state} = setup()
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'denied'})
  assert.equal(state.calls.length, 0)
  await arrival.arrive(command, 'proof')
  const bearer = state.bearer
  state.bearer = ''
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'unavailable'})
  assert.deepEqual(state.notifications, [])
  state.bearer = 'Bearer expired'
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'denied'})
  assert.deepEqual(state.notifications, [])
  state.bearer = bearer
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'verified'})
  state.access = 'revoked'
  for (const patch of [{uid: 'other'}, {workspace: 'other'}, {device: 'other'}, {grantId: 'other'}, {scope: 'other'},
    {principal: 'other'}, {subjectId: 'other'}]) {
    state.revocationPatch = patch
    assert.deepEqual(await arrival.refresh(command.grantId), {status: 'denied'})
    assert.deepEqual(state.notifications, [])
  }
  state.revocationPatch = undefined
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'denied'})
  assert.deepEqual(state.notifications, [command.grantId])
  state.access = 'verified'
  await assert.rejects(inbox.review(command, 'approved'))
  assert.equal(db.data.reviews[0].state, 'pending')
  assert.deepEqual(db.data.effects, [])
})

test('an explicitly confirmed provider revocation fences a previously leased commit', async () => {
  const {arrival, binder, state, db} = setup()
  const started = defer()
  const release = defer()
  state.commitBarrier = async () => {
    started.done()
    await release.pending
    assert.equal(binder.deliveryFence()?.signal.aborted, true)
  }
  const request = arrival.arrive(command, 'proof')
  await started.pending
  state.access = 'revoked'
  assert.deepEqual(await arrival.refresh(command.grantId), {status: 'denied'})
  release.done()
  assert.deepEqual(await request, {status: 'denied'})
  assert.equal(db.data.grants[0].revoked, true)
  assert.deepEqual(db.data.reviews, [])
})

test('the native commit fence is active only during arrival and uses the shorter verified expiry', async () => {
  const {arrival, binder, state} = setup()
  assert.equal(binder.deliveryFence(), undefined)
  state.leaseExpiry = fixture.now + 50
  let fence
  state.commitBarrier = async () => { fence = binder.deliveryFence() }
  assert.deepEqual(await arrival.arrive(command, 'proof'), {status: 'proposed'})
  assert.deepEqual(fence.command, command)
  assert.equal(Object.isFrozen(fence.command), true)
  assert.equal(fence.expires, fixture.now + 50)
  assert.equal(fence.signal.aborted, true)
  assert.equal(binder.deliveryFence(), undefined)
})
