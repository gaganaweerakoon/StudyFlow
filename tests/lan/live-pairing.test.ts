import test from 'node:test';
import assert from 'node:assert/strict';
import { Coordinator, type Journal, type Boundary } from '../../src/companion/coordinator';
import { pcInitial, pcImportChoice, pcReview, type Request } from '../../src/companion/protocol';
import { categories, index } from '../../src/companion/reconciliation';
import { freshJournal, hasSyncHistory, startNewPair } from '../../src/mobile/standalone/journal';
import { FocusBridge, displayClock, focusCommand } from '../../src/companion/sharedFocus';

const raw = (tasks: object[]) =>
  JSON.stringify({
    ...Object.fromEntries(categories.map((k) => [k, []])),
    tasks,
    reviews: {},
    removedOccurrences: [],
  });
const records = Array.from({ length: 301 }, (_, i) => ({ id: String(i), title: 'Task ' + i }));
const workspace = raw(records);
function setup(known = false) {
  let saved = workspace,
    writes = 0;
  const db: Journal = {
    pc: 'windows',
    pcRev: 1,
    revision: 1,
    epoch: 0,
    serial: 0,
    changes: [],
    state: known ? { phone: 'phone', baseline: 'base', ancestor: index(saved) } : {},
  };
  const c = new Coordinator(structuredClone(db), true);
  const io: Boundary = {
    changed: () => false,
    assertActive() {},
    backup: async () => {},
    read: async () => ({ journal: structuredClone(db), raw: saved }),
    persist: async (state, content) => {
      db.serial++;
      db.state = structuredClone(state);
      if (content) {
        saved = content;
        writes++;
        db.pcRev = ++db.revision;
      }
    },
  };
  const send = (action: string, partial: object = {}) =>
    c.handle(
      {
        action,
        phone: 'phone',
        phoneRev: 1,
        baseline: known ? 'base' : null,
        capabilities: [pcInitial, pcReview],
        ...partial,
      } as Request,
      io,
    );
  return {
    send,
    c,
    db,
    get writes() {
      return writes;
    },
    get saved() {
      return saved;
    },
  };
}
test('a fresh QR pairing resets lineage, a reconnect keeps it, 301 rows need one consent', async () => {
  const j = { ...freshJournal(), peer: 'prior', resetRev: 1, hadBaseline: true as const, baseline: 'old' };
  assert.ok(hasSyncHistory(j));
  startNewPair(j);
  assert.equal(hasSyncHistory(j), false);
  const f = setup();
  const offer = await f.send('hello');
  assert.equal(offer.action, 'review');
  assert.equal(offer.plan.pcImport?.counts.tasks, 301);
  assert.equal(offer.plan.rows.length, 0);
  assert.equal(f.c.plan, undefined);
  const p = await f.send('decide', { planId: offer.plan.id, pcRev: 1, choices: { [pcImportChoice]: 'pc' } });
  assert.equal(p.action, 'prepare');
  assert.equal(p.raw, workspace);
  const commit = await f.send('ready', { tx: p.tx });
  assert.equal(commit.action, 'commit');
  assert.equal((await f.send('ack', { baseline: p.tx, tx: p.tx, phoneRev: 2 })).action, 'live');
  assert.equal(f.writes, 0);
  assert.equal(f.c.plan, undefined);
});
test('reconnect holds phone additions, edits and deletions for Windows only', async () => {
  const f = setup(true);
  await f.send('hello');
  const changed = raw([...records.slice(2), { id: '1', title: 'edited' }, { id: 'extra', title: 'new' }]);
  const review = await f.send('snapshot', { raw: changed, deleted: ['tasks/0'] });
  assert.equal(review.action, 'review');
  assert.equal(review.plan.rows.length, 3);
  const choices = Object.fromEntries(review.plan.rows.map((r) => [r.id, 'pc' as const]));
  await assert.rejects(f.send('decide', { choices, pcRev: 1, planId: review.plan.id }), /Windows/);
  assert.equal(f.writes, 0);
  f.c.approve(review.plan, choices);
  const result = await f.send('poll');
  assert.equal(result.action, 'prepare');
  assert.deepEqual(JSON.parse(result.raw).tasks.length, 301);
  assert.deepEqual(index(result.raw), index(workspace));
  assert.equal(f.saved, workspace);
});
test('a live phone deletion needs a tombstone, no manual decision', async () => {
  const f = setup(true);
  await f.send('hello');
  assert.equal((await f.send('snapshot', { raw: workspace, deleted: [] })).action, 'live');
  assert.equal((await f.send('poll', { phoneRev: 2 })).action, 'snapshot');
  const result = await f.send('snapshot', { phoneRev: 2, raw: raw(records.slice(1)), deleted: ['tasks/0'] });
  assert.equal(result.action, 'prepare');
  assert.equal(result.choices['tasks/0'], 'phone');
  assert.equal(f.c.plan, undefined);
  assert.equal(f.writes, 0);
  assert.equal((await f.send('ready', { phoneRev: 2, tx: result.tx })).action, 'commit');
  assert.equal(f.writes, 1);
  assert.equal(index(f.saved)['tasks/0'], undefined);
});
test('timer tokens survive ticks, reject stale controls and track pauses without counting break time', () => {
  const bridge = new FocusBridge();
  const clock = {
    runId: 'A',
    running: true,
    phase: 'focus' as const,
    mode: 'Custom',
    elapsedSeconds: 10,
    secondsLeft: 90,
    taskTitle: 'Study',
    subjectId: '',
    completionModalOpen: false,
    totalSeconds: 100,
  };
  let count = 0;
  const host = () => ({
    clock,
    execute: () => {
      count++;
      clock.running = !clock.running;
    },
  });
  const f = bridge.handle(host);
  clock.elapsedSeconds++;
  clock.secondsLeft--;
  const command = focusCommand.parse({ token: f.token, intent: { action: 'pause' } });
  const paused = bridge.handle(host, command);
  assert.equal(paused.accepted, true);
  assert.equal(displayClock({ ...paused, received: 10 }, 4010).elapsed, 11000);
  assert.equal(bridge.handle(host, command).accepted, false);
  clock.runId = 'B';
  assert.equal(bridge.handle(host, { token: paused.token, intent: { action: 'resume' } }).accepted, false);
  assert.equal(count, 1);
  assert.equal(displayClock({ ...f, phase: 'break', received: 0 }, 3000).elapsed, 10000);
  assert.throws(() => focusCommand.parse({ token: f.token, intent: { action: 'start', minutes: -1 } }));
});
