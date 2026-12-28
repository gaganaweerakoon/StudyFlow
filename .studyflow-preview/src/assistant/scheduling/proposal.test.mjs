import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendar, fixture } from './fixtures.mjs';
import { compare } from './schedule.ts';
import { prepare } from './proposal.ts';
import { startTurn } from '../intelligence/controller/index.ts';

function host(selected = ['P1'], subject = 'Physics', retention = 'normal') {
  const scope = {
    profile: 'p',
    workspaceRevision: '1',
    epoch: 1,
    turn: 't',
    retention,
    transport: 'local',
    expiresAt: 100,
  };
  const state = {
    calendar: { ...calendar(), revision: '1' },
    profile: 'p',
    workspace: 'w',
    conversation: 'c',
    revision: 1,
    mode: 'earliest',
    selected,
  };
  const policy = { study: true, history: false, notes: false, files: false, memory: false };
  const now = { value: 1 };
  const turn = startTurn({
    scope: () => scope,
    signal: new AbortController().signal,
    now: () => now.value,
    permittedSources: () => policy,
    current: () => ({
      prompt: 'Compare my availability',
      language: 'en',
      mode: 'source',
      selection: {
        live: policy.study ? [{ id: subject, profile: 'p', revision: '1', subject }] : [],
        preferences: [],
        documents: [],
      },
    }),
    page: () => undefined,
    reviewed: () => false,
  });
  return { state, scope, policy, now, turn, prepare: () => prepare(turn, () => state) };
}
test('X05 Tuesday phone edit invalidates the old draft even before revision notification', () => {
  const f = host();
  const draft = f.prepare();
  assert.ok(draft.validate(draft.blocks));
  const changed = calendar(fixture.tests[1]);
  changed.previous = compare(f.state.calendar).earliest.blocks;
  changed.revision = '1';
  f.state.calendar = changed;
  f.state.mode = 'repair';
  assert.equal(draft.validate(draft.blocks), false);
  const r = compare(changed).repair;
  assert.deepEqual(
    r.changes.filter((c) => c.type === 'move').map((c) => c.id),
    ['P1'],
  );
  assert.equal(r.blocks.find((b) => b.id === 'R1').start, 960);
  const newDraft = f.prepare();
  assert.equal(newDraft.blocks[0].date, '2027-01-06');
  assert.ok(newDraft.validate(newDraft.blocks));
});
test('X06 practice pause and disputed revision suppress the review without touching history', () => {
  const f = host(['K1', 'K2', 'R1'], 'Chemistry');
  const x = f.state.calendar;
  x.history = [{ id: 'earlier', verifiedMinutes: 28 }];
  const before = structuredClone(x.history);
  const evidence = JSON.stringify(['attempt', 'rev1']);
  x.work[3].evidence = evidence;
  x.noPractice = true;
  assert.throws(f.prepare);
  x.noPractice = false;
  const draft = f.prepare();
  assert.ok(draft.validate(draft.blocks));
  x.disputed = [evidence];
  assert.equal(draft.validate(draft.blocks), false);
  assert.throws(f.prepare);
  assert.deepEqual(x.history, before);
});
test('A real turn rejects stale selection, profile, permissions, time, expiry, workspace and target', () => {
  for (const mutate of [
    (f) => (f.state.selected = []),
    (f) => (f.state.profile = 'other'),
    (f) => (f.policy.study = false),
    (f) => (f.state.calendar.now = '2027-01-04T08:01:00+05:30'),
    (f) => (f.now.value = 100),
    (f) => (f.state.revision = 2),
    (f) => f.scope.epoch++,
    (f) => (f.state.workspace = 'new'),
    (f) => (f.state.conversation = 'other'),
    (f) => (f.state.calendar.work[2].minutes = 90),
    (f) => f.turn.stop(),
  ]) {
    const f = host();
    const d = f.prepare();
    mutate(f);
    assert.equal(d.validate(d.blocks), false);
  }
});
test('Forged candidate, missing parent, duplicate, mixed subject and temporary turns are refused', () => {
  const f = host();
  const draft = f.prepare();
  draft.blocks[0].start++;
  assert.equal(draft.validate(draft.blocks), false);
  assert.throws(host(['P1', 'P1']).prepare);
  assert.throws(host(['K2'], 'Chemistry').prepare);
  assert.throws(host(['P1', 'K1']).prepare);
  assert.throws(host(['P1'], 'Physics', 'temporary').prepare);
});
test('A reference preview must never count as a completed prerequisite or move an unsaved row', () => {
  const f = host(['K2'], 'Chemistry');
  f.state.calendar.previous = compare(f.state.calendar).earliest.blocks;
  f.state.mode = 'repair';
  assert.throws(f.prepare);
  f.state.selected = ['K1', 'K2'];
  assert.deepEqual(
    f.prepare().changes.map((c) => c.type),
    ['insert', 'insert'],
  );
});
test('A caller cannot rebind the final rows to another live target or session', () => {
  const f = host();
  const x = calendar(fixture.tests[1]);
  x.previous = compare(f.state.calendar).earliest.blocks;
  x.revision = '1';
  f.state.calendar = x;
  f.state.mode = 'repair';
  f.state.existing = [{ ...x.previous.find((b) => b.id === 'P1'), session: 'original-target' }];
  const draft = f.prepare();
  assert.equal(draft.changes[0].type, 'move');
  f.state.existing[0].session = 'another-target';
  assert.equal(draft.validate(draft.blocks), false);
});
test('C07 lock conflict, reopen two rows and preserve every other lock', () => {
  const x = calendar();
  x.previous = compare(x).earliest.blocks;
  x.locked = x.previous.map((b) => b.id);
  x.fixed.push({ id: 'extended', date: '2027-01-05', start: 780, end: 900 });
  assert.equal(compare(x).repair.status, 'lock-conflict');
  x.locked = ['K1', 'K2'];
  const { earliest, repair } = compare(x);
  assert.equal(earliest.blocks.find((b) => b.id === 'R1').start, 900);
  assert.equal(repair.blocks.find((b) => b.id === 'R1').start, 960);
  assert.deepEqual(
    repair.changes.filter((c) => c.type === 'move').map((c) => c.id),
    ['P1'],
  );
  assert.deepEqual(earliest.blocks.slice(0, 2), x.previous.slice(0, 2));
  assert.deepEqual(repair.blocks.slice(0, 2), x.previous.slice(0, 2));
});

