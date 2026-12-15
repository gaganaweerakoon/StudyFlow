import assert from 'node:assert/strict'
import test from 'node:test'
import pilot from '../../contracts/sync/v1/pilot.json' with {type: 'json'}
import {Sessions} from '../account/session.ts'
import {digest, records, submit} from './protocol.ts'
import {Replica} from './replica.ts'

const fixture = pilot.operations
const cloud = {kind: 'cloud'}
const peer = {kind: 'peer', peerId: 'phone1', pairId: 'pair1'}
const time = Date.parse('2026-12-14T02:00:00Z')
const identity = {project: 'demo-studyflow', uid: 'ownerA', workspace: 'pilot1', device: 'pc1', googleSub: 'synthetic'}
const store = () => {
  let value = null
  return {
    async read() { return structuredClone(value) },
    async save(expected, nonce, data) {
      assert.match(nonce, /^[a-f0-9-]+$/)
      if ((value?.revision ?? 0) !== expected) throw Error('CAS miss')
      value = JSON.parse(JSON.stringify({revision: expected + 1, data}))
      return value.revision
    },
  }
}
const target = (pageSize = 16) => {
  const journal = {ownerUid: identity.uid, workspaceId: identity.workspace, changes: []}
  const calls = []
  const add = operation => submit(journal, {uid: identity.uid, workspaceId: identity.workspace, deviceId: operation.deviceId}, operation, time)
  const transport = async (_route, request) => {
    calls.push(structuredClone(request))
    if (request.kind === 'push') return add(request.operation)
    if (request.cursor > journal.changes.length) return {status: 'rebaseline'}
    return {status: 'page', head: journal.changes.length, entries: journal.changes.slice(request.cursor, request.cursor + pageSize)
      .map((operation, index) => {
        const sequence = request.cursor + index + 1
        const revision = journal.changes.slice(0, sequence).filter(op => op.entityId === operation.entityId).length
        return {operation, sequence, revision}
      })}
  }
  return {transport, add, journal, calls}
}
const open = (storage, transport, options = {}, actor = identity, sessions = new Sessions()) => {
  const session = sessions.open(actor)
  return {session, sessions, replica: new Replica(sessions, session, storage, transport,
    {now: () => time, wait: async () => {}, ...options})}
}
const updated = async (op, patch) => {
  const replacement = {...structuredClone(op), ...patch}
  replacement.payloadDigest = await digest(replacement)
  return replacement
}
const local = async (replica, ...operations) => {
  for (const op of operations) assert.equal((await replica.commit(op)).status, 'committed', op.operationId)
}
const body = async replica => (await replica.snapshot()).journal
const noop = async () => {}
const teardown = {stopJobs: noop, clearViews: noop, flush: noop, close: noop}

async function seeded(options) {
  const db = store()
  const server = target(options?.pageSize)
  const binding = open(db, server.transport, options)
  const {replica} = binding
  await replica.setMode(cloud)
  await local(replica, fixture.subject, fixture.task)
  assert.equal(await replica.sync('startup'), 'synced')
  return {db, server, ...binding}
}

