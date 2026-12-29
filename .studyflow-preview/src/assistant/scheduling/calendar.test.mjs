import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, span, boundary } from './calendar.ts';
import { readCalendar } from './workspace.ts';

const mon = '2027-01-04',
  tue = '2027-01-05';
const caps = { subjects: 2, classDay: 1, otherDay: 2 };
const now = '2027-01-04T02:30:00Z';
function sample() {
  return {
    zone: 'Asia/Colombo',
    revision: 'r1',
    now,
    horizon: tue,
    caps,
    windows: [
      { date: mon, start: 0, end: 1440 },
      { date: tue, start: 0, end: 540 },
    ],
    fixed: [],
    work: [],
    history: [{ id: 'done', verifiedMinutes: 19 }],
  };
}
const sleep = (id, date, start, end) => ({ id, date, start, end, kind: 'sleep' });
const task = (id) => ({ id, subject: 'chem', kind: 'recording', minutes: 90, available: true, requires: [] });
test('C01 · split, continuous and duplicated overnight protection have identical impact', () => {
  const whole = sleep('full', mon, 1380, 1740);
  const split = [sleep('pm', mon, 1380, 1440), sleep('am', tue, 0, 300)];
  for (const fixed of [[whole], split, [whole, ...split]]) {
    const input = { ...sample(), fixed, work: [task('done'), task('open')] };
    const before = structuredClone(input);
    const s = snapshot(input);
    assert.deepEqual(s.windows, [
      { date: mon, start: 480, end: 1380 },
      { date: tue, start: 300, end: 540 },
    ]);
    assert.deepEqual(s.busy, [span(whole)]);
    assert.deepEqual(
      s.work.map((t) => t.id),
      ['open'],
    );
    assert.equal(s.now - s.offset, Date.parse(now) / 60000);
    s.work[0].requires.push('new');
    assert.deepEqual(input, before);
  }
});
test('C02 · only affected rows are held and the missing facts are named', () => {
  const x = sample();
  x.work = [
    { ...task('replay'), minutes: undefined },
    { ...task('live'), available: undefined },
    { ...task('estimate'), estimate: true },
    { ...task('independent'), subject: 'physics' },
  ];
  const s = snapshot(x);
  assert.deepEqual(s.questions, [
    { id: 'estimate', reason: 'estimated-duration' },
    { id: 'live', reason: 'availability' },
    { id: 'replay', reason: 'duration' },
  ]);
  assert.deepEqual(
    s.eligible.map((w) => w.id),
    ['independent'],
  );
  assert.equal(s.windows.length, 2);
  assert.ok(!('returns' in s));
});
test('Day deadlines include the last minute. Precise cutoffs remain exclusive boundaries.', () => {
  assert.equal(boundary(mon, true), boundary(tue + 'T00:00', true));
  assert.equal(boundary(mon, true) - boundary(mon + 'T12:00', true), 720);
  assert.throws(() => boundary(mon + 'T24:00', true));
  assert.throws(() => boundary('2027-02-30', false));
  assert.throws(() => snapshot({ ...sample(), zone: 'invalid' }));
  assert.throws(() => snapshot({ ...sample(), now: '2027-01-04T08:00' }));
});
function app() {
  const rows = [
    {
      date: mon,
      id: 'class',
      subjectId: 'math',
      title: 'Live class',
      status: 'upcoming',
      startHour: 14,
      durationHours: 2,
    },
  ];
  return {
    getTaskWorkspaceEpoch: () => 7,
    readAgendaDateSessions: (d) => rows.filter((r) => r.date === d),
    readPlanCalendarOccupancy: (d) =>
      rows
        .filter((r) => r.date === d)
        .map(({ date, startHour, durationHours }) => ({ date, startHour, durationHours })),
    savedSessions: [],
    focusTimer: { running: true, phase: 'focus', subjectId: 'chem', mode: 'Countdown', secondsLeft: 1500 },
    tasks: [
      {
        id: 'r',
        subjectId: 'chem',
        dueDate: tue,
        status: 'todo',
        estimatedMinutes: 60,
        prerequisiteIds: ['p'],
      },
      { id: 'p', subjectId: 'chem', status: 'done' },
    ],
    subjects: [{ id: 'chem' }],
    goals: [],
    exams: [],
  };
}
function read(a) {
  return readCalendar(
    a,
    'Asia/Colombo',
    Date.parse(now),
    2,
    sample().windows,
    [{ id: 'r', kind: 'recording', access: true, cutoff: mon + 'T12:00', minutes: 180 }],
    false,
    caps,
  );
}
test('Calendar readers preserve fixed classes, active timers, linked constraints and task identity', () => {
  const a = app(),
    before = JSON.stringify(a);
  const x = read(a),
    s = snapshot(x);
  assert.equal(s.fixed.find((f) => f.kind === 'live').subject, 'math');
  assert.equal(s.windows[0].start, 505);
  assert.equal(s.windows[0].end, 840);
  assert.ok(s.history.has('p'));
  assert.deepEqual(s.work[0].requires, ['p']);
  assert.equal(s.work[0].deadline, mon + 'T12:00');
  assert.equal(JSON.stringify(a), before);
  a.readPlanCalendarOccupancy = () => [];
  assert.throws(() => read(a), /conflicting/);
});
test('Do not assume timer ends or reuse a workspace after a profile switch', () => {
  const a = app();
  a.focusTimer.mode = 'Stopwatch';
  assert.throws(() => read(a), /active timer/);
  a.focusTimer.running = false;
  let i = 0;
  a.getTaskWorkspaceEpoch = () => i++;
  assert.throws(() => read(a), /Workspace changed/);
});
test('Estimated work and unconfirmed replay access do not become confirmed facts', () => {
  const a = app();
  const input = readCalendar(
    a,
    'Asia/Colombo',
    Date.parse(now),
    2,
    sample().windows,
    [{ id: 'r', kind: 'recording', access: true }],
    false,
    caps,
  );
  assert.equal(input.work[0].estimate, true);
  assert.equal(input.work[0].minutes, 60);
  assert.equal(snapshot(input).questions[0].reason, 'estimated-duration');
  a.tasks[0].estimatedMinutes = 0;
  const facts = readCalendar(
    a,
    'Asia/Colombo',
    Date.parse(now),
    2,
    sample().windows,
    [{ id: 'r', kind: 'recording', access: false }],
    false,
    caps,
  );
  assert.equal(facts.work[0].minutes, undefined);
  assert.equal(facts.work[0].available, undefined);
  assert.equal(snapshot(facts).questions[0].reason, 'availability');
});
test('Verified focus protects the daily subject count without completing the task', () => {
  const a = app();
  a.focusHistory = [
    {
      id: 'run',
      taskId: 'r',
      subjectId: 'biology',
      durationMinutes: 15,
      completedAt: '2027-01-04T01:00:00Z',
    },
  ];
  const before = structuredClone(a.focusHistory);
  const s = snapshot(read(a));
  assert.deepEqual(s.verifiedSubjects, ['biology']);
  assert.ok(!s.history.has('r'));
  assert.deepEqual(a.focusHistory, before);
});
test('Conflicting IDs, stale links and invalid times cannot silently free time', () => {
  const a = app();
  a.tasks.push({ ...a.tasks[1], status: 'todo' });
  assert.throws(() => read(a), /task/);
  a.tasks.pop();
  a.tasks[0].lessonSessionId = 'gone';
  assert.throws(() => read(a), /link/);
  assert.throws(() => snapshot({ ...sample(), fixed: [sleep('x', mon, 1439, 1439)] }));
  assert.throws(() => snapshot({ ...sample(), locked: ['lost'] }));
});
test('Locked times preserve the accepted row, independent of mutable input references', () => {
  const x = sample();
  const b = { ...task('r'), date: mon, start: 540, end: 630 };
  x.previous = [b];
  x.locked = ['r'];
  x.work = [task('r')];
  const s = snapshot(x);
  b.start = 630;
  assert.equal(s.locks[0].start, 540);
  assert.equal(s.revision, 'r1');
});
test('A date cutoff cannot hide an earlier precise limit or malformed deadline', () => {
  const a = app();
  a.goals = [{ deadline: mon, milestones: [{ taskId: 'r', date: mon, done: false }] }];
  assert.equal(read(a).work[0].deadline, mon + 'T12:00');
  a.tasks[0].dueDate = '2027-02-30';
  assert.throws(() => read(a), /date/);
});

