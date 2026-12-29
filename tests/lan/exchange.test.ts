import test from 'node:test';
import assert from 'node:assert/strict';
import { Coordinator, publishRows, type Boundary, type Journal } from '../../src/companion/coordinator';
import { categories, differences, index } from '../../src/companion/reconciliation';
import { firstSyncAdditions } from '../../src/companion/FirstSyncSummary';
import { request, type Request, type Choices } from '../../src/companion/protocol';
const raw = (...tasks: object[]) =>
  JSON.stringify({
    ...Object.fromEntries(categories.map((k) => [k, []])),
    tasks,
    reviews: {},
    removedOccurrences: [],
  });
const x = { id: 'x', title: 'First' };
const y = { id: 'y', title: 'Second' };

function fixture(start = raw(x), other = raw(y)) {
  let db: Journal = { pc: 'pc', revision: 1, pcRev: 1, epoch: 0, state: {}, serial: 0, changes: [] };
  let coordinator = new Coordinator(structuredClone(db));
  let saved = start,
    phone = other,
    rev = 1,
    baseline: string | null = null,
    changed = false;
  const stats = { copies: 0, content: 0, reads: 0, failBackup: false, failSave: false };
  const io: Boundary = {
    changed: () => changed,
    assertActive() {},
    async read() {
      stats.reads++;
      changed = false;
      return { raw: saved, journal: structuredClone(db) };
    },
    async persist(state, content) {
      if (stats.failSave) throw Error('disk full');
      if (content) {
        saved = content;
        db.pcRev = ++db.revision;
        stats.content++;
      }
      db.state = structuredClone(state);
      db.serial++;
    },
    async backup() {
      if (stats.failBackup) throw Error('backup failed');
      stats.copies++;
    },
  };
  const send = (action: Request['action'], fields: object = {}) =>
    coordinator.handle(
      {
        v: 2,
        action,
        requestId: 'req',
        phone: 'phone',
        pc: 'pc',
        seq: 1,
        session: 'session',
        phoneRev: rev,
        baseline,
        ...fields,
      } as Request,
      io,
    );
  const snapshot = () => send('snapshot', { raw: phone, deleted: [] });
  const connect = async (capabilities: string[] = []) => {
    coordinator = new Coordinator(structuredClone(db));
    const reply = await send('hello', { capabilities });
    return reply.action === 'snapshot' ? snapshot() : reply;
  };
  const decide = (choices: Choices) =>
    send('decide', { planId: coordinator.plan?.id, pcRev: db.pcRev, choices });
  return {
    stats,
    send,
    connect,
    decide,
    snapshot,
    approve: (choices: Choices) => coordinator.approve(coordinator.plan!, choices),
    get db() {
      return db;
    },
    get saved() {
      return saved;
    },
    get phone() {
      return phone;
    },
    edit(raw: string) {
      saved = raw;
      db.pcRev = ++db.revision;
      changed = true;
    },
    editPhone(raw: string) {
      phone = raw;
      rev++;
    },
    async finish(tx: string) {
      const reply = await send('ready', { tx });
      assert.equal(reply.action, 'commit');
      phone = reply.raw;
      rev++;
      baseline = tx;
      return send('ack', { tx });
    },
  };
}