test('offline commit, bounded retry and exact lost acknowledgements survive reopening', async () => {
  const db = store()
  const server = target()
  const waits = []
  const events = []
  let lose = true
  const transport = async (route, request) => {
    const response = await server.transport(route, request)
    if (lose && request.kind === 'push' && request.operation.operationId === fixture.task.operationId) throw Error('CANARY')
    return response
  }
  const {replica, sessions, session} = open(db, transport, {random: () => 0.5, wait: async ms => waits.push(ms),
    onDiagnostic: event => events.push(event)})
  await replica.setMode(cloud)
  await local(replica, fixture.subject, fixture.task)
  assert.equal(records(await body(replica)).get('T1').revision, 1)
  assert.equal(await replica.sync('startup'), 'unavailable')
  assert.deepEqual(waits, [150, 300])
  assert.equal(events[0].failedAcks, 1)
  assert.equal(events[0].pending, 1)
  assert.ok(!JSON.stringify(events).includes('CANARY'))
  const repeated = server.calls.filter(call => call.kind === 'push' && call.operation.operationId === fixture.task.operationId)
  assert.deepEqual(repeated.map(call => call.operation), [fixture.task, fixture.task, fixture.task])
  assert.equal(server.journal.changes.length, 2)
  assert.equal((await replica.snapshot()).routes[0].cursor, 1)
  await sessions.leave(session, teardown)
  lose = false
  const reopened = open(db, transport).replica
  assert.equal(await reopened.sync('reconnect'), 'synced')
  const snapshot = await reopened.snapshot()
  assert.deepEqual(snapshot.routes[0].pending, [])
  assert.equal(snapshot.routes[0].cursor, 2)
  assert.equal(snapshot.routes[0].acks.length, 2)
  assert.equal(snapshot.journal.changes.length, 2)
  assert.equal(server.calls.filter(call => call.kind === 'push').length, 4)
  await local(reopened, fixture.task)
  assert.equal((await reopened.commit(fixture.reuse)).status, 'reused')
})

test('independent changes require explicit sharing and cloud, peer and re-pair progress stay separate', async () => {
  const online = target()
  const link = target(1)
  const renewed = target()
  const {replica} = open(store(), (route, request) =>
    (route.kind === 'cloud' ? online : route.pairId === peer.pairId ? link : renewed).transport(route, request))
  await local(replica, fixture.subject, fixture.task)
  assert.equal(await replica.sync('foreground'), 'stopped')
  assert.equal(online.calls.length, 0)
  await replica.setMode(cloud)
  await replica.sync('startup')
  assert.equal(online.calls.filter(call => call.kind === 'push').length, 0)
  assert.equal(await replica.share(cloud, [fixture.task.operationId, fixture.subject.operationId]), 2)
  await replica.sync('manual')
  assert.equal(online.journal.changes.length, 2)
  await replica.setMode(peer)
  await replica.sync('startup')
  assert.equal(link.journal.changes.length, 0)
  assert.equal(await replica.share(peer, [fixture.subject.operationId]), 1)
  await replica.sync('manual')
  assert.equal((await link.add(fixture.past)).status, 'accepted')
  await replica.sync('notification')
  assert.equal(records(await body(replica)).get('F1').revision, 1)
  await assert.rejects(replica.share(cloud, [fixture.past.operationId]), /unavailable/)
  await replica.setMode({...peer, pairId: 'pair2'})
  await replica.sync('reconnect')
  assert.equal(renewed.calls[0].cursor, 0)
  const snapshot = await replica.snapshot()
  assert.deepEqual(snapshot.routes.map(route => [route.cursor, route.acks.length]), [[2, 2], [2, 1], [0, 0]])
  assert.equal(link.calls.filter(call => call.kind === 'push').length, 1)
  assert.deepEqual((await replica.diagnostics()).routes.map(route => route.route), ['cloud', 'peer', 'peer'])
})

test('only eligible fields enter local sync and a route cannot infer private dependencies', async () => {
  const remote = target()
  const {replica} = open(store(), remote.transport)
  await local(replica, fixture.subject)
  const excluded = await updated(fixture.task, {changedFields: {...fixture.task.changedFields, note: 'CANARY'}})
  assert.equal((await replica.commit(excluded)).status, 'invalid')
  await replica.setMode(cloud)
  await local(replica, fixture.task)
  await replica.sync('manual')
  assert.equal(remote.calls.filter(call => call.kind === 'push').length, 0)
  assert.equal((await replica.snapshot()).reviews[0].reason, 'link')
  assert.ok(!JSON.stringify(await replica.diagnostics()).includes('CANARY'))
})

