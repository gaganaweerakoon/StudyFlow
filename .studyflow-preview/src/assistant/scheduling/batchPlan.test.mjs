import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { calendar, fixture } from './fixtures.mjs';
import { compare } from './schedule.ts';
import { startTurn } from '../intelligence/controller/index.ts';
import { planBatch } from './batchPlan.ts';

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents:
      "export * from '../intelligence/actions/batch';export {snapshotWriter} from '../../desktop/storage'",
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { previewBatch, commitBatch, snapshotWriter } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

function scenario(subject = 'Physics', selected = ['P1']) {
  const x = calendar();
  x.revision = '5';
  const now = Date.parse(x.now);
  const state = {
    calendar: x,
    revision: 5,
    profile: 'desktop.synthetic',
    workspace: 'desktop.synthetic',
    conversation: 'one',
    selected,
    mode: 'earliest',
  };
  const scope = {
    profile: state.profile,
    workspaceRevision: x.revision,
    epoch: 3,
    turn: 'one',
    retention: 'normal',
    transport: 'local',
    expiresAt: now + 90000,
  };
  const tasks = x.work.map((w) => ({ id: w.id, title: w.id, subjectId: w.subject, status: 'todo' }));
  const before = {
    tasks,
    subjects: [...new Set(tasks.map((t) => t.subjectId))].map((id) => ({ id, name: id })),
    sessions: [],
    exams: [],
    focusHistory: [{ id: 'earlier', durationMinutes: 20 }],
    preferences: {},
  };
  const disk = { revision: 5, data: structuredClone(before) };
  const open = () =>
    snapshotWriter('synthetic', disk.revision, {
      load: async () => structuredClone(disk),
      save: async (_, rev, data) => {
        assert.equal(rev, disk.revision);
        disk.data = structuredClone(data);
        return ++disk.revision;
      },
    });
  const review = () => {
    const turn = startTurn({
      scope: () => scope,
      signal: new AbortController().signal,
      now: () => now,
      permittedSources: () => ({ study: true }),
      current: () => ({
        prompt: 'Review',
        mode: 'source',
        language: 'en',
        selection: {
          documents: [],
          preferences: [],
          live: [subject, ...selected, ...(state.existing?.map((b) => b.session) ?? [])].map((id) => ({
            id,
            profile: scope.profile,
            subject,
            revision: '5',
          })),
        },
      }),
      page: assert.fail,
      reviewed: assert.fail,
    });
    const { batch, host } = planBatch(
      turn,
      () => ({ ...state, tasks: disk.data.tasks, sessions: disk.data.sessions }),
      () => now,
    );
    const proposal = previewBatch(disk.data, batch, host);
    const token = turn.approve(proposal, proposal.expiresAt);
    return { batch, host, proposal, save: () => commitBatch(open(), batch, host, token, () => true) };
  };
  return { state, disk, before, review };
}
test('X05 live B writer rejects a phone edit, then verifies only the rescheduled P1 and one receipt', async () => {
  const { state, disk, before, review } = scenario();
  const stale = review();
  const x = calendar(fixture.tests[1]);
  x.revision = '5';
  x.previous = compare(state.calendar).earliest.blocks;
  state.calendar = x;
  state.mode = 'repair';
  disk.data.sessions.push({ id: 'phone', date: '2027-01-05', startHour: 14, durationHours: 1 });
  await assert.rejects(stale.save);
  assert.equal(disk.revision, 5);
  const fresh = review();
  assert.equal((await fresh.save()).kind, 'committed');
  assert.equal((await fresh.save()).kind, 'duplicate');
  assert.equal(disk.revision, 6);
  assert.equal(disk.data.sessions.length, 2);
  const phone = disk.data.sessions.find((s) => s.id === 'phone');
  const p1 = disk.data.sessions.find((s) => s.id !== 'phone');
  assert.equal(phone.id, 'phone');
  assert.equal(p1.date, '2027-01-06');
  assert.equal(p1.startHour, 9);
  assert.equal(p1.durationHours, 2);
  assert.equal(p1.status, 'upcoming');
  assert.deepEqual(disk.data.focusHistory, before.focusHistory);
  assert.deepEqual(disk.data.tasks, before.tasks);
});
test('Changing a target, title, scope or time without a revision still voids the reviewed selection', async () => {
  for (const mutate of [
    (f) => (f.disk.data.tasks[2].title = 'Changed'),
    (f) => (f.disk.data.tasks[2].status = 'done'),
    (f) => (f.state.selected = []),
    (f) => (f.state.conversation = 'new'),
    (f) => (f.state.calendar.caps.subjects = 1),
    (f) => (f.state.calendar.protectedHours = [{ subject: 'Physics', start: 840, end: 900 }]),
  ]) {
    const f = scenario();
    const stale = f.review();
    mutate(f);
    await assert.rejects(stale.save);
    assert.equal(f.disk.revision, 5);
  }
});
test('Selected prerequisites are explicit, and no caller may substitute another block', () => {
  const { review } = scenario('Chemistry', ['K1', 'K2', 'R1']);
  const { batch, host } = review();
  assert.deepEqual(
    batch.rows.map((r) => r.requires),
    [[], [batch.rows[0].id], [batch.rows[1].id]],
  );
  const blocks = batch.rows.map((r) => structuredClone(r.change));
  assert.ok(host.calendar(blocks));
  blocks[0].title = 'Substituted';
  assert.equal(host.calendar(blocks), false);
  assert.throws(() => scenario('Chemistry', ['K2']).review());
});
