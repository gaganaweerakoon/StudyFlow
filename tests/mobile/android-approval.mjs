import test from 'node:test';
import assert from 'node:assert/strict';
import { index, summary } from '../../src/companion/reconciliation.ts';
import { empty, freshTask } from '../../src/mobile/standalone/model.ts';
import { decodePhone, encodePhone } from '../../src/mobile/standalone/projection.ts';
import { workspace } from '../../src/mobile/standalone/storage.ts';
import { applyCommit, prepare } from '../../src/mobile/standalone/transactions.ts';

globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
    this.onload();
  }
};
globalThis.localStorage = { getItem: () => null };

const note = (id, bytes) => ({ id, title: 'සටහන', subject: '', body: '', folder: '', ink: [],
  assets: [{ id: 'attachment', name: 'same.txt', file: new Blob([bytes], { type: 'text/plain' }), ink: [] }],
});

test('review binds Windows file bytes and keep-both retains the exact original', async () => {
  const phone = await workspace();
  const source = await phone.write({ ...empty(), notes: [note('n', 'phone')] });
  const { rev } = phone.journal();
  await phone.transition(rev, state => { state.pc = 'windows'; state.peer = 'pin|pair'; });
  const before = index(await encodePhone(source));
  const remote = { ...source, notes: [note('n', 'winpc')] };
  const raw = await encodePhone(remote);
  const key = 'notes/n';
  const plan = { id: 'review', pcRev: 2, phoneRev: rev, rows: [{ id: key, key, kind: 'conflict',
    pc: summary(index(raw)[key]), phone: summary(before[key]), options: ['pc', 'phone', 'both'] }] };
  const reply = { action: 'prepare', pc: 'windows', tx: 'approved', planId: plan.id, pcRev: 2,
    phoneRev: rev, reviewed: true };
  const proposal = async (choices, notes, review = plan) => prepare(phone, source,
    { ...reply, choices, raw: await encodePhone({ ...source, notes }) }, false, () => {}, review);

  await assert.rejects(proposal({ [key]: 'pc' }, [note('n', 'other')]), /Approved Windows record changed/);
  await assert.rejects(proposal({ [key]: 'both' }, [...remote.notes, note('copy', 'other')]), /Deferred record changed/);
  assert.equal(phone.journal().stage, undefined);

  // Pre-digest v2 peers still bind the fields that were present in the review.
  const legacy = structuredClone(plan);
  delete legacy.rows[0].pc.assets[0].contentSha256;
  await assert.rejects(proposal({ [key]: 'pc' }, [{ ...remote.notes[0], body: 'unseen' }], legacy), /Approved Windows record changed/);

  const notes = [...remote.notes, note('copy', 'phone')];
  await proposal({ [key]: 'both' }, notes);
  const result = await applyCommit(phone, { ...reply, action: 'commit', raw: await encodePhone({ ...source, notes }) }, () => {});
  assert.deepEqual(await Promise.all(result.notes.map(n => n.assets[0].file.text())), ['winpc', 'phone']);
});

test('incoming snapshots reject duplicate identities and silently discarded fields', async () => {
  const task = freshTask('පාඩම');
  const raw = await encodePhone({ ...empty(), tasks: [task] });
  const wire = () => JSON.parse(raw);
  assert.throws(() => decodePhone(JSON.stringify({ ...wire(), tasks: [task, task] })), /duplicate record identity/);
  assert.throws(() => decodePhone(JSON.stringify({ ...wire(), tasks: [{ ...task, unexpected: true }] })), /Unsupported record fields/);
  assert.throws(() => decodePhone(JSON.stringify({ ...wire(), removedOccurrences: ['event', 'event'] })), /Duplicate planner exception/);
  assert.equal(decodePhone(raw).tasks[0].title, 'පාඩම');
});