test('overlapping edits preserve both versions and Keep mine sends a fresh reviewed ID', async () => {
  const {replica, server} = await seeded()
  await local(replica, fixture.mine)
  assert.equal((await server.add(fixture.theirs)).status, 'accepted')
  assert.equal(await replica.sync('foreground'), 'conflict')
  const disputed = await replica.snapshot()
  assert.equal(disputed.reviews.length, 1)
  const review = disputed.reviews[0]
  assert.equal(review.mine.fields.title, 'Matrices')
  assert.equal(review.other.fields.title, 'Algebra')
  assert.equal(disputed.routes[0].cursor, 3)
  assert.deepEqual(disputed.routes[0].pending, [fixture.mine.operationId])
  assert.equal(await replica.resolve(review.id, 'mine', fixture.mine), 'invalid')
  const replacement = await updated(fixture.mine, {operationId: 'approved-new', baseRevision: 2})
  assert.equal(await replica.resolve(review.id, 'mine', replacement), 'resolved')
  assert.equal(await replica.sync('manual'), 'synced')
  assert.equal(records(server.journal).get('T1').fields.title, 'Matrices')
  assert.equal((await replica.snapshot()).reviews.length, 0)
  assert.deepEqual(server.calls.filter(call => call.kind === 'push').map(call => call.operation.operationId),
    [fixture.subject.operationId, fixture.task.operationId, replacement.operationId])
})

test('disjoint edits merge without generating an echo and preserve distinct local and wire revisions', async () => {
  const {replica, server} = await seeded({pageSize: 1})
  await local(replica, fixture.mine)
  assert.equal((await server.add(fixture.disjoint)).status, 'accepted')
  await replica.sync('notification')
  const snapshot = await replica.snapshot()
  assert.deepEqual(records(snapshot.journal).get('T1').fields, {title: 'Matrices', subjectId: 'S1', completed: true})
  assert.deepEqual(snapshot.reviews, [])
  assert.equal(snapshot.routes[0].acks.at(-1).revision, 3)
  assert.equal(server.calls.filter(call => call.kind === 'push').length, 3)
})

test('remote tombstone requires review, Keep other retains unrelated focus and refuses resurrection', async () => {
  const {replica, server} = await seeded()
  await local(replica, fixture.planner)
  await replica.sync()
  assert.equal((await server.add(fixture.past)).status, 'accepted')
  const deletion = await updated(fixture.remove, {deviceId: 'phone1', origin: 'android', baseRevision: 1})
  assert.equal((await server.add(deletion)).status, 'linked')
  assert.equal((await server.add(fixture.detach)).status, 'accepted')
  assert.equal((await server.add(deletion)).status, 'accepted')
  await local(replica, fixture.mine)
  await replica.sync('reconnect')
  const review = (await replica.snapshot()).reviews[0]
  assert.equal(review.mine.fields.title, 'Matrices')
  assert.equal(review.other.deleted, true)
  assert.equal(await replica.resolve(review.id, 'other'), 'resolved')
  const snapshot = await replica.snapshot()
  const rows = records(snapshot.journal)
  assert.equal(rows.get('T1').deleted, true)
  assert.equal(rows.get('F1').revision, 1)
  assert.equal(rows.get('P1').fields.taskId, null)
  assert.deepEqual(snapshot.routes[0].pending, [])
  assert.equal((await replica.commit(await updated(fixture.task, {operationId: 'resurrection'}))).status, 'conflict')
})

test('quota pause retains the optimistic record and resumes only by owner action', async () => {
  const db = store()
  const remote = target()
  let quota = true
  let attempts = 0
  const transport = (route, request) => {
    if (request.kind === 'push' && ++attempts && quota) return Promise.resolve({status: 'quota'})
    return remote.transport(route, request)
  }
  let {replica} = open(db, transport)
  await replica.setMode(cloud)
  await local(replica, fixture.subject)
  assert.equal(await replica.sync('startup'), 'quota')
  assert.equal(attempts, 1)
  replica = open(db, transport).replica
  quota = false
  assert.equal(await replica.sync('reconnect'), 'quota')
  assert.equal(attempts, 1)
  assert.equal(records(await body(replica)).get('S1').revision, 1)
  assert.equal((await replica.diagnostics()).routes[0].pending, 1)
  assert.equal(await replica.resume(), 'synced')
  assert.equal(attempts, 2)
  assert.equal((await replica.diagnostics()).routes[0].pending, 0)
})

