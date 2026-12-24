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
