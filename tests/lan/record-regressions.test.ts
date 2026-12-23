import assert from 'node:assert/strict';
import test from 'node:test';
import { fromPhone, toPhone } from '../../src/companion/desktopRecords';
import { decodeRecords, encodeRecords } from '../../src/companion/records';
import { canonical, differences, index, serialize, type Index } from '../../src/companion/reconciliation';
import type { WorkspaceSnapshot } from '../../src/domain/workspaceTypes';

const versions = { pcRev: 7, phoneRev: 8 };
const noDeletions: { pc: string[]; phone: string[] } = { pc: [], phone: [] };
const compare = (pc: Index, phone: Index, ancestor: Index, deleted = noDeletions) =>
  differences(pc, phone, ancestor, deleted, versions, 'synthetic-review');

const task = {
  id: 'studies',
  title: 'භෞතික විද්‍යාව',
  date: '',
  sync: {
    status: 'review',
    subtasks: [{ id: 'work', title: 'පුහුණුව', done: false }],
  },
};
const taskKey = 'tasks/' + task.id;
const emptyDesktop = {
  tasks: [],
  subjects: [],
  sessions: [],
  notes: [],
  goals: [],
  decks: [],
  flashcards: [],
  exams: [],
  quizzes: [],
  focusHistory: [],
  folders: [],
} as unknown as WorkspaceSnapshot;

test('two missing copies without deletion evidence retain the acknowledged task for recovery', () => {
  const ancestor = { [taskKey]: task };
  const reconciliation = compare({}, {}, ancestor);
  assert.equal(reconciliation.plan.rows.length, 1);
  assert.equal(reconciliation.plan.rows[0].key, taskKey);
  assert.deepEqual(reconciliation.auto, {});
  const deferred = reconciliation.apply({});
  assert.deepEqual(deferred.ancestor, ancestor);
  assert.deepEqual(deferred.pending, [taskKey]);

  const matchingDeletions = compare({}, {}, ancestor, { pc: [taskKey], phone: [taskKey] });
  assert.equal(matchingDeletions.plan.rows.length, 0);
  assert.deepEqual(matchingDeletions.apply({}).ancestor, {});
});

test('omitted supported metadata cannot disappear during a live title edit', () => {
  const ancestor = { [taskKey]: task };
  const { sync, ...common } = task;
  const phone = { [taskKey]: { ...common, title: 'නව මාතෘකාව' } };
  const reconciliation = compare(ancestor, phone, ancestor);
  assert.equal(reconciliation.plan.rows.length, 1);

  if (Object.hasOwn(reconciliation.auto, taskKey)) {
    const result = reconciliation.apply(reconciliation.auto);
    const expected = { ...phone[taskKey], sync };
    assert.deepEqual(result.pc[taskKey], expected);
    assert.deepEqual(result.phone[taskKey], expected);
    assert.deepEqual(result.ancestor[taskKey], expected);
  } else {
    const deferred = reconciliation.apply({});
    assert.deepEqual(deferred.pc[taskKey], task);
    assert.deepEqual(deferred.phone[taskKey], phone[taskKey]);
    assert.deepEqual(deferred.ancestor[taskKey], task);
    assert.deepEqual(deferred.pending, [taskKey]);
  }
});

test('a deferred link keeps its parent and can be included with it on a later review', () => {
  const parent = { id: 'p', title: 'පෙරහුරුව' };
  const block = {
    id: 'event:p',
    title: 'පෙරහුරුව',
    date: '2026-04-12',
    time: '23:55',
    sync: { kind: 'session', linkedTaskId: 'p' },
  };
  const pc = { 'tasks/event:p': block, 'tasks/p': parent };
  const first = compare(pc, {}, {});
  assert.throws(() => first.apply({ 'tasks/event:p': 'pc' }), /linked record/);
  const partial = first.apply({ 'tasks/p': 'pc' });
  assert.deepEqual(partial.phone, { 'tasks/p': parent });
  assert.deepEqual(partial.pending, ['tasks/event:p']);
  const later = compare(partial.pc, partial.phone, partial.ancestor);
  const approved = later.apply({ 'tasks/event:p': 'pc' });
  assert.deepEqual(approved.phone, pc);
  assert.deepEqual(approved.pending, []);
});

test('review distinguishes an equal-size attachment replacement and keeps the selected bytes', () => {
  const name = 'same.txt';
  const first = { id: 'asset', name, file: 'data:text/plain;base64,YQ==', ink: [] };
  const second = { ...first, file: 'data:text/plain;base64,Yg==' };
  const note = { id: 'note', title: 'සටහන', assets: [first] };
  const original = { 'notes/note': note };
  const replaced = { 'notes/note': { ...note, assets: [second] } };
  const reconciliation = compare(original, replaced, original);
  assert.deepEqual(reconciliation.auto, {});
  const review = reconciliation.plan.rows[0];
  assert.match(review.reason ?? '', /replaced/);
  const pc = (review.pc as { assets: object[] }).assets[0];
  const phone = (review.phone as { assets: object[] }).assets[0];
  assert.notDeepEqual(pc, phone);
  assert.equal('file' in pc, false);
  assert.equal('file' in phone, false);
  const selected = reconciliation.apply({ 'notes/note': 'phone' });
  assert.deepEqual(selected.pc, replaced);
  assert.deepEqual(selected.phone, replaced);
});