test('rebaseline fetches a complete verified prefix before writes and retains unsent local work', async () => {
  const {db, server} = await seeded()
  let expired = true
  const transport = (route, request) => request.kind === 'pull' && request.cursor > 0 && expired ?
    Promise.resolve({status: 'rebaseline'}) : server.transport(route, request)
  const {replica} = open(db, transport)
  await local(replica, fixture.mine)
  assert.equal(await replica.sync('reconnect'), 'rebaseline')
  assert.equal(await replica.resume(), 'rebaseline')
  expired = false
  assert.equal(await replica.rebaseline(), 'rebaselined')
  assert.equal(records(await body(replica)).get('T1').fields.title, 'Matrices')
  assert.equal((await replica.snapshot()).routes[0].pending.length, 1)
  assert.equal(await replica.sync(), 'synced')
  assert.equal(server.journal.changes.length, 3)
})

test('an interrupted account or route switch fences transport replies before durable apply', async () => {
  const {db, server} = await seeded()
  assert.equal((await server.add(fixture.theirs)).status, 'accepted')
  let release
  let announce
  const started = new Promise(resolve => { announce = resolve })
  const transport = async (route, request, signal) => {
    announce(signal)
    await new Promise(resolve => { release = resolve })
    return server.transport(route, request)
  }
  const {replica, sessions, session} = open(db, transport)
  const syncing = replica.sync('foreground')
  const signal = await started
  await replica.setMode('independent')
  await replica.setMode(cloud)
  assert.equal(signal.aborted, true)
  release()
  assert.equal(await syncing, 'stopped')
  assert.equal((await replica.snapshot()).routes[0].cursor, 2)
  const binding = open(db, transport)
  const second = binding.replica.sync('reconnect')
  await new Promise(resolve => { announce = resolve }).then(() => binding.sessions.leave(binding.session, teardown))
  release()
  assert.equal(await second, 'stopped')
  const other = open(store(), server.transport, {}, {...identity, uid: 'ownerB'}, binding.sessions).replica
  assert.equal((await other.snapshot()).journal.ownerUid, 'ownerB')
  assert.deepEqual((await other.snapshot()).journal.changes, [])
  assert.equal((await db.read()).data.routes[0].cursor, 2)
  await sessions.leave(session, teardown)
})

test('CAS retries concurrent commits and a failed local write leaves neither row nor outbox', async () => {
  const db = store()
  const a = open(db, target().transport).replica
  const b = open(db, target().transport).replica
  await a.setMode(cloud)
  const second = await updated(fixture.subject, {operationId: 'second-subject', entityId: 'S2'})
  await Promise.all([local(a, fixture.subject), local(b, second)])
  assert.equal((await a.snapshot()).routes[0].pending.length, 2)
  const blocked = {...db, save: async () => { throw Error('Disk full') }}
  await assert.rejects(open(blocked, target().transport).replica.commit(fixture.task), /Disk full/)
  const state = await a.snapshot()
  assert.equal(state.routes[0].pending.length, 2)
  assert.equal(records(state.journal).has('T1'), false)
  await local(a, fixture.task)
  assert.equal((await a.snapshot()).routes[0].pending.length, 3)
})

test('unauthorized, mismatched-version and incomplete pages preserve cursor and records atomically', async () => {
  for (const [operation, responseStatus] of [
    [await updated(fixture.task, {ownerUid: 'ownerB'}), 'denied'],
    [await updated(fixture.task, {deviceId: 'phone2'}), 'denied'],
    [await updated(fixture.task, {protocolVersion: 2}), 'version'],
  ]) {
    const {replica} = open(store(), async () => ({status: 'page', head: 2, entries: [
      {sequence: 1, revision: 1, operation: fixture.subject}, {sequence: 2, revision: 1, operation},
    ]}))
    await replica.setMode(peer)
    assert.equal(await replica.sync(), responseStatus)
    assert.deepEqual((await body(replica)).changes, [])
    assert.equal((await replica.snapshot()).routes[0].cursor, 0)
  }
  const {replica} = open(store(), async () => ({status: 'page', head: 3, entries: []}))
  await replica.setMode(cloud)
  assert.equal(await replica.sync(), 'rebaseline')
  assert.equal((await replica.snapshot()).routes[0].cursor, 0)
})

