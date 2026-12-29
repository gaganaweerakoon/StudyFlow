import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendar } from './fixtures.mjs';
import { project } from './projection.ts';
const slot = (date, start, end) => ({ date, start, end });
const [first, next, third] = ['2027-01-04', '2027-01-11', '2027-01-18'];
function weeks() {
  const x = calendar();
  x.horizon = third;
  x.fixed = [first, next, third].flatMap((d, i) => [
    { id: 'chem' + i, kind: 'live', subject: 'Chemistry', ...slot(d, 780, 810) },
    {
      id: 'phy' + i,
      kind: 'live',
      subject: 'Physics',
      ...slot(d, 840, 870),
      replay: { id: 'r' + i, minutes: 60, available: true, release: d + 'T15:00' },
    },
  ]);
  x.windows = [
    slot(first, 540, 720),
    slot('2027-01-05', 540, 660),
    slot('2027-01-12', 540, 600),
    slot('2027-01-13', 540, 600),
  ];
  x.work = [x.work[0], { ...x.work[2], release: '2027-01-05T09:00' }];
  return x;
}
test('C08 weekly queues require two released replays, with no projected credit', () => {
  const x = weeks(),
    copy = structuredClone(x);
  const r = project(x, ['Chemistry', 'Physics']);
  assert.deepEqual(r.returns, { Chemistry: first, Physics: third });
  assert.deepEqual(
    r.plan.blocks.map((b) => b.id),
    ['K1', 'P1', 'r0', 'r1'],
  );
  assert.deepEqual(
    r.appended.map((w) => w.requires),
    [['P1'], ['P1', 'r0']],
  );
  assert.equal(r.plan.verifiedMinutesAdded, 0);
  assert.deepEqual(x, copy);
  x.fixed.reverse();
  x.work.reverse();
  assert.deepEqual(project(x, ['Chemistry', 'Physics']), r);
});
test('No projected return on an unconfirmed replay or missing release', () => {
  for (const k of ['available', 'minutes', 'release']) {
    const x = weeks();
    delete x.fixed[3].replay[k];
    const r = project(x, ['Physics']);
    assert.equal(r.returns.Physics, null);
    assert.equal(r.questions.length, 1);
  }
});
test('No duplicate replay, even if another occurrence has the same replay ID', () => {
  const x = weeks();
  x.fixed[3].replay.id = 'r0';
  const r = project(x, ['Physics']);
  assert.deepEqual(
    r.appended.map((t) => t.id),
    ['r0'],
  );
  assert.equal(r.returns.Physics, third);
});
test('A replay ID colliding with another subject is held instead of used', () => {
  const x = weeks();
  x.fixed[1].replay.id = 'K1';
  const r = project(x, ['Physics']);
  assert.equal(r.returns.Physics, null);
  assert.match(r.questions[0], /identity/);
});
test('Later misses cannot reschedule unrelated activity into an elapsed gap', () => {
  const x = weeks();
  x.work.push({
    id: 'review',
    subject: 'Chemistry',
    kind: 'review',
    minutes: 20,
    requires: [],
    available: true,
  });
  x.windows.push(slot(first, 745, 765));
  const r = project(x, ['Physics', 'Chemistry']);
  assert.equal(r.plan.blocks.find((b) => b.id === 'review').start, 745);
  assert.equal(r.returns.Chemistry, first);
});
test('A replay released after the horizon never yields a guaranteed return', () => {
  const x = weeks();
  x.fixed[1].replay.release = '2027-01-19T00:00';
  const r = project(x, ['Physics']);
  assert.equal(r.returns.Physics, null);
  assert.equal(
    r.plan.blocks.some((b) => b.id === 'r0'),
    false,
  );
});