test('first contact, dismissal, simultaneous decisions, partial ack and restart', async () => {
  const f = fixture();
  const plan = await f.connect();
  assert.equal(plan.action, 'review');
  assert.equal(f.db.state.review?.rows.length, 2);
  for (let i = 0; i < 30; i++) assert.equal((await f.send('poll')).action, 'pending');
  assert.equal(f.stats.reads, 1);
  assert.equal(f.stats.content, 0);
  f.approve({ 'tasks/y': 'phone' });
  const p = await f.decide({ 'tasks/x': 'pc' });
  assert.equal(p.action, 'prepare');
  assert.deepEqual(p.choices, { 'tasks/y': 'phone' });
  assert.equal(f.stats.copies, 1);
  assert.equal(f.stats.content, 0);
  assert.equal((await f.finish(p.tx)).action, 'pending');
  assert.equal(f.stats.content, 1);
  assert.deepEqual(f.db.state.pending, ['tasks/x']);
  assert.equal(f.db.state.ancestor?.['tasks/x'], undefined);
  assert.equal(index(f.phone)['tasks/x'], undefined);
  const next = await f.connect();
  assert.equal(next.action, 'review');
  assert.equal(next.plan.rows.length, 1);
  assert.notEqual(plan.plan.id, next.plan.id);
  assert.throws(() => request({ action: 'commit', raw: raw() }));
});
test('clean reconnect, two-way live edits, idle cost, live delete and offline edit', async () => {
  const f = fixture(raw(x), raw(x));
  const clean = await f.connect();
  assert.equal(clean.action, 'prepare');
  assert.equal(clean.reviewed, false);
  assert.equal((await f.finish(clean.tx)).action, 'live');
  assert.equal((await f.connect()).action, 'live');
  const reads = f.stats.reads;
  for (let i = 0; i < 50; i++) assert.equal((await f.send('poll')).action, 'live');
  assert.equal(f.stats.reads, reads);
  for (const [i, edit] of [f.edit, f.editPhone].entries()) {
    edit(raw({ ...x, title: 'changed ' + i }));
    assert.equal((await f.send('poll')).action, 'snapshot');
    const p = await f.snapshot();
    assert.equal(p.action, 'prepare');
    assert.equal(p.reviewed, false);
    assert.equal((await f.finish(p.tx)).action, 'live');
    assert.deepEqual(index(f.saved), index(f.phone));
  }
  f.edit(raw());
  f.db.changes = [{ key: 'tasks/x', revision: 4, deleted: true }];
  assert.equal((await f.send('poll')).action, 'snapshot');
  const deletion = await f.snapshot();
  assert.equal(deletion.action, 'review');
  assert.equal(deletion.plan.rows[0].kind, 'delete');
  assert.ok(index(f.phone)['tasks/x']);
  f.edit(raw({ ...x, title: 'offline' }));
  assert.equal((await f.connect()).action, 'review');
});
test('stale phone or PC, cancel, rejected dependencies and failed backups never write content', async () => {
  const f = fixture();
  await f.connect();
  await assert.rejects(f.send('decide', { planId: 'old', pcRev: 1, choices: { 'tasks/y': 'phone' } }));
  f.approve({ 'tasks/y': 'phone' });
  f.edit(raw({ ...x, title: 'newer' }));
  assert.equal((await f.send('poll')).action, 'snapshot');
  await f.snapshot();
  assert.equal((await f.send('poll', { phoneRev: 3 })).action, 'snapshot');
  await f.snapshot();
  f.stats.failBackup = true;
  await assert.rejects(f.decide({ 'tasks/y': 'phone' }), /backup failed/);
  f.stats.failBackup = false;
  await f.connect();
  const p = await f.decide({ 'tasks/y': 'phone' });
  assert.equal(p.action, 'prepare');
  assert.equal((await f.send('cancel', { tx: p.tx })).action, 'snapshot');
  await assert.rejects(f.send('ready', { tx: p.tx }));
  assert.equal(f.stats.content, 0);
});
test('in-flight publication retains later local edits and deletions', () => {
  const original = [x, y];
  const later = { ...x, title: 'later' };
  const incoming = { id: 'z', title: 'new' };
  const publish = publishRows(original, [{ ...x, title: 'sync' }, y, incoming]);
  assert.deepEqual(publish([later]), [later, incoming]);
});