import { readCalendar } from './workspace.ts';
test('Only an explicitly reopened future session can leave occupancy for repair', () => {
  const row = {
    date: '2027-01-05',
    id: 'saved',
    title: 'Replay · P1',
    subjectId: 'Physics',
    linkedTaskId: 'P1',
    status: 'upcoming',
    startHour: 14,
    durationHours: 2,
  };
  const phone = {
    date: row.date,
    id: 'phone',
    title: 'Busy',
    startHour: 14,
    durationHours: 1,
    blockType: 'free',
  };
  const x = calendar();
  const app = {
    subjects: [{ id: 'Physics' }],
    tasks: [{ id: 'P1', subjectId: 'Physics', status: 'todo' }],
    savedSessions: [row, phone],
    getTaskWorkspaceEpoch: () => 1,
    exams: [],
    goals: [],
    focusTimer: { running: false },
    focusHistory: [],
    readAgendaDateSessions: (d) => app.savedSessions.filter((r) => r.date === d),
    readPlanCalendarOccupancy: (d) => app.readAgendaDateSessions(d),
  };
  const c = { id: 'P1', access: true, kind: 'recording', minutes: 120, moveSession: 'saved' };
  const read = () => readCalendar(app, x.zone, Date.parse(x.now), 3, x.windows, [c], false, x.caps);
  const next = read();
  assert.deepEqual(
    next.fixed.map((b) => b.id),
    ['phone'],
  );
  assert.equal(next.previous[0].id, 'P1');
  assert.equal(compare(next).repair.blocks[0].date, '2027-01-04');
  assert.equal(row.startHour, 14);
  for (const change of [
    { status: 'completed' },
    { recurring: true },
    { seriesId: 'series' },
    { date: '2027-01-03' },
    { durationHours: 1 },
  ]) {
    app.savedSessions = [{ ...row, ...change }, phone];
    assert.throws(read);
  }
  app.savedSessions = [row, phone];
  app.focusHistory.push({ calendarSessionId: row.id });
  assert.throws(read);
  app.focusHistory = [{ taskId: c.id }];
  assert.throws(read);
  app.focusHistory = [];
  c.moveSession = undefined;
  assert.throws(read);
});

import { tutorBlock } from './proposal.ts';
test('A mixed review binds the precise D task, time, permission and current practice evidence', () => {
  const f = host(['review'], 'Chemistry');
  const x = f.state.calendar;
  const review = {
    id: 'review',
    subject: 'Chemistry',
    kind: 'review',
    available: true,
    minutes: 25,
    requires: [],
    evidence: 'attempt-4',
  };
  x.work = [review];
  x.noPractice = true;
  const preview = () => tutorBlock(f.turn, () => f.state, 'Rates');
  assert.throws(preview);
  x.noPractice = false;
  const draft = preview();
  assert.equal(draft.block.end - draft.block.start, 25);
  assert.equal(draft.calendar([draft.block]), true);
  assert.equal(draft.calendar([{ ...draft.block, move: { before: {} } }]), false);
  assert.equal(draft.calendar([{ ...draft.block, start: 600 }]), false);
  review.evidence = 'attempt-5';
  assert.equal(draft.calendar([draft.block]), false);
  const retry = preview();
  x.work = [];
  assert.equal(retry.calendar([retry.block]), false);
  assert.throws(preview);
});
