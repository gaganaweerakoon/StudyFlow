import { activity, backupFailure } from './src/reminders/activity';
import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, focusAlerts, quietAt, minute } from './src/reminders/schedule';
import type { FocusTimerState, UserPreferences } from './src/domain/workspaceTypes';
import type { StudySession, FocusHistoryItem, TaskItem, ExamItem } from './src/types/studyflow';

const noon = Date.parse('2026-06-22T12:00Z');
const day = '2026-06-22';
const session = {
  id: 'one',
  title: 'Physics',
  date: day,
  blockType: 'study',
  startHour: 12,
  durationHours: 1,
  status: 'upcoming',
} as StudySession;
const stopped = { running: false, phase: 'focus', elapsedSeconds: 0 } as FocusTimerState;
const prefs = { startupBriefing: false } as UserPreferences;
const focus = {
  ...stopped,
  running: true,
  phaseStartedAtMs: noon,
  startedAtMs: noon,
  mode: 'Stopwatch',
} as FocusTimerState;
function due(
  now: number,
  rows = [session],
  preferences: Partial<UserPreferences> = {},
  focusTimer = stopped,
  zone = 'UTC',
) {
  return schedule(
    {
      preferences: { ...prefs, ...preferences },
      focusTimer,
      sessions: rows,
      focusHistory: [],
      tasks: [
        { dueDate: day, status: 'todo' },
        { dueDate: day, status: 'done' },
      ] as TaskItem[],
      exams: [{ id: 'exam', title: 'Exam', date: '2026-06-29' }] as ExamItem[],
      readAgendaDateSessions: (date) => rows.filter((row) => row.date === date),
    },
    now,
    zone,
  ).filter((n) => n.due <= now);
}
test('lead time, reload identity, edits and late wake', () => {
  assert.equal(due(noon - 11 * minute).length, 0);
  const [a] = due(noon - 10 * minute);
  assert.deepEqual(a.event, { id: 'one', date: day });
  assert.equal(a.route, 'planner');
  assert.equal(a.id, due(noon - minute)[0].id);
  assert.equal(due(noon - minute, [{ ...session, startHour: 15 }]).length, 0);
  assert.equal(due(noon - 15 * minute, [session], { sessionLeadMinutes: 20 }).length, 1);
  assert.equal(due(noon - minute, [session], { sessionLeadMinutes: 0 }).length, 0);
  assert.equal(due(noon + 6 * minute).length, 0);
});
test('one alert at start, switch destination, already active and disabled cases', () => {
  assert.equal(due(noon).length, 1);
  assert.equal(due(noon)[0].route, 'planner');
  assert.equal(due(noon, [session], {}, focus)[0].route, 'focus');
  assert.equal(due(noon, [session], {}, { ...focus, calendarSessionId: 'one' }).length, 0);
  assert.equal(due(noon, [session], { sessionStartAlerts: false }).length, 0);
  assert.equal(
    due(noon, [
      { ...session, status: 'completed' },
      { ...session, status: 'missed' },
      { ...session, blockType: 'free' },
    ]).length,
    0,
  );
});
test('overnight sleep and study use independent lead times and calendar zone', () => {
  const sleep = { ...session, blockType: 'sleep', startHour: 0.25 } as StudySession;
  const start = Date.parse('2026-06-21T18:45:00Z');
  assert.equal(due(start - 30 * minute, [sleep], {}, stopped, 'Asia/Colombo')[0].title, 'Wind down');
  assert.equal(due(start, [sleep], {}, stopped, 'Asia/Colombo')[0].title, 'Time to sleep');
  assert.equal(due(start, [sleep], { bedtimeAlerts: false }, stopped, 'Asia/Colombo').length, 0);
  assert.equal(
    due(start - 20 * minute, [sleep], { sleepLeadMinutes: 10 }, stopped, 'Asia/Colombo').length,
    0,
  );
});
test('nonexistent DST wall times do not fire', () => {
  assert.equal(
    due(
      Date.parse('2026-03-08T07:30Z'),
      [{ ...session, date: '2026-03-08', startHour: 2.5 }],
      {},
      stopped,
      'America/New_York',
    ).length,
    0,
  );
});
test('daily brief excludes finished tasks and groups the daily summary', () => {
  const items = due(noon - 45 * minute, [session], { startupBriefing: true, examReminders: true });
  assert.equal(items.length, 2);
  assert.match(items.find((n) => n.route === 'dashboard')!.detail, /Physics.*1 task due/);
  assert.ok(items.some((n) => n.route === 'exams'));
  assert.equal(due(noon + 86400000 * 6, [], { examTomorrow: true })[0].route, 'exams');
});
test('weekly review is on Sunday evening only', () => {
  assert.equal(due(noon + 6 * 86400000, [], { weeklyDigest: true }).length, 0);
  assert.equal(due(noon + 6 * 86400000 + 6 * 3600000, [], { weeklyDigest: true })[0].route, 'analytics');
});
test('four hours must be uninterrupted', () => {
  const study = (s: number) => ({
    ...focus,
    elapsedSeconds: s,
    activeSpans: [{ start: noon, end: noon + s * 1000 }],
  });
  const now = noon + 14400000;
  assert.equal(focusAlerts(study(14399), undefined, [], prefs, now - 1000).length, 0);
  assert.equal(focusAlerts(study(14400), undefined, [], prefs, now)[0].title, 'Time for a break');
  assert.equal(
    focusAlerts(
      {
        ...study(14400),
        activeSpans: [
          { start: noon, end: noon + 1000 },
          { start: noon + 5000, end: now },
        ],
      },
      undefined,
      [],
      prefs,
      now,
    ).length,
    0,
  );
  assert.equal(focusAlerts({ ...study(14400), running: false }, undefined, [], prefs, now).length, 0);
  assert.equal(focusAlerts(study(14400), undefined, [], { ...prefs, stretchAlerts: false }, now).length, 0);
});
test('contiguous completed study counts, a gap does not', () => {
  const row = { durationMinutes: 120, startedAtMs: noon - 7200000, endedAtMs: noon } as FocusHistoryItem;
  const timer = { ...focus, elapsedSeconds: 7200 };
  assert.equal(focusAlerts(timer, undefined, [row], prefs, noon + 7200000).length, 1);
  assert.equal(
    focusAlerts(timer, undefined, [{ ...row, endedAtMs: noon - 60000 }], prefs, noon + 7200000).length,
    0,
  );
});
test('break expiry, manual skip and overtime', () => {
  const rest = { ...focus, phase: 'break', phaseBaseSecondsLeft: 300, secondsLeft: 1 } as FocusTimerState;
  assert.equal(focusAlerts(stopped, rest, [], prefs, noon + 300000)[0].route, 'focus');
  assert.equal(focusAlerts(stopped, rest, [], prefs, noon + 299000).length, 0);
  assert.equal(
    focusAlerts(
      { ...focus, mode: 'Countdown', totalSeconds: 5, secondsLeft: 0, elapsedSeconds: 6 },
      undefined,
      [],
      prefs,
      noon + 6000,
    )[0].title,
    'Focus target reached',
  );
});
test('quiet intervals cover midnight and exclude the end minute', () => {
  const q = { enabled: true, start: '22:00', end: '07:00' };
  assert.equal(quietAt('22:00', q), true);
  assert.equal(quietAt('02:05', q), true);
  assert.equal(quietAt('07:00', q), false);
  assert.equal(quietAt('08:05', { ...q, start: '08:00', end: '08:30' }), true);
});