test('real desktop packet path rejects legacy and commits one exact reviewed version', async () => {
  const { serveWorkspace, reviews } = await import('../../src/companion/desktopExchange');
  const { pack, unpack, encodeRecords, pick } = await import('../../src/companion/records');
  const { empty, freshTask } = await import('../../src/mobile/standalone/model');
  const desktop = {
    tasks: [],
    subjects: [],
    sessions: [],
    notes: [],
    goals: [],
    decks: [],
    flashcards: [],
    exams: [],
    quizzes: [],
    focusHistory: [],
    folders: [],
  } as unknown as import('../../src/domain/workspaceTypes').WorkspaceSnapshot;
  let snapshot = desktop;
  let journal: Journal = { pc: 'pc', revision: 1, pcRev: 1, epoch: 0, state: {}, serial: 0, changes: [] };
  let packet = '',
    response = '',
    seq = 0,
    session: string | null = null,
    commits = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (
          _: string,
          { action, events }: { action: string; events: { packet: string; state: Journal['state'] } },
        ) => {
          if (action === 'receive') return { peer: 'test', generation: 'g', packet };
          if (action === 'respond') {
            response = events.packet;
            return;
          }
          if (action === 'lan_state') return structuredClone(journal);
          if (action === 'lan_update') {
            journal.state = structuredClone(events.state);
            journal.serial++;
            return;
          }
          assert.equal(action, 'safety_copy');
        },
      },
    },
  });
  try {
    const exchange = async (body: object) => {
      packet = pack(JSON.stringify(body));
      await serveWorkspace(() => ({
        snapshot,
        revision: journal.revision,
        save: async () => {},
        commit: async (next, update, valid) => {
          valid();
          ++commits;
          snapshot = next;
          journal = {
            ...journal,
            revision: 2,
            pcRev: 2,
            serial: journal.serial + 1,
            state: (update as Journal).state,
          };
        },
      }));
      return JSON.parse(unpack(response));
    };
    // This older protocol fixture exercises explicit review after an existing
    // pair has already established a common ancestor.
    journal.state = { baseline: 'established', ancestor: index(raw()) };
    const send = async (action: string, extra: object = {}) =>
      exchange({
        action,
        v: 2,
        phone: 'phone',
        pc: 'pc',
        phoneRev: 1,
        seq,
        requestId: 'r' + seq++,
        session,
        baseline: 'established',
        ...extra,
      });
    assert.equal((await exchange({ action: 'commit', raw: '{}' })).action, 'error');
    const hello = await send('hello', { capabilities: ['review', 'receipts', 'tombstones'] });
    assert.equal(hello.action, 'snapshot');
    session = hello.session;
    const phone = empty();
    phone.tasks.push({ ...freshTask('new'), id: 't' });
    const reply = await send('snapshot', { raw: await encodeRecords(pick(phone)), deleted: [] });
    assert.equal(reply.action, 'review');
    assert.equal(snapshot.tasks.length, 0);
    reviews.approve(reviews.read().plan!, { 'tasks/t': 'phone' });
    const prepared = await send('poll');
    assert.equal(prepared.action, 'prepare');
    assert.equal(commits, 0);
    const tx = prepared.tx;
    const committed = await send('ready', { tx });
    assert.equal(committed.action, 'commit', committed.error);
    assert.equal(commits, 1);
    assert.equal(snapshot.tasks[0].title, 'new');
    assert.equal(journal.state.baseline, 'established');
    assert.equal((await send('ack', { tx, baseline: tx, phoneRev: 2 })).action, 'live');
    assert.equal(journal.state.baseline, tx);
    assert.equal(commits, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('failure before save, lost commit and delayed ack never advance an unconfirmed ancestor',async()=>{
  const f=fixture();
  await f.connect();
  const prepare=await f.decide({'tasks/y':'phone','tasks/x':'pc'});
  assert.equal(prepare.action,'prepare');
  const {tx}=prepare;
  f.stats.failSave=true;
  await assert.rejects(f.send('ready',{tx}),/disk full/);
  assert.equal(f.db.state.committed,undefined);
  assert.equal(f.db.state.baseline,undefined);
  assert.deepEqual(index(f.saved),index(raw(x)));
  f.stats.failSave=false;
  const review=await f.connect();
  assert.equal(review.action,'review');
  await assert.rejects(f.send('ready',{tx}));
  const retry=await f.decide({'tasks/y':'phone','tasks/x':'pc'});
  assert.equal(retry.action,'prepare');
  const committed=await f.send('ready',{tx:retry.tx});
  assert.equal(committed.action,'commit');
  assert.equal(f.db.state.baseline,undefined);
  assert.equal(f.stats.content,1);
  assert.deepEqual(await f.connect(),committed);
  await assert.rejects(f.send('ack',{tx,baseline:tx}));
  assert.equal(f.db.state.baseline,undefined);
  f.edit(raw({...x,title:'newer'},y));
  // Phone has saved its receipt, but its ack never arrived before restart.
  assert.equal((await f.send('hello',{receipt:retry.tx,baseline:retry.tx,phoneRev:2})).action,'snapshot');
  assert.equal(f.db.state.baseline,retry.tx);
  assert.equal(f.db.state.ancestor?.['tasks/x'].title,'First');
  assert.equal(index(f.saved)['tasks/x'].title,'newer');
  assert.equal(f.stats.content,1);
});

test('newer phone edits and PC edits while prepared invalidate stale results',async()=>{
  const f=fixture();
  await f.connect();
  const p=await f.decide({'tasks/y':'phone'});
  assert.equal(p.action,'prepare');
  f.edit(raw({...x,title:'newer'}));
  await assert.rejects(f.send('ready',{tx:p.tx}),/changed/);
  assert.equal(f.stats.content,0);
  await f.connect();
  const next=await f.decide({'tasks/y':'phone'});
  assert.equal(next.action,'prepare');
  await f.send('ready',{tx:next.tx});
  f.editPhone(raw({...y,title:'edited while offline'}));
  const recovery=await f.connect();
  assert.equal(recovery.action,'review');
  assert.equal(f.db.state.baseline,undefined);
  assert.equal(index(f.phone)['tasks/y'].title,'edited while offline');
  assert.equal(index(f.saved)['tasks/y'].title,'Second');
});


test('a verified reconnect syncs independent edits, preserves both conflicting copies and reviews later', async () => {
  const capability = ['safe-reconnect-v1'];
  const z = { id: 'z', title: 'Third' };
  const f = fixture(raw(x, y, z), raw(x, y, z));
  const seed = await f.connect(capability);
  assert.equal(seed.action, 'prepare');
  await f.finish(seed.tx);
  f.edit(raw({...x, title:'Desktop edit'}, {...y, title:'Desktop conflict'}, z));
  f.editPhone(raw(x, {...y, title:'Phone conflict'}, {...z, title:'Phone edit'}));
  const transfer = await f.connect(capability);
  assert.equal(transfer.action, 'prepare');
  assert.equal(transfer.reviewed, false);
  assert.equal(transfer.reconnectSafe, true);
  assert.deepEqual(transfer.choices, {'tasks/x':'pc','tasks/z':'phone'});
  assert.equal((await f.finish(transfer.tx)).action, 'pending');
  assert.equal(index(f.saved)['tasks/y'].title, 'Desktop conflict');
  assert.equal(index(f.phone)['tasks/y'].title, 'Phone conflict');
  assert.equal(f.db.state.ancestor?.['tasks/y'].title, y.title);
  assert.equal(index(f.phone)['tasks/x'].title,'Desktop edit');
  assert.equal(index(f.saved)['tasks/z'].title,'Phone edit');
  const review = await f.connect(capability);
  assert.equal(review.action,'review');
  assert.deepEqual(review.plan.rows.map(row=>[row.id,row.kind]),[['tasks/y','conflict']]);
  const chosen = await f.decide({'tasks/y':'phone'});
  assert.equal(chosen.action,'prepare');
  assert.equal(chosen.reviewed,true);
  assert.equal((await f.finish(chosen.tx)).action,'live');
  assert.equal(index(f.saved)['tasks/y'].title,'Phone conflict');
  assert.equal(f.stats.copies,1);
});

test('pairing with different data and edit versus delete still require review', async () => {
  const capability = ['safe-reconnect-v1'];
  const first = fixture(raw(x),raw(y));
  assert.equal((await first.connect(capability)).action,'review');
  assert.equal(first.stats.content,0);
  const f = fixture(raw(x),raw(x));
  const seed = await f.connect(capability);
  assert.equal(seed.action,'prepare');
  await f.finish(seed.tx);
  f.edit(raw());
  f.db.changes=[{key:'tasks/x',deleted:true,revision:10}];
  f.editPhone(raw({...x,title:'Phone edit while Windows deleted'}));
  const review = await f.connect(capability);
  assert.equal(review.action,'review');
  assert.equal(review.plan.rows[0].kind,'conflict');
  assert.equal(index(f.phone)['tasks/x'].title,'Phone edit while Windows deleted');
  assert.equal(f.stats.content,0);
});


const linkTask = { id: 'linked-task', title: 'Practice rotation' };
const linkGoal = { id: 'linked-goal', title: 'Physics revision', sync: { milestones: [{ id: 'm', taskId: linkTask.id }] } };
const snapshot = (tasks: object[] = [], goals: object[] = []) =>
  JSON.stringify({ ...JSON.parse(raw(...tasks)), goals });
const goalKey = 'goals/linked-goal', taskKey = 'tasks/linked-task';

test('first bulk import preserves linked records from either side and both sides together', async () => {
  for (const [pc, phone, goalSide, taskSide] of [
    [snapshot([linkTask], [linkGoal]), raw(), 'pc', 'pc'],
    [raw(), snapshot([linkTask], [linkGoal]), 'phone', 'phone'],
    [snapshot([], [linkGoal]), raw(linkTask), 'pc', 'phone'],
    [raw(linkTask), snapshot([], [linkGoal]), 'phone', 'pc'],
    [snapshot([{ ...linkTask, goal: linkGoal.id }], [linkGoal]), raw(), 'pc', 'pc'],
  ]) {
    const f = fixture(pc, phone);
    const reply = await f.connect();
    assert.equal(reply.action, 'review');
    const choices = firstSyncAdditions(reply.plan).choices;
    assert.deepEqual({ ...choices }, { [goalKey]: goalSide, [taskKey]: taskSide });
    const prepared = await f.decide(choices);
    assert.equal(prepared.action, 'prepare');
    assert.equal(prepared.reviewed, true);
    assert.equal((await f.finish(prepared.tx)).action, 'live');
    for (const copy of [f.saved, f.phone]) {
      assert.deepEqual(index(copy)[goalKey], linkGoal);
      assert.equal(index(copy)[taskKey].title, linkTask.title);
    }
  }
});

test('first bulk import defers missing or held goal links but imports unrelated data', async () => {
  const similar = { id: 'another-task', title: linkTask.title };
  for (const [pc, phone, side, bothPresent] of [
    [snapshot([x], [linkGoal]), raw(), 'pc', false],
    [raw(), snapshot([y], [linkGoal]), 'phone', false],
    [snapshot([x, linkTask], [linkGoal]), raw(similar), 'pc', true],
    [raw(similar), snapshot([y, linkTask], [linkGoal]), 'phone', true],
  ] as const) {
    const f = fixture(pc, phone);
    const reply = await f.connect();
    assert.equal(reply.action, 'review');
    assert.match(reply.plan.rows.find(r => r.id === goalKey)?.reason ?? '', /linked records/);
    assert.deepEqual({ ...firstSyncAdditions(reply.plan).choices }, { ['tasks/' + (side === 'pc' ? x.id : y.id)]: side });
    await assert.rejects(f.decide({ [goalKey]: side }), /Include linked record tasks\/linked-task/);
    assert.equal(f.stats.content, 0);
    const plan = await f.connect();
    assert.equal(plan.action, 'review');
    const prepared = await f.decide(firstSyncAdditions(plan.plan).choices);
    assert.equal(prepared.action, 'prepare');
    await f.finish(prepared.tx);
    assert.equal(index(side === 'pc' ? f.phone : f.saved)[goalKey], undefined);
    assert.deepEqual(index(side === 'pc' ? f.saved : f.phone)[goalKey], linkGoal);
    if (bothPresent) {
      const remaining = await f.connect();
      assert.equal(remaining.action, 'review');
      const grouped = await f.decide({ [goalKey]: side, [taskKey]: side });
      assert.equal(grouped.action, 'prepare');
      await f.finish(grouped.tx);
      assert.deepEqual(index(side === 'pc' ? f.phone : f.saved)[goalKey], linkGoal);
    }
  }
});

test('reconnect automatic sync batches linked records and defers conflicting links on either endpoint', async () => {
  for (const side of ['pc', 'phone'] as const) {
    for (const held of [false, true]) {
      const f = fixture(raw(), raw());
      const capability = ['safe-reconnect-v1'];
      const seed = await f.connect(capability);
      assert.equal(seed.action, 'prepare');
      await f.finish(seed.tx);
      const withGoal = snapshot([x, linkTask], [linkGoal]);
      const recipient = held ? raw({ id: 'another-task', title: linkTask.title }) : raw();
      f.edit(side === 'pc' ? withGoal : recipient);
      f.editPhone(side === 'phone' ? withGoal : recipient);
      const transfer = await f.connect(capability);
      assert.equal(transfer.action, 'prepare');
      assert.equal(transfer.reviewed, false);
      assert.equal(transfer.reconnectSafe, true);
      assert.deepEqual(transfer.choices, held ? { 'tasks/x': side } :
        { [goalKey]: side, [taskKey]: side, 'tasks/x': side });
      await f.finish(transfer.tx);
      const recordRecipient = index(side === 'pc' ? f.phone : f.saved);
      assert.equal(recordRecipient['tasks/x'].title, x.title);
      if (held) {
        assert.equal(recordRecipient[goalKey], undefined);
        const review = await f.connect(capability);
        assert.equal(review.action, 'review');
        assert.equal(review.plan.rows.some(r => r.id === goalKey), true);
        assert.equal(f.db.state.ancestor?.[goalKey], undefined);
      } else assert.deepEqual(recordRecipient[goalKey], linkGoal);
    }
  }
});

test('bulk link pruning is transitive and cannot delete a linked target', () => {
  const top = { ...linkGoal, id: 'top-goal', title: 'Top goal' };
  const chained = { ...linkTask, sync: { prerequisiteIds: ['missing-prerequisite'] } };
  const diff = differences(index(snapshot([chained, x], [top])), index(raw()), {},
    { pc: [], phone: [] }, { pcRev: 1, phoneRev: 1 }, 'bulk');
  assert.deepEqual(diff.safeSubset(diff.auto), { 'tasks/x': 'pc' });
  assert.throws(() => diff.apply(diff.auto), /Include linked record/);

  const full = index(snapshot([linkTask], [linkGoal]));
  const removedTask = index(snapshot([], [linkGoal]));
  const deletion = differences(removedTask, full, full,
    { pc: [taskKey], phone: [] }, { pcRev: 1, phoneRev: 1 }, 'delete');
  assert.deepEqual(deletion.safeSubset({ [taskKey]: 'pc' }), {});
  assert.throws(() => deletion.apply({ [taskKey]: 'pc' }), /Include linked record/);
  assert.equal(deletion.apply({ [taskKey]: 'phone' }).pc[taskKey].title, linkTask.title);
});

test('lost commit followed by a phone edit does not add the same daily reviews twice', async () => {
  const capabilities = ['safe-reconnect-v1', 'personal-progress-v1'];
  const day = '2026-01-01';
  const snapshot = (count: number, ...tasks: object[]) =>
    JSON.stringify({ ...JSON.parse(raw(...tasks)), reviews: { [day]: count } });
  for (const [windows, android, later] of [[11, 12, 12], [10, 12, 12], [11, 12, 13]]) {
    const f = fixture(snapshot(10), snapshot(10));
    const first = await f.connect(capabilities);
    assert.equal(first.action, 'prepare');
    await f.finish(first.tx);
    f.edit(snapshot(windows));
    f.editPhone(snapshot(android));
    const interrupted = await f.connect(capabilities);
    assert.equal(interrupted.action, 'prepare');
    assert.equal((await f.send('ready', { tx: interrupted.tx })).action, 'commit');
    assert.equal(JSON.parse(f.saved).reviews[day], windows + android - 10);
    // Android did not receive the reply, yet saved a task while offline.
    f.editPhone(snapshot(later, x));
    const retry = await f.connect(capabilities);
    assert.equal(retry.action, 'prepare');
    assert.equal((await f.send('ready', { tx: retry.tx })).action, 'commit');
    assert.equal(JSON.parse(f.saved).reviews[day], windows + later - 10);
    assert.equal(f.db.state.baseline, first.tx);
    assert.equal(f.db.state.ancestor?.['reviews/' + day].count, 10);
    // Interrupt again, then make one genuinely new review on each side.
    f.edit(snapshot(windows + later - 9, x));
    f.editPhone(snapshot(later + 1, x));
    const last = await f.connect(capabilities);
    assert.equal(last.action, 'prepare');
    await f.finish(last.tx);
    assert.equal(JSON.parse(f.saved).reviews[day], windows + later - 8);
    assert.equal(f.db.state.countedReviews, undefined);
    assert.deepEqual(index(f.saved), index(f.phone));
    assert.deepEqual(index(f.saved)['tasks/x'], x);
    assert.equal((await f.connect(capabilities)).action, 'live');
  }
});
