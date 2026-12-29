import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verify } from './validate.ts';
import { calendar, seeded, fixture } from './fixtures.mjs';
import { exhaustive, validate } from './oracle.mjs';
import { compare } from './schedule.ts';
const { tests } = fixture;
const fmt = (n) => [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');
const result = (p) => p.blocks.map((b) => [b.id, b.date, fmt(b.start), fmt(b.end)]).sort();

for (const [i, name] of ['C03', 'C03 alternative', 'C04', 'C05'].entries())
  test(name + ' ' + tests[i].id, () => {
    const x = calendar(tests[i]);
    const original = compare(calendar()).earliest;
    if (i === 1 || i === 2) x.previous = original.blocks;
    const p = compare(x)[i === 1 || i === 2 ? 'repair' : 'earliest'];
    assert.equal(p.status, 'resolved');
    assert.deepEqual(result(p), tests[i].expected.slice().sort());
    assert.equal(p.minutes, tests[i].plannedMinutes);
    assert.deepEqual(
      p.missing.map((m) => [m.id, m.minutes, m.reason]),
      tests[i].unscheduled,
    );
    validate(x, p.blocks);
    assert.equal(p.verifiedMinutesAdded, 0);
    if (i === 1) {
      assert.deepEqual(
        p.changes.filter((c) => c.type === 'move').map((c) => c.id),
        ['P1'],
      );
    }
    x.work.reverse();
    x.windows.reverse();
    x.fixed.reverse();
    assert.deepEqual(compare(x)[i === 1 || i === 2 ? 'repair' : 'earliest'], p);
  });
test('C06 all 100 seeds agree with independent enumeration', () => {
  const expected = Array.from({ length: 100 }, (_, i) => ({ seed: i + 1, ...exhaustive(seeded(i + 1)) }));
  for (const { seed, ...answer } of expected) {
    const x = seeded(seed);

    for (const p of Object.values(compare(x))) {
      assert.equal(p.status, 'resolved', 'seed ' + seed);
      validate(x, p.blocks);
      assert.equal(p.blocks.length, answer.best, 'seed ' + seed);
    }
  }
});
test('A completed subject and fixed class both count against the daily cap', () => {
  const x = calendar();
  x.verifiedSubjects = ['Biology'];
  const p = compare(x).earliest;
  assert.ok(!p.blocks.some((b) => b.id === 'K1'));
  assert.equal(p.missing.find((m) => m.id === 'K1').reason, 'daily-limit-or-order');
  assert.ok(p.blocks.some((b) => b.id === 'P1'));
});
test('Only cycles and their dependents are held. Expiry is explicit.', () => {
  const x = calendar();
  x.work[0].requires = ['K2'];
  const p = compare(x).earliest;
  assert.deepEqual(
    p.missing.map((m) => m.reason),
    ['cycle', 'cycle', 'prerequisite'],
  );
  assert.deepEqual(
    p.blocks.map((b) => b.id),
    ['P1'],
  );
  x.work[2].deadline = '2027-01-04T08:00';
  assert.equal(compare(x).earliest.missing.find((m) => m.id === 'P1').reason, 'expired');
});
test('No start before release, even with fractional current time and a precise deadline', () => {
  const x = calendar();
  x.work = [{ ...x.work[0], release: '2027-01-04T09:07', minutes: 173 }];
  x.now = '2027-01-04T09:06:38+05:30';
  assert.equal(compare(x).earliest.blocks[0].start, 547);
  x.now = '2027-01-04T09:07:01+05:30';
  assert.equal(compare(x).earliest.minutes, 0);
});
test('Search exhaustion does not imply infeasibility', () => {
  const x = calendar();
  for (const p of Object.values(compare(x, 1))) {
    assert.equal(p.status, 'unresolved');
    assert.ok(p.missing.every((m) => m.reason === 'unresolved'));
  }
});
test('Validator rejects wrong identity, split work, missing predecessor, conflict, overlap and changed locks', () => {
  const x = calendar();
  const rows = compare(x).earliest.blocks;
  assert.ok(verify(x, rows));
  for (const edit of [
    { subject: 'Other' },
    { kind: 'review' },
    { id: 'unknown' },
    { start: 541 },
    { end: 721 },
  ]) {
    assert.ok(!verify(x, [{ ...rows[0], ...edit }, ...rows.slice(1)]));
  }
  assert.ok(!verify(x, rows.slice(1)));
  assert.ok(!verify(x, [...rows, rows[0]]));
  assert.ok(!verify({ ...x, noPractice: true }, rows));
  assert.ok(!verify({ ...x, previous: rows, locked: ['K1'] }, []));
  assert.ok(!verify({ ...x, verifiedSubjects: ['Other'] }, rows));
  assert.ok(
    !verify({ ...x, fixed: [...x.fixed, { id: 'busy', date: rows[0].date, start: 541, end: 542 }] }, rows),
  );
});
test('Within-day cap counts an overnight class from yesterday', () => {
  const x = calendar();
  x.fixed.push({
    id: 'overnight',
    subject: 'Chemistry',
    kind: 'live',
    date: '2027-01-04',
    start: 1380,
    end: 1480,
  });
  const p = compare(x).earliest;
  assert.equal(p.blocks.filter((b) => b.date === '2027-01-05' && b.kind === 'recording').length, 1);
});
test('An earlier deadline tightens the available window. Previous times never overrule release.', () => {
  const x = calendar();
  const p = compare(x).earliest;
  assert.ok(p.risks.some((r) => r.id === 'K1' && r.slack === 0));
  x.previous = p.blocks;
  x.locked = ['K1'];
  x.work[0].release = '2027-01-04T09:01';
  assert.equal(compare(x).repair.status, 'lock-conflict');
});
test('After a late start the solver respects locks and gives stable reasons on permutation', () => {
  const x = calendar();
  x.now = '2027-01-04T10:00:00+05:30';
  const p = compare(x);
  assert.equal(p.earliest.missing.find((m) => m.id === 'K1').reason, 'no-contiguous-window');
  x.windows.reverse();
  x.fixed.reverse();
  x.work.reverse();
  assert.deepEqual(compare(x), p);
});
test('A skipped prerequisite must not consume the available slot for unrelated work', () => {
  const x = calendar();
  x.work[0].available = undefined;
  x.work[1].requires.push('missing');
  assert.deepEqual(
    compare(x).earliest.blocks.map((b) => b.id),
    ['P1'],
  );
});
test('A bound hit cannot propose removing a locked row', () => {
  const x = calendar();
  x.previous = compare(x).earliest.blocks;
  x.locked = ['K1'];
  assert.deepEqual(compare(x, 0).repair.changes, []);
});
test('A quiet-window lock keeps the accepted placement under either objective', () => {
  const x = calendar();
  x.work = [x.work[2]];
  x.previous = [
    { id: 'P1', date: '2027-01-06', start: 540, end: 660, subject: 'Physics', kind: 'recording' },
  ];
  assert.equal(compare(x).earliest.blocks[0].date, '2027-01-04');
  assert.deepEqual(compare(x).repair.blocks, x.previous);
  x.locked = ['P1'];
  assert.deepEqual(compare(x).earliest.blocks, x.previous);
});

function backlog(ordered, count) {
  const x = calendar();
  x.fixed = [];
  x.windows = Array.from({ length: 7 }, (_, i) => ({
    date: '2027-01-' + String(4 + i).padStart(2, '0'), start: 540, end: 720,
  }));
  x.horizon = x.windows.at(-1).date;
  x.work = Array.from({ length: count }, (_, i) => ({
    id: 'L' + i, subject: 'Chemistry', kind: 'recording', minutes: 60,
    requires: i && ordered ? ['L' + (i - 1)] : [],
    deadline: x.horizon + 'T12:00', available: true,
  }));
  return x;
}

for (const ordered of [true, false]) {
  test('A week of ' + (ordered ? 'sequential' : 'interchangeable') + ' recordings fits the bounded search', () => {
    const x = backlog(ordered, 8);
    x.work.reverse();
    x.windows.reverse();
    for (const plan of Object.values(compare(x))) {
      assert.equal(plan.status, 'resolved');
      assert.equal(plan.minutes, 480);
      assert.deepEqual(plan.blocks.map(b => b.id), ['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
      assert.equal(plan.blocks.at(-1).date, '2027-01-07');
      assert.equal(plan.blocks.at(-1).end, 660);
      validate(x, plan.blocks);
    }
    const small = backlog(ordered, 4);
    small.windows = small.windows.slice(0, 2);
    small.fixed = [{ id: 'meeting', subject: 'Physics', kind: 'live', date: '2027-01-04', start: 570, end: 600 }];
    const oracle = exhaustive(small);
    const plan = compare(small).earliest;
    assert.equal(plan.blocks.length, oracle.best);
    validate(small, plan.blocks);
  });
}

test('Different durations still require searching alternative recording orders', () => {
  const x = backlog(false, 2);
  x.windows = [{ date: '2027-01-04', start: 540, end: 630 }];
  x.work[0].minutes = 60;
  x.work[1].minutes = 30;
  const plan = compare(x).earliest;
  assert.deepEqual(plan.blocks.map(b => b.id), ['L1', 'L0']);
  validate(x, plan.blocks);
});
