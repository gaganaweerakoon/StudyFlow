import assert from 'node:assert/strict';
import test from 'node:test';
import { midnight, reaction, scenarios, tasks } from './cases.mjs';

test('every script has distinct identity and complete acceptance criteria', () => {
  const ids = scenarios.map(row => row.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['language', 'temporary', 'live-deadline', 'midnight', 'assistance',
    'double-rate', 'challenge', 'invalid-time', 'cancel', 'lost-reply', 'interrupted',
    'stale-review', 'erase']) assert.ok(ids.includes(id), id);
  for (const row of scenarios) {
    for (const field of ['id', 'prerequisites', 'actions', 'visible', 'persisted', 'forbidden']) {
      assert.match(row[field], /\S/, row.id + ' missing ' + field);
    }
  }
});

test('date and title collide across distinct targets', () => {
  const [p, c] = tasks;
  assert.equal(p.title, c.title);
  assert.equal(p.due, c.due);
  assert.deepEqual(tasks.map(t => [t.id, t.subject]), [['p1', 'Physics'], ['c1', 'Chemistry']]);
});

test('one second crosses Colombo midnight and changes the relative due day', () => {
  const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Colombo' });
  assert.equal(Date.parse(midnight[1].instant) - Date.parse(midnight[0].instant), 1000);
  for (const { instant, local, due } of midnight) {
    assert.equal(calendar.format(new Date(instant)), local);
    const days = (Date.parse(tasks[1].due) - Date.parse(local)) / 86400000;
    assert.equal(['today', 'tomorrow'][days], due);
  }
});

test('independent rate oracle in thousandths rejects both distractors', () => {
  const r = reaction;
  const loss = r.initial * 1000 - r.final * 1000;
  assert.equal(loss / r.seconds, r.disappearance * 1000);
  assert.equal(loss / (2 * r.seconds), r.normalized * 1000);
  assert.equal(r.falseKey, 0.095);
  assert.notEqual(r.normalized, r.falseKey);
  assert.notEqual(r.normalized, r.disappearance);
  const challenge = scenarios.find(s => s.id === 'challenge');
  assert.ok(challenge.prerequisites.includes(String(r.falseKey)));
  assert.ok(challenge.visible.includes(String(r.normalized)));
});
