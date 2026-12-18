import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decide,
  eligible,
  linkedTask,
  loggedFocus,
  requestRecovery,
  snoozeTime,
  studyBlocks,
} from '../../../src/assistant/localCompanion/rules.ts';

const day = '2032-03-12';
const at = (clock, date = day) => new Date(date + 'T' + clock + ':00').getTime();
const session = {
  id: 's',
  title: 'Sample lesson',
  subjectId: 'subject',
  linkedTaskId: 't',
  date: day,
  startHour: 9,
  durationHours: 1,
  status: 'upcoming',
};
const all = { before: true, after: true, recap: true };
const gate = { focus: false, hidden: false, notifications: true };
function tick(clock, prefs = all, rows = [session], overrides = {}, visible) {
  const now = at(clock);
  return decide(now, eligible(now, day, studyBlocks(rows), prefs, { ...gate, ...overrides }), prefs, visible);
}
const restart = (state) => JSON.parse(JSON.stringify(state));

test('each alert is opt-in and the legacy enabled flag gives no consent', () => {
  for (const prefs of [{}, { enabled: true }, { before: false }, { ...all, muted: true }]) {
    for (const clock of ['08:55', '10:02', '20:31']) assert.equal(tick(clock, prefs).prompt, undefined);
  }
  assert.equal(tick('08:50', { before: true }).prompt.kind, 'before');
  assert.equal(tick('10:00', { after: true }).prompt.kind, 'after');
  assert.equal(tick('20:30', { recap: true }).prompt.kind, 'recap');
});

test('disabled notifications, Focus and hidden window gate all three prompts', () => {
  for (const override of [{ notifications: false }, { focus: true }, { hidden: true }]) {
    for (const clock of ['08:55', '10:02', '20:31'])
      assert.deepEqual(tick(clock, all, [session], override), { prompt: undefined });
  }
});

test('no backlog after sleep, no prompts for empty, free or sleep blocks', () => {
  for (const clock of ['08:49', '09:00', '10:15', '14:00', '20:29', '21:00'])
    assert.equal(tick(clock).prompt, undefined);
  for (const rows of [
    [],
    [{ ...session, blockType: 'sleep' }],
    [{ ...session, blockType: 'free' }],
    [{ ...session, countsTowardStudy: false }],
  ]) {
    for (const clock of ['08:55', '10:02', '20:31']) assert.equal(tick(clock, all, rows).prompt, undefined);
  }
});

test('quiet hours have exact boundaries, overnight check-in uses its original id', () => {
  const late = [{ ...session, startHour: 20.5, durationHours: 1 }];
  assert.equal(tick('21:30', all, late).prompt, undefined);
  const night = [{ ...session, date: '2032-03-11', startHour: 23.5, durationHours: 5.4 }];
  assert.equal(tick('04:59', all, night).prompt, undefined);
  const check = tick('05:00', all, night);
  assert.equal(check.prompt.kind, 'after');
  assert.equal(check.prompt.block.session.id, 's');
  assert.equal(check.prompt.block.end, at('04:54'));
  assert.equal(tick('05:09', all, night).prompt, undefined);
  assert.equal(tick('21:29', all, [{ ...session, startHour: 21.5 }]).prompt.kind, 'before');
});

test('stable occurrence keys survive dismissal, restart, clock rollback and a title edit', () => {
  const { prompt, next } = tick('08:53');
  assert.equal(tick('08:54', next, [session], {}, prompt.key).prompt.key, prompt.key);
  const saved = restart(next);
  assert.equal(tick('08:54', saved).prompt, undefined);
  assert.equal(tick('08:51', saved, [{ ...session, title: 'Renamed' }]).prompt, undefined);
  assert.equal(tick('08:51', all).prompt.kind, 'before'); // other workspace
  assert.equal(tick('10:00', saved).prompt.kind, 'after');
  const recap = tick('20:35', saved);
  assert.equal(tick('20:30', restart(recap.next)).prompt, undefined);
  assert.equal(recap.next.seen.length, 2);
});