test('A wrong-subject link never satisfies an earlier task. Completed milestones remain immutable.', () => {
  const a = app();
  a.savedSessions.push({ id: 'wrong', subjectId: 'biology', linkedTaskId: 'r', status: 'completed' });
  assert.throws(() => read(a), /link/);
  a.savedSessions = [];
  a.goals.push({ milestones: [{ done: true, taskId: 'r' }] });
  assert.throws(() => read(a), /milestone/);
});
test('A later release or exam boundary never creates unconfirmed availability', () => {
  const a = app();
  a.exams.push({ id: 'exam', subjectId: 'chem', date: tue, time: '08:30' });
  a.tasks[0].recording = { totalSeconds: 10801, bufferMinutes: 0, speed: 1, watchedSeconds: 500 };
  assert.throws(() => read(a), /full recording/);
  a.tasks[0].recording.totalSeconds = 10800;
  const x = read(a);
  assert.equal(snapshot(x).windows.at(-1).end, 510);
  assert.equal(x.work[0].minutes, 180);
});
test('Reject ambiguous civil times around a clock change instead of inventing an instant', () => {
  const x = { ...sample(), zone: 'America/New_York', now: '2027-03-14T05:00:00Z', horizon: '2027-03-14' };
  assert.throws(() => snapshot(x), /zone transition/);
});
