import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { awards, equipment } from '../../src/achievements/catalogue';
import { evaluateFocus, type Block } from '../../src/achievements/deepFocus';
import { observe, metrics, type Evidence } from '../../src/achievements/evidence';
import { emptyLedger, readGrant, correctCorruption } from '../../src/achievements/ledger';
import { inventory, settle } from '../../src/achievements/useCabinet';
import art from '../../src/achievements/artwork.json' with { type: 'json' };
import manifest from '../../docs/achievements/source-manifest.json' with { type: 'json' };

const start = Date.parse('2026-01-05T09:00Z'),
  day = 86400000;
const scope = { owner: 'local', workspace: 'test' };
const empty: Evidence = {
  tasks: [],
  goals: [],
  sessions: [],
  history: [],
  timer: { phase: 'focus', mode: 'Countdown', totalSeconds: 1800, elapsedSeconds: 0 },
};
const focus = (days: number, minutes = 45) => ({
  id: 'run-' + days,
  startedAtMs: start + day * days,
  endedAtMs: start + day * days + 60000 * minutes,
  subjectId: 'math',
  source: 'pc' as const,
  qualityRating: 4,
  taskTitle: 'Study',
  mode: 'Countdown' as const,
  completedAt: '',
  durationMinutes: minutes,
});
function score(input: Evidence, now: number, previous?: ReturnType<typeof observe>) {
  const journal = observe(previous, input, 'UTC', now);
  const runs: Block[] = [];
  const p = evaluateFocus(input.history, 'UTC', now, {}, (r) => runs.push(r));
  return { journal, values: metrics(journal, input.history, runs, p.blocks, 'UTC', now) };
}
test('36 approved asset IDs, unique original filenames, dimensions and hashes fit the runtime budget', () => {
  assert.equal(awards.filter((a) => !a.trophy).length, 29);
  assert.equal(awards.filter((a) => a.trophy).length, 2);
  assert.deepEqual(
    [...awards.map((a) => a.reward), ...Object.keys(equipment), 'illustration.craft_tray'].sort(),
    Object.keys(art).sort(),
  );
  const files = Object.values(art).flat();
  assert.equal(files.length, 102);
  assert.deepEqual(files.map((r) => r.file).sort(), readdirSync('public/achievements').sort());
  let bytes = 0;
  for (const [key, variants] of Object.entries(art)) {
    const stem = key.replaceAll('.', '_').replace('illustration_', 'illus_').replace('cosmetic_pip_', 'pip_acc_');
    for (const v of variants) {
      assert.equal(v.file, stem + '_' + v.width + (v.width === 1024 ? 'x512' : '') + '.webp');
      const row = manifest.webp.find((r) => r.path === 'webp/' + v.file)!;
      const b = readFileSync('public/achievements/' + v.file);
      assert.equal(createHash('sha256').update(b).digest('hex'), row.sha256);
      assert.equal(row.width, v.width);
      bytes += b.length;
    }
  }
  assert.equal(bytes, 605320);
  assert.ok(bytes < 3 * 1024 * 1024);
});
test('historical focus, closed weeks, months, lifetime grants, restart, isolation and corrections', () => {
  const history = Array.from({ length: 56 }, (_, i) => [focus(i * 7), focus(i * 7 + 1)]).flat();
  const now = start + day * 400;
  const { values } = score({ ...empty, history }, now);
  const ledger = settle(emptyLedger(scope), values, now, true);
  assert.equal(values.sustainable_rhythm.count, 56);
  assert.equal(values.long_horizon.count, 56);
  assert.ok(readGrant(ledger, scope)?.historical);
  const saved = JSON.parse(JSON.stringify(ledger));
  assert.equal(settle(saved, values, now, false), saved);
  assert.equal(settle(saved, {}, now, false), saved);
  assert.equal(inventory(saved, { ...scope, workspace: 'B' }).earned.size, 0);
  assert.equal(inventory(saved, scope).earned.size, 10);
  assert.ok(inventory(saved, scope).gifts.has('cosmetic.pip_lantern_scarf'));
  const revoked = correctCorruption(
    saved,
    scope,
    awards.find((a) => a.reward === 'medal.deep_focus_craft.t2')!,
  );
  assert.ok(!inventory(settle(revoked, values, now, false), scope).gifts.has('cosmetic.pip_brass_timer_pin'));
});
test('all tiers, 2 trophies and 10 gifts persist independently of showcase and delivery state', () => {
  const values = Object.fromEntries(awards.map((a) => [a.family, { count: a.target, months: a.months }]));
  const ledger = settle(emptyLedger(scope), values, start, true);
  const item = inventory(
    JSON.parse(
      JSON.stringify({
        ...ledger,
        seen: ['x'],
        display: { pins: ['bad', awards[0].reward], equipped: ['x', 'Finisher'], muted: true },
      }),
    ),
    scope,
  );
  assert.equal(item.earned.size, 31);
  assert.equal(item.gifts.size, 10);
  assert.deepEqual(item.display, { pins: [awards[0].reward], equipped: ['Finisher'], muted: true });
});
test('late cancellations stay in the denominator and scheduled time alone never earns alignment', () => {
  const days = [1, 2, 8, 9];
  const sessions = days.map((d) => ({
    id: 's' + d,
    subjectId: 'math',
    title: '',
    dayIndex: 0,
    date: new Date(start + d * day).toISOString().slice(0, 10),
    startHour: 9,
    durationHours: 1,
    status: 'upcoming' as const,
  }));
  const base = observe(undefined, { ...empty, sessions }, 'UTC', start);
  assert.equal(score({ ...empty, sessions }, start + 15 * day, base).values.planning_accuracy.count, 0);
  const input = { ...empty, sessions, history: days.map((d) => focus(d, 55)) };
  assert.equal(score(input, start + 15 * day, base).values.planning_accuracy.count, 1);
  assert.equal(
    score({ ...input, sessions: sessions.slice(1) }, start + 15 * day, base).values.planning_accuracy.count,
    0,
  );
});
test('task transitions settle for 24 hours, reopen safely and preserve the overdue denominator', () => {
  const tasks = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    subjectId: 'math',
    dueDate: '2025-12-01',
    status: 'todo' as const,
    title: '',
    dueLabel: '',
    priority: 'medium' as const,
    estimatedMinutes: 0,
    description: '',
    subtasks: [],
  }));
  const done = tasks.map((t) => ({ ...t, status: 'done' as const }));
  const history = [focus(0, 60)];
  assert.equal(score({ ...empty, tasks: done }, start).values.meaningful_delivery.count, 0);
  const base = observe(undefined, { ...empty, tasks }, 'UTC', start);
  const half = observe(base, { ...empty, tasks: [...done.slice(0, 2), ...tasks.slice(2)] }, 'UTC', start + day);
  const end = observe(half, { ...empty, tasks: done.slice(0, 4) }, 'UTC', start + 2 * day);
  const result = score({ ...empty, history, tasks: done.slice(0, 4) }, start + 3 * day, end);
  assert.equal(result.values.meaningful_delivery.count, 4);
  assert.equal(result.values.backlog_recovery.count, 1);
  assert.equal(score({ ...empty, history, tasks }, start + 3 * day, end).values.backlog_recovery.count, 0);
});
test('discoveries need observed coverage and cannot infer pauses across an import', () => {
  const history = [0, 7, 14, 36, 37, 42].map((d) => focus(d, 60));
  const now = start + 44 * day;
  const fresh = score({ ...empty, history }, now);
  assert.equal(fresh.values.subject_comeback.count, 0);
  const prior = observe(undefined, empty, 'UTC', start);
  const { values } = score({ ...empty, history }, now, prior);
  assert.equal(values.subject_comeback.count, 1);
  assert.equal(values.quiet_recovery.count, 1);
});
test('milestone goals require distinct prelinked settled tasks and actual focus', () => {
  const tasks = Array.from({ length: 2 }, (_, i) => ({
    id: String(i),
    subjectId: 'math',
    dueDate: '2026-01-15',
    status: 'todo' as const,
    title: '',
    dueLabel: '',
    priority: 'medium' as const,
    estimatedMinutes: 0,
    description: '',
    subtasks: [],
  }));
  const goal = {
    id: 'g',
    title: 'Study',
    category: 'subject' as const,
    current: 0,
    target: 2,
    deadline: '',
    unit: 'tasks',
    milestones: tasks.map((t) => ({ id: t.id, label: 'Read', date: '', taskId: t.id, done: false })),
  };
  const base = observe(undefined, { ...empty, goals: [goal], tasks }, 'UTC', start);
  const done = observe(
    base,
    {
      ...empty,
      tasks: tasks.map((t) => ({ ...t, status: 'done' })),
      goals: [{ ...goal, current: 2, milestones: goal.milestones.map((m) => ({ ...m, done: true })) }],
    },
    'UTC',
    start + day,
  );
  const history = [focus(0, 60)];
  assert.equal(metrics(done, [], [], [], 'UTC', start + 3 * day).milestone_finisher.count, 0);
  const blocks = evaluateFocus(history, 'UTC', start + day).blocks;
  assert.equal(metrics(done, history, blocks, blocks, 'UTC', start + 3 * day).milestone_finisher.count, 1);
});
test('calibration includes abandoned starts, freezes observed targets and requires sufficient weeks', () => {
  const history = Array.from({ length: 12 }, (_, i) => [focus(i * 7, 30), focus(i * 7 + 1, 30)]).flat();
  const journal = observe(undefined, empty, 'UTC', start);
  journal.attempts = history.map((r) => ({ start: r.startedAtMs, target: 1800, eligible: true }));
  for (let i = 0; i < 8; i++)
    journal.attempts.push({ start: start + (i * 7 + 2) * day, target: 1800, eligible: true });
  const now = start + 85 * day;
  const runs = evaluateFocus(history, 'UTC', now).blocks;
  assert.equal(metrics(journal, history, runs, runs, 'UTC', now).personal_calibration.count, 1);
  assert.equal(metrics(journal, history, runs, runs, 'UTC', now - 7 * day).personal_calibration.count, 0);
});