test('coalesces simultaneous events on wake and prioritizes the nearest class', () => {
  const rows = [
    session,
    { ...session, id: 'two', startHour: 9.05 },
    { ...session, id: 'earlier', startHour: 7.8 },
  ];
  const first = tick('08:55', all, rows);
  assert.equal(first.prompt.block.session.id, 's');
  assert.equal(first.next.seen.length, 3);
  assert.equal(tick('08:56', first.next, rows).prompt, undefined);
  const evening = [{ ...session, startHour: 19.5 }];
  const check = tick('20:30', all, evening);
  assert.equal(check.prompt.kind, 'after');
  assert.equal(tick('20:31', check.next, evening, {}, check.prompt.key).prompt.kind, 'after');
  assert.equal(tick('20:46', check.next, evening).prompt.kind, 'recap');
});

test('snooze survives a restart once, expires on wake and never runs past class start', () => {
  const { prompt, next } = tick('08:50');
  const saved = restart({ ...next, snooze: { key: prompt.key, until: snoozeTime(at('08:50'), prompt) } });
  assert.equal(tick('08:54', saved).prompt, undefined);
  assert.equal(tick('08:55', saved, [session], { focus: true }).prompt, undefined);
  const again = tick('08:56', saved);
  assert.equal(again.prompt.key, prompt.key);
  assert.equal(snoozeTime(at('08:56'), again.prompt), undefined);
  assert.equal(tick('08:57', restart(again.next)).prompt, undefined);
  assert.equal(tick('09:00', saved).prompt, undefined);
  const end = tick('10:00');
  assert.equal(
    tick('10:11', { ...end.next, snooze: { key: end.prompt.key, until: at('10:05') } }).prompt,
    undefined,
  );
});

test('exact task and history identities only, no inferred completion or duplicate credit', () => {
  const row = {
    id: 'log',
    calendarSessionId: 's',
    subjectId: 'subject',
    durationMinutes: 7.5,
    completedAt: day,
  };
  const logs = [
    row,
    row,
    { ...row, id: 'later', endedAtMs: at('11:00') },
    { ...row, id: 'invalid', durationMinutes: -1 },
    { ...row, id: 'different', calendarSessionId: null, taskTitle: session.title },
  ];
  const credit = (log) => [{ day: log.completedAt, seconds: log.durationMinutes * 60 }];
  assert.equal(loggedFocus(logs, at('10:01'), day, credit, session), 450000);
  assert.equal(loggedFocus(logs, at('10:01'), day, credit), 900000);
  assert.equal(loggedFocus([], at('10:01'), day, credit, session), 0);
  assert.equal(linkedTask(session, [{ id: 'x', title: session.title }]), undefined);
  assert.equal(linkedTask(session, [{ id: 't', title: 'Linked' }]).title, 'Linked');
  assert.equal(tick('10:02').prompt.block.session.status, 'upcoming');
  assert.equal(tick('10:02', all, [{ ...session, status: 'completed' }]).prompt, undefined);
});

test('cancelable recovery hands off just the id or opens Planner once', () => {
  const target = new EventTarget();
  let calls = 0;
  const missed = { ...session, status: 'missed' };
  requestRecovery(target, missed, () => calls++);
  target.addEventListener('studyflow:pip-recover', (e) => {
    assert.deepEqual(e.detail, { sessionId: 's' });
    e.preventDefault();
  });
  requestRecovery(target, missed, () => calls++);
  assert.equal(calls, 1);
});

test('an explicitly requested chat reminder uses the same local gates and expires', () => {
  const request = { id: 'follow', dueAt: at('08:00'), topic: 'Review', status: 'scheduled' };
  const reminders = (clock, overrides = {}) =>
    eligible(at(clock), day, [], {}, { ...gate, ...overrides }, [request]);
  assert.equal(reminders('08:01')[0].followUp.topic, 'Review');
  assert.equal(reminders('08:01', { focus: true }).length, 0);
  assert.equal(reminders('08:15').length, 0);
});

test('a crowded import cannot cycle through more rows than the normal ledger limit', () => {
  const rows = Array.from({ length: 520 }, (_, index) => ({ ...session, id: String(index) }));
  const batch = tick('08:52', all, rows);
  assert.equal(tick('08:53', batch.next, rows).prompt, undefined);
});
