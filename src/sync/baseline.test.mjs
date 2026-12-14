import assert from 'node:assert/strict'
import test from 'node:test'
import pilot from '../../contracts/sync/v1/pilot.json' with {type: 'json'}
import {Sessions} from '../account/session.ts'
import {PairBaseline, baselineFingerprint} from './baseline.ts'
import {digest, submit} from './protocol.ts'

const {subject, task, planner, theirs} = pilot.operations
const cloud = {kind: 'cloud'}
const pair = {kind: 'peer', peerId: 'phone1', pairId: 'pair1'}
const identity = {project: 'demo-studyflow', uid: 'ownerA', workspace: 'pilot1', device: 'pc1', googleSub: 'synthetic'}
const empty = () => ({ownerUid: identity.uid, workspaceId: identity.workspace, changes: []})
const changed = async (operation, patch) => {
  const next = {...structuredClone(operation), ...patch}
  next.payloadDigest = await digest(next)
  return next
}
const phoneSubject = await changed(subject, {deviceId: 'phone1', origin: 'android'})
const sibling = await changed(subject, {operationId: 'sibling-op', entityId: 'S2'})

async function verified(route, operations) {
  const journal = empty()
  const entries = []
  for (const operation of operations) {
    const {sequence, revision, status} = await submit(journal, {uid: identity.uid, workspaceId: identity.workspace,
      deviceId: operation.deviceId}, operation, Number.POSITIVE_INFINITY)
    assert.equal(status, 'accepted')
    entries.push({sequence, revision, operation})
  }
  return {route, cursor: entries.length, entries, pending: [], acks: [], provisional: [], failedAcks: 0}
}

async function setup(source = [phoneSubject, task, planner], target = [], apply) {
  const state = {version: 1, project: identity.project, journal: {...empty(), changes: [...source]}, mode: pair,
    activation: 2, local: [], reviews: [], routes: [await verified(cloud, source), await verified(pair, target)]}
  const sessions = new Sessions()
  const session = sessions.open(identity)
  const calls = []
  const baseline = new PairBaseline(sessions, session, async () => state, async (plan, signal) => {
    calls.push(plan)
    return apply?.(plan, signal)
  })
  return {state, baseline, calls, sessions, session}
}

const select = entityIds => ({pair, source: cloud, entityIds})

test('explicit preview seeds only missing verified prerequisite history and preserves original authors', async () => {
  const unrelated = await changed(sibling, {deviceId: 'phone2', origin: 'android'})
  const {baseline, calls} = await setup([phoneSubject, task, planner, unrelated], [sibling])
  const preview = await baseline.preview(select(['P1']))
  assert.equal(preview.operationCount, 3)
  assert.deepEqual(preview.affectedEntityIds, ['S1', 'T1', 'P1'])
  assert.deepEqual(calls, [])
  await baseline.approve(preview)
  const [{fingerprint, ...plan}] = calls
  assert.equal(fingerprint, await baselineFingerprint(plan))
  assert.equal(preview.fingerprint, fingerprint)
  assert.deepEqual(plan.targetEntries, [sibling.payloadDigest])
  assert.deepEqual(plan.sourceEntries.map(entry => entry.operation), [phoneSubject, task, planner])
  assert.deepEqual(plan.sourceEntries.map(entry => entry.operation.deviceId), ['phone1', 'pc1', 'pc1'])
  await assert.rejects(baseline.approve(preview), /stale/)
})

test('existing pair prerequisites are skipped without copying another device’s authorship', async () => {
  const {baseline, calls} = await setup([phoneSubject, task], [phoneSubject])
  const preview = await baseline.preview(select(['T1']))
  assert.equal(preview.operationCount, 1)
  await baseline.approve(preview)
  assert.deepEqual(calls[0].targetEntries, [phoneSubject.payloadDigest])
  assert.deepEqual(calls[0].sourceEntries.map(entry => entry.operation), [task])
})

test('independent mode and route reactivation invalidate old approval', async () => {
  const {state, baseline, calls} = await setup()
  const preview = await baseline.preview(select(['P1']))
  state.mode = 'independent'
  await assert.rejects(baseline.preview(select(['P1'])), /inactive/)
  state.mode = pair
  state.activation++
  await assert.rejects(baseline.approve(preview), /stale/)
  assert.deepEqual(calls, [])
})

test('a changed selection, source history, or paired target makes a preview stale', async () => {
  const {state, baseline, calls} = await setup()
  const preview = await baseline.preview(select(['P1']))
  await assert.rejects(baseline.approve({...preview, entityIds: ['S1']}), /stale/)
  state.routes[0] = await verified(cloud, [phoneSubject, task, planner, theirs])
  await assert.rejects(baseline.approve(preview), /stale/)
  const refreshed = await baseline.preview(select(['P1']))
  state.routes[1] = await verified(pair, [sibling])
  await assert.rejects(baseline.approve(refreshed), /stale/)
  assert.deepEqual(calls, [])
})

test('local and verified tombstones, divergent or provisional histories and third-device drafts block a seed', async () => {
  const deleted = await changed(pilot.operations.remove, {baseRevision: 1})
  const fromOther = await changed(subject, {deviceId: 'phone2', origin: 'android'})
  const denied = await setup([fromOther, task])
  await assert.rejects(denied.baseline.preview(select(['T1'])), /outside this pair/)
  const remoteDeleted = await setup([phoneSubject, task, deleted])
  await assert.rejects(remoteDeleted.baseline.preview(select(['T1'])), /deleted/)
  const localDeleted = await setup([phoneSubject, task])
  localDeleted.state.journal.changes.push(deleted)
  await assert.rejects(localDeleted.baseline.preview(select(['T1'])), /deleted/)
  const divergent = await setup([phoneSubject, task], [subject])
  await assert.rejects(divergent.baseline.preview(select(['T1'])), /diverged/)
  const pending = await setup([phoneSubject, task])
  pending.state.routes[1].provisional.push({sequence: 1})
  await assert.rejects(pending.baseline.preview(select(['T1'])), /Refresh/)
})

test('aborted or revoked sessions cannot apply a seed after preview', async () => {
  const aborted = await setup()
  const preview = await aborted.baseline.preview(select(['P1']))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(aborted.baseline.approve(preview, controller.signal), {name: 'AbortError'})
  assert.equal(aborted.calls.length, 0)
  let started
  const inFlight = new Promise(resolve => { started = resolve })
  const live = await setup(undefined, [], async (_plan, signal) => {
    started(signal)
    await new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}))
    signal.throwIfAborted()
  })
  const loading = live.baseline.approve(await live.baseline.preview(select(['P1'])))
  const signal = await inFlight
  const noop = async () => {}
  await live.sessions.leave(live.session, {stopJobs: noop, clearViews: noop, flush: noop, close: noop})
  assert.equal(signal.aborted, true)
  await assert.rejects(loading, {name: 'AbortError'})
})