type ActivityFixture = Parameters<typeof activity>[0];
function fixture(rows: StudySession[] = []): ActivityFixture {
  return {
    preferences: { ...prefs },
    demo: false,
    focusTimer: stopped,
    focusHistory: [],
    tasks: [],
    decks: [],
    flashcards: [],
    goals: [],
    quizzes: [],
    readAgendaDateSessions: (date: string) => rows.filter((row) => row.date === date),
  } as ActivityFixture;
}
test('daily tasks and per-deck counts group only due work, with an independent priority warning', () => {
  const app = fixture();
  app.tasks = [
    { status: 'in_progress', dueDate: day },
    { status: 'todo', dueDate: '2026-06-21' },
    { status: 'done', dueDate: day },
    { status: 'todo', priority: 'high', title: 'Report', dueDate: '2026-06-23' },
    { status: 'todo', dueDate: '' },
  ] as TaskItem[];
  app.decks = [
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
  ] as ActivityFixture['decks'];
  app.flashcards = [
    { deckId: 'a', dueToday: true },
    { deckId: 'a', nextReviewDate: day },
    { deckId: 'b', nextReviewDate: '2026-06-21' },
    { deckId: 'b', nextReviewDate: '2026-06-23', dueToday: true },
  ] as ActivityFixture['flashcards'];
  const list = activity(app, noon, 'UTC');
  assert.deepEqual(
    list.map((n) => [n.route, n.detail]),
    [
      ['tasks', '1 due today · 1 overdue'],
      ['flashcards', 'A (2) · B (1)'],
    ],
  );
  assert.ok(list.every((n) => n.inboxOnly));
  assert.deepEqual(
    list.map((n) => n.id),
    activity(app, noon + minute, 'UTC').map((n) => n.id),
  );
  Object.assign(app.preferences, { priorityAlerts: true, taskAlerts: false, cardAlerts: false });
  assert.deepEqual(
    activity(app, noon, 'UTC').map((n) => n.detail),
    ['Report'],
  );
});
test('missed study targets the ended occurrence and skips active, logged, excluded and completed study', () => {
  const app = fixture([
    session,
    { ...session, id: 'sleep', blockType: 'sleep' },
    { ...session, id: 'free', blockType: 'free' },
    { ...session, id: 'nonstudy', countsTowardStudy: false },
    { ...session, id: 'done', status: 'completed' },
  ]);
  const end = noon + 60 * minute;
  assert.equal(activity(app, end - 1, 'UTC').length, 0);
  const notices = activity(app, end, 'UTC');
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].event, { id: session.id, date: day });
  app.focusTimer = { ...focus, calendarSessionId: session.id };
  assert.equal(activity(app, end, 'UTC').length, 0);
  app.focusTimer = stopped;
  app.focusHistory = [{ calendarSessionId: session.id, durationMinutes: 1 } as FocusHistoryItem];
  assert.equal(activity(app, end, 'UTC').length, 0);
  app.focusHistory = [];
  assert.equal(activity(app, end + 12 * 60 * minute, 'UTC').length, 0);
});
test('goal reminders use linked tasks, milestones, deadlines and elapsed progress', () => {
  const app = fixture();
  app.tasks = [{ id: 'done', status: 'done', dueDate: day }] as TaskItem[];
  const goal = { deadline: '2026-06-30', current: 1, target: 10, milestones: [] };
  app.goals = [
    { ...goal, title: 'Done', completedAt: day, deadline: day },
    { ...goal, title: 'Linked', milestones: [{ taskId: 'done', date: day, done: false }] },
    { ...goal, title: 'Milestone', milestones: [{ date: day, done: false }] },
    { ...goal, title: 'Behind', createdAt: '2026-06-01' },
    { ...goal, title: 'On track', createdAt: '2026-06-01', current: 9 },
    { ...goal, title: 'Late', deadline: '2026-06-20' },
  ] as ActivityFixture['goals'];
  assert.deepEqual(
    activity(app, noon, 'UTC').map((n) => n.detail),
    ['Milestone · Behind · Late'],
  );
  app.preferences.goalAlerts = false;
  assert.equal(activity(app, noon, 'UTC').length, 0);
});
test('revision uses the latest actual markings and the planner day', () => {
  const app = fixture();
  const attempt = {
    id: 'a',
    at: new Date(noon).toISOString(),
    review: {
      questions: [
        { id: 'q', topic: 'Waves' },
        { id: 'q2', topic: 'Optics' },
      ],
      marks: { q: { correct: false }, q2: { correct: true } },
    },
  };
  app.quizzes = [{ id: 'p', title: 'Physics', attempts: [attempt] }] as ActivityFixture['quizzes'];
  const [n] = activity(app, noon, 'UTC');
  assert.equal(n.title, 'Review Waves');
  assert.equal(n.route, 'practice');
  assert.equal(
    activity(app, noon + 7 * 60 * minute, 'Asia/Colombo').filter((x) => x.route === 'practice').length,
    0,
  );
  attempt.review.marks.q.correct = true;
  assert.equal(activity(app, noon, 'UTC').length, 0);
});
test('evening summary respects bedtime, midnight and the default 8 PM slot', () => {
  const sleep = { ...session, blockType: 'sleep', startHour: 22 } as StudySession;
  const app = fixture([{ ...session, status: 'completed' }, sleep]);
  const at = (h: number) => noon + (h - 12) * 60 * minute;
  assert.equal(activity(app, at(21.49), 'UTC').length, 0);
  assert.match(activity(app, at(21.5), 'UTC')[0].detail, /1 of 1 sessions/);
  assert.equal(activity(app, at(22), 'UTC').length, 0);
  assert.equal(activity(fixture(), at(20), 'UTC')[0].route, 'dashboard');
  const overnight = fixture([{ ...sleep, date: '2026-06-23', startHour: 0.25 }]);
  assert.equal(activity(overnight, at(20), 'UTC').length, 0);
  assert.equal(activity(overnight, at(23.75), 'UTC')[0].route, 'dashboard');
});
test('only committed, nonhistorical awards, per-version updates and per-day backup failures', () => {
  const app = fixture();
  app.cabinet = {
    pending: [{ reward: 'a', name: 'Craft', tierName: 'Bronze' }, { reward: 'b' }, { reward: 'c' }],
    earned: new Map([
      ['a', { historical: false }],
      ['b', { historical: true }],
    ]),
  } as unknown as ActivityFixture['cabinet'];
  const rows = activity(app, noon, 'UTC', '2.3.0');
  assert.deepEqual(
    rows.map((n) => n.id),
    ['pc:update:2.3.0', 'pc:award:a'],
  );
  assert.equal(rows[1].detail, 'Craft · Bronze');
  assert.ok(rows.every((n) => n.inboxOnly));
  Object.assign(app.preferences, { awardAlerts: false, updateAlerts: false });
  assert.equal(activity(app, noon, 'UTC', '2.3.0').length, 0);
  assert.equal(backupFailure(day).route, 'settings');
  assert.equal(backupFailure(day).id, backupFailure(day).id);
  assert.notEqual(backupFailure(day).id, backupFailure('2026-06-23').id);
});

