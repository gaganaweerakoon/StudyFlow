// node --import fake-indexeddb/auto --import tsx --test tests/next/bugs/sync-reconnect.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { Coordinator } from '../../../src/companion/coordinator.ts';
import { request } from '../../../src/companion/protocol.ts';
import { index } from '../../../src/companion/reconciliation.ts';
import { empty, freshTask } from '../../../src/mobile/standalone/model.ts';
import { encodePhone } from '../../../src/mobile/standalone/projection.ts';
import { workspace } from '../../../src/mobile/standalone/storage.ts';
import { acknowledge, applyCommit, prepare } from '../../../src/mobile/standalone/transactions.ts';
import { snapshotChanges } from '../../../src/mobile/standalone/journal.ts';

Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null }, configurable: true });

test('an offline edit and undo opens review instead of endlessly retrying a rejected PC write', async () => {
  const task = freshTask('Original');
  const key = 'tasks/' + task.id;
  const initial = { ...empty(), tasks: [task] };
  const phone = await workspace();
  await phone.write(initial);
  await phone.transition(phone.journal().rev, j => {
    j.pc = 'windows';
    j.peer = 'pair';
    j.baseline = 'shared';
    j.pending = [];
  });
  await phone.write({ ...initial, tasks: [{ ...task, title: 'Temporary' }] });
  await phone.write(initial);
  const reopened = await workspace();
  const db = {
    pc: 'windows', pcRev: 2, revision: 2, serial: 0, epoch: 0, changes: [],
    state: { baseline: 'shared', ancestor: index(await encodePhone(initial)) },
  };
  const other = freshTask('Unrelated edit');
  const pc = await encodePhone({ ...initial, tasks: [{ ...task, title: 'Windows edit' }, other] });
  const io = {
    read: async () => ({ raw: pc, journal: structuredClone(db) }),
    persist: async (state, content) => {
      assert.equal(content, undefined);
      db.state = structuredClone(state);
      db.serial++;
    },
    changed: () => false,
    assertActive() {},
    async backup() {},
  };
  let source = reopened.data;
  let coordinator;
  const send = async (action, fields = {}) => {
    const { rev: phoneRev, baseline, phone } = reopened.journal();
    const head = { v: 2, requestId: 'request', pc: db.pc, phone, phoneRev, baseline,
      session: 'session', seq: 1, pcRev: db.pcRev };
    const reply = await coordinator.handle(request({ ...head, action, ...fields }), io);
    return { ...head, ...reply };
  };
  const connect = async (legacy = false) => {
    coordinator = new Coordinator(structuredClone(db));
    const response = await send('hello', { seq: 0, session: null,
      capabilities: ['review', 'receipts', 'tombstones', 'safe-reconnect-v1'] });
    assert.equal(response.action, 'snapshot');
    const state = reopened.journal();
    return send('snapshot', { raw: await encodePhone(source), ...(legacy ? { deleted: [] } : snapshotChanges(state)) });
  };
  const finish = async (reply, plan) => {
    await prepare(reopened, source, reply, false, () => {}, plan);
    const commit = await send('ready', { tx: reply.tx });
    source = await applyCommit(reopened, commit, () => {});
    await send('ack', { tx: reply.tx });
    await acknowledge(reopened, reply.tx);
  };

  const state = reopened.journal();
  assert.deepEqual(snapshotChanges(state), { deleted: [], pending: [key] });
  assert.deepEqual(snapshotChanges({ ...state, resetRev: state.rev }), { deleted: [] });
  assert.deepEqual(snapshotChanges({ ...state, baseline: undefined }), { deleted: [] });
  // An older snapshot without the optional hint retains its former policy.
  // The independent phone guard must still reject the same unsafe proposal.
  for (let i = 0; i < 2; i++) {
    const legacy = await connect(true);
    assert.equal(legacy.action, 'prepare');
    await assert.rejects(send('snapshot', { raw: pc, deleted: [], pending: [{}] }), /Invalid snapshot/);
    await assert.rejects(finish(legacy), /Review required after reconnect/);
    assert.equal(reopened.journal().stage, undefined);
  }
  const safe = await connect();
  assert.equal(safe.action, 'prepare');
  await finish(safe);
  assert.deepEqual(source.tasks.map(t => t.title), ['Original', 'Unrelated edit']);
  const review = await connect();
  assert.equal(review.action, 'review');
  assert.deepEqual(review.plan.rows.map(r => r.key), [key]);
  assert.equal(reopened.journal().pending.length, 2);
  const approved = await send('decide', { planId: review.plan.id, choices: { [key]: 'pc' } });
  await finish(approved, review.plan);
  const final = await workspace();
  assert.deepEqual(final.data.tasks.map(t => t.title), ['Windows edit', 'Unrelated edit']);
  assert.deepEqual(final.journal().pending, []);
  assert.equal((await connect()).action, 'live');
});