test('historical records accepted by the exchange can land on a receiver with a behind clock', async () => {
  const remote = target(1)
  assert.equal((await remote.add(fixture.subject)).status, 'accepted')
  assert.equal((await remote.add(fixture.past)).status, 'accepted')
  const {replica} = open(store(), remote.transport, {now: () => 0})
  await replica.setMode(peer)
  assert.equal(await replica.sync('startup'), 'synced')
  assert.deepEqual(remote.calls.map(call => call.cursor), [0, 1])
  assert.equal(records(await body(replica)).get('F1').revision, 1)
})

test('a push accepted by transport stays pending until a matching journal page proves it', async () => {
  const db = store()
  const remote = target()
  let falseReply = true
  const transport = (route, request) => falseReply && request.kind === 'push' ? Promise.resolve({status: 'accepted',
    sequence: 1, revision: 1, operationId: request.operation.operationId, payloadDigest: request.operation.payloadDigest}) :
    remote.transport(route, request)
  const {replica} = open(db, transport)
  await replica.setMode(cloud)
  await local(replica, fixture.subject)
  assert.equal(await replica.sync(), 'rebaseline')
  let queue = (await replica.snapshot()).routes[0]
  assert.deepEqual(queue.pending, [fixture.subject.operationId])
  assert.equal(queue.acks.length, 0)
  assert.equal(queue.provisional.length, 1)
  falseReply = false
  assert.equal(await replica.rebaseline(), 'rebaselined')
  queue = (await replica.snapshot()).routes[0]
  assert.deepEqual(queue.pending, [fixture.subject.operationId])
  assert.equal(queue.provisional.length, 0)
  assert.equal(await replica.sync(), 'synced')
  assert.equal(remote.journal.changes.length, 1)
  assert.equal((await replica.snapshot()).routes[0].acks.length, 1)
})

test('request deadlines abort unresponsive transports without consuming local outbox', async () => {
  const signals = []
  const {replica} = open(store(), (_route, request, signal) => {
    if (request.kind === 'pull') return Promise.resolve({status: 'page', head: 0, entries: []})
    signals.push(signal)
    return new Promise(() => {})
  }, {timeoutMs: 5})
  await replica.setMode(cloud)
  await local(replica, fixture.subject)
  assert.equal(await replica.sync(), 'unavailable')
  assert.equal(signals.length, 3)
  assert.ok(signals.every(signal => signal.aborted))
  assert.equal((await replica.snapshot()).routes[0].pending.length, 1)
})

test('rebaseline supports more than sixteen short peer pages and rejects invalid persisted binding', async () => {
  const db = store()
  const remote = target(1)
  for (let index = 0; index < 18; index++) {
    const op = await updated(fixture.subject, {operationId: `short-op-${index}`, entityId: `short-subject-${index}`})
    assert.equal((await remote.add(op)).status, 'accepted')
  }
  const {replica} = open(db, remote.transport)
  await replica.setMode(peer)
  assert.equal(await replica.rebaseline(), 'rebaselined')
  assert.equal((await replica.snapshot()).routes[0].cursor, 18)
  const staleRead = async () => {
    const saved = await db.read()
    saved.data.routes[0].cursor++
    return saved
  }
  await assert.rejects(open({...db, read: staleRead}, remote.transport).replica.snapshot(), /cursor/)
  await assert.rejects(open(db, remote.transport, {}, {...identity, uid: 'ownerB'}).replica.snapshot(), /binding/)
})