test('Windows test uses native delivery only on request and respects desktop and sound settings', async t => {
  const {testWindowsAlert} = await import('./src/reminders/delivery');
  const calls: [string, Record<string, unknown>][] = [];
  let enabled = false;
  let fail = '';
  const globals = globalThis as any;
  const old = {window:globals.window, isTauri:globals.isTauri};
  t.after(() => Object.assign(globals, old));
  globals.isTauri = true;
  globals.window = {__TAURI_INTERNALS__: {invoke: async (cmd:string, args:Record<string, unknown>) => {
    calls.push([cmd,args]);
    if (cmd === 'reminder_enabled') return enabled;
    if (fail) throw Error(fail);
  }}};
  assert.equal(await testWindowsAlert(false,true),'off');
  assert.equal(calls.length,0);
  assert.equal(await testWindowsAlert(true,true),'blocked');
  assert.deepEqual(calls.map(c=>c[0]),['reminder_enabled']);
  enabled = true;
  assert.equal(await testWindowsAlert(true,false),'sent');
  assert.equal(calls.at(-1)?.[0],'show_study_reminder');
  assert.equal(calls.at(-1)?.[1].id,'pc:test');
  assert.equal(calls.at(-1)?.[1].silent,true);
  fail = 'Windows rejected the toast';
  assert.equal(await testWindowsAlert(true,true),'failed');
  assert.equal(calls.at(-1)?.[1].silent,false);
  fail = 'System details 0x800401F0';
  assert.deepEqual(await testWindowsAlert(true,true),{code:'0x800401F0'});
  globals.isTauri = false;
  assert.equal(await testWindowsAlert(true,true),'off');
  assert.equal(calls.length,7);
  globals.isTauri = true;
  fail = '';
  const { sendAlert } = await import('./src/reminders/delivery');
  await sendAlert({ id:'pc:before:1', title:'🧠'.repeat(90), detail:'Physics\n   16:00' }, true, () => {});
  const payload = calls.at(-1)?.[1];
  assert.equal(payload?.detail, 'Physics 16:00');
  assert.equal(payload?.title, '🧠'.repeat(63) + '…');
});

test('a quiet-hours boundary or revoked preference cancels a pending Windows test', async t => {
  const {testWindowsAlert} = await import('./src/reminders/delivery');
  const globals = globalThis as any;
  const old = {window: globals.window, isTauri: globals.isTauri};
  t.after(() => Object.assign(globals, old));
  const calls: string[] = [];
  let quiet = true;
  globals.isTauri = true;
  globals.window = {__TAURI_INTERNALS__: {invoke: async (cmd: string) => {
    calls.push(cmd);
    quiet = true;
    return true;
  }}};
  assert.equal(await testWindowsAlert(true, true, undefined, () => quiet), 'quiet');
  assert.equal(calls.length, 0);
  quiet = false;
  assert.equal(await testWindowsAlert(true, true, undefined, () => quiet), 'quiet');
  const controller = new AbortController();
  const pending = testWindowsAlert(true, true, controller.signal);
  controller.abort();
  assert.equal(await pending, 'off');
  assert.deepEqual(calls, ['reminder_enabled', 'reminder_enabled']);
});
