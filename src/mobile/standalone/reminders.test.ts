import test from 'node:test';
import assert from 'node:assert/strict';
import { empty, freshTask, schema, type Timer } from './model';
import { notificationsAllowed, phoneAlerts } from './reminders';

test('reminders use committed focus and break deadlines, not private names or exact alarms', () => {
  const timer: Timer = {
    id: 'run', title: 'Private study title', task: '', subject: '', start: 1,
    mode: 'focus', since: 10_000, target: 300_000, spent: 20_000,
  };
  const source = { ...empty(), timer };
  assert.deepEqual(phoneAlerts(source, 20_000), [
    { id: 'standalone-focus-run', time: 290_000, title: 'Focus target reached', exact: false },
  ]);
  assert.deepEqual(phoneAlerts({ ...source, timer: { ...timer, mode: 'paused' } }, 20_000), []);
  assert.deepEqual(phoneAlerts(source, 290_000), []);
  assert.deepEqual(phoneAlerts({ ...source, timer: { ...timer, mode: 'break' }, breakMinutes: 1 }, 20_000), [
    { id: 'standalone-break-run', time: 70_000, title: 'Your break has ended', exact: false },
  ]);
});

test('only the nearest open timed sessions generate reminders', () => {
  const first = { ...freshTask('First private item', '2026-12-23'), time: '09:00' };
  const later = { ...freshTask('Later private item', '2026-12-24'), time: '09:00' };
  const done = { ...later, id: 'done', done: true };
  const floating = { ...first, id: 'floating', time: '' };
  const future = Array.from({ length: 34 }, (_, i) => ({ ...later, id: 'later-' + i }));
  const alerts = phoneAlerts({ ...empty(), tasks: [...future, first, later, done, floating] },
    new Date('2026-12-23T08:00:00').getTime());
  assert.equal(alerts.length, 32);
  assert.equal(alerts[0].id, 'standalone-task-' + first.id);
  assert.ok(alerts.every((alert) => alert.title === 'A study session is scheduled' && !alert.exact));
});

test('older phone workspaces and missing platform permission default to reminders off', () => {
  const { notifications: _, ...previous } = empty();
  assert.equal(schema.parse(previous).notifications, false);
  assert.equal(notificationsAllowed(), false);
  const bridge = { replace: () => 0, enableNotifications: () => {} };
  assert.equal(notificationsAllowed({ ...bridge, status: () => 'denied' }), false);
  assert.equal(notificationsAllowed({ ...bridge, status: () => '{"notifications":true}' }), true);
});