test('reopen refuses foreign drafts, dangling outbox IDs and fabricated durable receipts before transport', async () => {
  const {replica, db, server} = await seeded()
  await local(replica, fixture.mine)
  await server.add(fixture.theirs)
  assert.equal(await replica.sync('foreground'), 'conflict')
  const original = await db.read()
  const calls = server.calls.length
  for (const damage of [
    data => { data.reviews[0].drafts[0].ownerUid = 'other' },
    data => { data.reviews[0].entityId = 'different' },
    data => { data.reviews[0].route = peer },
    data => { data.routes[0].pending.push('missing') },
    data => { data.routes[0].pending.push(fixture.mine.operationId) },
    data => { data.routes[0].acks[0].sequence = 99 },
    data => { data.routes[0].provisional.push(data.routes[0].acks[0]) },
  ]) {
    const row = structuredClone(original)
    damage(row.data)
    const reopened = open({read: async () => row, save: assert.fail}, server.transport)
    await assert.rejects(reopened.replica.snapshot(), /Invalid replica/)
  }
  assert.equal(server.calls.length, calls)
  assert.deepEqual(await db.read(), original)
})

test('shared screen fences stale edits and review decisions when the authorized route changes',async()=>{
  const {studyWorkspace}=await import('./workspace.ts')
  const {replica,session,server}=await seeded()
  let wakes=0
  const screen=studyWorkspace(session,replica,'windows',()=>wakes++)
  const {activation,tasks}=await screen.view()
  await screen.edit(activation,{kind:'rename',title:'Matrices',privateNote:'never transmit'},tasks[0])
  assert.equal(wakes,1)
  assert.deepEqual((await body(replica)).changes.at(-1).changedFields,{title:'Matrices'})
  assert.equal((await server.add(fixture.theirs)).status,'accepted')
  assert.equal(await replica.sync(),'conflict')
  const [review]=(await screen.view()).reviews
  await replica.setMode(peer)
  await assert.rejects(screen.edit(activation,{kind:'subject',title:'Wrong route'}))
  await assert.rejects(screen.resolve(activation,review.id,'other'))
  await replica.setMode(cloud)
  await assert.rejects(screen.resolve(activation,review.id,'mine'))
  assert.equal(wakes,1)
  const current=await screen.view()
  await screen.resolve(current.activation,review.id,'mine')
  assert.equal(wakes,2)
  assert.equal(await replica.sync(),'synced')
  assert.equal(records(server.journal).get('T1').fields.title,'Matrices')
  assert.equal((await screen.view()).reviews.length,0)
})

test('shared planner moves one slot while actual seconds use only recorded intervals across midnight',async()=>{
  const {studyWorkspace}=await import('./workspace.ts')
  const {replica,session,server}=await seeded()
  const screen=studyWorkspace(session,replica,'windows',()=>{})
  const {activation}=await screen.view()
  const id=await screen.edit(activation,{kind:'schedule',title:'Plan',subjectId:'S1',
    date:'2026-12-12',wallTime:'21:00',durationMinutes:90,zone:'Asia/Colombo'})
  const plan=await screen.view()
  assert.deepEqual(plan.actual,[])
  assert.equal(plan.planner[0].id,id)
  await screen.edit(activation,{kind:'move',date:'2026-12-13',wallTime:'07:00'},plan.planner[0])
  assert.equal((await server.add(fixture.past)).status,'accepted')
  assert.equal(await replica.sync(),'synced')
  const view=await screen.view()
  assert.equal(view.planner.length,1)
  assert.equal(view.planner[0].fields.wallTime,'07:00')
  assert.deepEqual(view.actual,[{day:'2026-12-12 · Asia/Colombo',seconds:600},{day:'2026-12-13 · Asia/Colombo',seconds:900}])
  const duplicate=await updated(fixture.past,{operationId:'overlap',entityId:'F2'})
  assert.equal((await server.add(duplicate)).status,'accepted')
  assert.equal(await replica.sync(),'synced')
  assert.equal((await screen.view()).actual,null)
})