test('offsets and local dates do not obscure an overlap or inflate a replayed total', () => {
  const pcLog = {
    id: 'pc-focus',
    title: 'පාඩම',
    date: '2026-01-01',
    ms: 6 * 60000,
    sync: {
      startedAtMs: Date.parse('2026-01-01T23:53:00-08:00'),
      endedAtMs: Date.parse('2026-01-01T23:59:00-08:00'),
      completedAt: '2026-01-01T23:59:00-08:00',
    },
  };
  const mobileLog = {
    id: 'mobile-focus',
    title: 'පාඩම',
    date: '2026-01-02',
    ms: 5 * 60000,
    sync: {
      startedAtMs: Date.parse('2026-01-02T13:27:00+05:30'),
      endedAtMs: Date.parse('2026-01-02T13:32:00+05:30'),
    },
  };
  const fork = compare({ 'logs/pc-focus': pcLog }, { 'logs/mobile-focus': mobileLog }, {});
  assert.deepEqual(fork.auto, {});
  assert.deepEqual(fork.plan.rows.map((row) => row.kind), ['conflict', 'conflict']);
  for (const row of fork.plan.rows) assert.match(row.reason ?? '', /overlap/i);

  const approved = fork.apply({ 'logs/pc-focus': 'pc', 'logs/mobile-focus': 'phone' });
  const reversed = Object.fromEntries(Object.entries(approved.phone).reverse());
  for (let trial = 0; trial < 3; trial++) {
    const replay = compare(approved.pc, reversed, approved.ancestor);
    assert.deepEqual(replay.plan.rows, []);
    assert.deepEqual(replay.auto, {});
    const agreed = replay.apply({});
    assert.equal(canonical(agreed.ancestor), canonical(approved.ancestor));
    assert.equal(Object.values(agreed.pc).reduce((total, row) => total + Number(row.ms), 0), 11 * 60000);
  }
});

test('approved phone task and planner edits supersede exact values carried from Windows', async () => {
  const desktop = {
    ...emptyDesktop,
    tasks: [{
      id: task.id,
      title: task.title,
      status: 'review',
      subjectId: '',
      dueDate: '',
      dueLabel: '',
      estimatedMinutes: 800,
      subtasks: task.sync.subtasks,
    }],
    sessions: [{
      id: 'evening',
      title: 'පුහුණුව',
      subjectId: '',
      date: '2026-01-01',
      startHour: 22.001,
      durationHours: 10.25,
      status: 'upcoming',
      recurring: true,
      linkedTaskId: task.id,
    }],
  } as WorkspaceSnapshot;
  const originals = toPhone(desktop);
  assert.equal(originals.tasks[0].sync?.estimatedMinutes, 800);
  assert.equal(originals.tasks[1].sync?.startHour, 22.001);
  assert.equal(originals.tasks[1].sync?.durationHours, 10.25);
  const ancestor = index(await encodeRecords(originals));
  const edited = await encodeRecords({
    ...originals,
    tasks: [
      { ...originals.tasks[0], done: true, minutes: 120 },
      { ...originals.tasks[1], time: '23:50', minutes: 15 },
    ],
  });
  const delta = compare(ancestor, index(edited), ancestor);
  assert.deepEqual(delta.auto, {
    [taskKey]: 'phone', 'tasks/event:evening': 'phone',
  });
  const approved = delta.apply(delta.auto);
  const persisted = await fromPhone(desktop, decodeRecords(serialize(edited, approved.pc)));
  assert.equal(persisted.tasks[0].estimatedMinutes, 120);
  assert.equal(persisted.tasks[0].status, 'done');
  assert.deepEqual(persisted.tasks[0].subtasks, task.sync.subtasks);
  assert.equal(persisted.tasks[0].dueDate, '');
  assert.equal(persisted.sessions[0].date, '2026-01-01');
  assert.equal(persisted.sessions[0].startHour, (23 * 60 + 50) / 60);
  assert.equal(persisted.sessions[0].durationHours, 0.25);
  assert.equal(persisted.sessions[0].linkedTaskId, task.id);
  assert.equal(persisted.sessions[0].recurring, true);
  assert.equal(canonical(index(await encodeRecords(toPhone(persisted)))), canonical(approved.pc));
});

test('editing the displayed history day does not revert to the old offset date on Windows', async () => {
  const completedAt = '2026-01-01T23:59:00-08:00';
  const entry = {
    id: 'legacy-log',
    taskTitle: 'පාඩම',
    subjectId: '',
    durationMinutes: 6,
    qualityRating: 3,
    mode: 'Pomodoro',
    completedAt,
    startedAtMs: Date.parse('2026-01-01T23:53:00-08:00'),
    endedAtMs: Date.parse(completedAt),
  } as const;
  const desktop = { ...emptyDesktop, focusHistory: [entry] };
  const records = toPhone(desktop);
  assert.equal(records.logs[0].date, '2026-01-01');
  assert.equal(records.logs[0].sync?.completedAt, completedAt);
  const unchanged = await fromPhone(emptyDesktop, records);
  assert.equal(unchanged.focusHistory[0].completedAt, completedAt);

  const before = index(await encodeRecords(records));
  const edited = await encodeRecords({
    ...records,
    logs: [{ ...records.logs[0], date: '2026-01-02' }],
  });
  const delta = compare(before, index(edited), before);
  assert.deepEqual(delta.auto, { 'logs/legacy-log': 'phone' });
  const approved = delta.apply(delta.auto);
  const persisted = await fromPhone(desktop, decodeRecords(serialize(edited, approved.pc)));
  assert.equal(persisted.focusHistory[0].completedAt, '2026-01-02');
  assert.equal(persisted.focusHistory[0].startedAtMs, entry.startedAtMs);
  assert.equal(persisted.focusHistory[0].endedAtMs, entry.endedAtMs);
  const result = toPhone(persisted);
  assert.equal(result.logs[0].date, '2026-01-02');
  assert.equal(canonical(index(await encodeRecords(result))), canonical(approved.pc));
});
