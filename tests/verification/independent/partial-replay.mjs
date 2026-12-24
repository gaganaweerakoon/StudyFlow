// LAN_STORE=<lan_store> node --import fake-indexeddb/auto --import tsx --test tests/verification/independent/partial-replay.mjs
// Production packet handlers and SQLite, with synthetic IPC and an in-memory IndexedDB implementation.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { reviews, serveWorkspace } from '../../../src/companion/desktopExchange.ts';
import { fromPhone, toPhone } from '../../../src/companion/desktopRecords.ts';
import { capabilities } from '../../../src/companion/protocol.ts';
import { encodeRecords, pack, unpack } from '../../../src/companion/records.ts';
import { empty, freshTask } from '../../../src/mobile/standalone/model.ts';
import { encodePhone, project } from '../../../src/mobile/standalone/projection.ts';
import { workspace } from '../../../src/mobile/standalone/storage.ts';
import { acknowledge, applyCommit, prepare } from '../../../src/mobile/standalone/transactions.ts';

test('SQLite and phone journal retain deferred rows through stale review, partial commit and replay', async (context) => {
  // Keep the protocol lease deterministic while SQLite runs on a loaded host.
  let time = Date.now();
  context.mock.method(Date, 'now', () => ++time);
  const child = spawn(process.env.LAN_STORE || 'src-tauri/target/debug/examples/lan_store', [], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  exited.catch(() => {});
  const consoleLines = createInterface({ input: child.stdout });
  const lines = consoleLines[Symbol.asyncIterator]();
  const sql = async (message) => {
    child.stdin.write(JSON.stringify(message) + '\n');
    const { value, done } = await lines.next();
    assert.ok(!done, 'SQLite fixture exited unexpectedly');
    const { result, error } = JSON.parse(value);
    assert.ifError(error);
    return result;
  };
  const load = () => sql({ action: 'load_snapshot' });
  const journal = () => sql({ action: 'lan_state' });
  const task = (id, title) => ({ ...freshTask(title), id });
  const exactTasks = (data) => data.tasks.map(({ id, title }) => [id, title]).sort();
  const check = () => {};
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  let query;
  let response;
  let safetyCopies = 0;
  let desktop;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { __TAURI_INTERNALS__: { invoke: async (command, { action, events }) => {
      assert.equal(command, 'local_companion');
      if (action === 'receive') return { peer: 'pair', generation: query.requestId, packet: pack(JSON.stringify(query)) };
      assert.equal(events.generation, query.requestId);
      if (action === 'respond') {
        response = JSON.parse(unpack(events.packet));
        return;
      }
      assert.ok(['lan_state', 'lan_update', 'safety_copy'].includes(action), action);
      const result = await sql({ action, events });
      if (action === 'safety_copy') safetyCopies++;
      return result;
    } } },
  });
  const reopenDesktop = async () => { desktop = await load(); };
  const saveDesktop = async (data, lan) => {
    const revision = await sql({ action: 'save_snapshot', data, revision: desktop?.revision ?? 0, lan });
    desktop = { data, revision };
  };
  const sendPacket = async (packet) => {
    query = packet;
    response = undefined;
    await serveWorkspace(() => ({
      snapshot: desktop.data,
      revision: desktop.revision,
      save: async () => {},
      commit: async (data, lan, checkActive) => {
        checkActive();
        await saveDesktop(data, lan);
      },
    }));
    assert.ok(response, packet.action);
    return response;
  };

  try {
    const seed = {
      tasks: [], subjects: [], sessions: [], notes: [], goals: [], decks: [], flashcards: [],
      exams: [], quizzes: [], focusHistory: [], folders: [], theme: 'midnight',
    };
    const desktopTask = task('desktop-deferred', 'Initial desktop title');
    await saveDesktop(await fromPhone(seed, project({ ...empty(), tasks: [desktopTask] })));
    let phone = await workspace();
    await phone.write({ ...empty(), tasks: [task('accepted', 'Approved phone task'), task('phone-deferred', 'Deferred phone task')] });
    phone = await workspace();
    const phoneId = phone.journal().phone;
    let session = null;
    let pc = null;
    let seq = 0;
    const packet = (action, fields = {}) => ({
      action, v: 2, phone: phoneId, phoneRev: phone.journal().rev,
      baseline: phone.journal().baseline ?? null, requestId: crypto.randomUUID(), pc, session, seq: seq++,
      ...fields,
    });
    const hello = async (fields = {}) => {
      const reply = await sendPacket(packet('hello', { capabilities, seq: 0, session: null, ...fields }));
      seq = 1;
      if (reply.action !== 'error') ({ session, pc } = reply);
      return reply;
    };
    const snapshot = async () => sendPacket(packet('snapshot', { raw: await encodePhone(phone.data), deleted: [] }));

    assert.equal((await hello({ history: true })).action, 'snapshot');
    await phone.transition(phone.journal().rev, (state) => { state.peer = 'pair'; state.pc = pc; });
    const first = await snapshot();
    assert.equal(first.action, 'review', first.error);
    assert.deepEqual(first.plan.rows.map(({ key }) => key).sort(), ['tasks/accepted', 'tasks/desktop-deferred', 'tasks/phone-deferred']);
    const originalPhone = exactTasks(phone.data);
    await saveDesktop({ ...desktop.data, tasks: desktop.data.tasks.map((item) => ({ ...item, title: 'Edited during review' })) });
    const edited = await load();
    const editedJournal = await journal();
    const stale = await sendPacket(packet('decide', { planId: first.plan.id, pcRev: first.plan.pcRev, choices: { 'tasks/accepted': 'phone' } }));
    assert.equal(stale.action, 'snapshot', stale.error);
    assert.deepEqual(await load(), edited);
    assert.deepEqual(await journal(), editedJournal);
    assert.deepEqual(exactTasks((await workspace()).data), originalPhone);
    assert.equal(safetyCopies, 0);

    const refreshed = await snapshot();
    assert.equal(refreshed.action, 'review', refreshed.error);
    assert.notEqual(refreshed.plan.id, first.plan.id);
    assert.equal(refreshed.plan.rows.find(({ key }) => key === 'tasks/desktop-deferred').pc.title, 'Edited during review');
    assert.equal(reviews.read().plan.id, refreshed.plan.id);
    const prepared = await sendPacket(packet('decide', { planId: refreshed.plan.id, pcRev: refreshed.plan.pcRev, choices: { 'tasks/accepted': 'phone' } }));
    assert.equal(prepared.action, 'prepare', prepared.error);
    await prepare(phone, phone.data, prepared, false, check, refreshed.plan);
    phone = await workspace();
    assert.deepEqual(exactTasks(phone.data), originalPhone);
    assert.deepEqual(await load(), edited);
    assert.equal(safetyCopies, 1);

    const ready = packet('ready', { tx: prepared.tx });
    const dropped = await sendPacket(ready);
    assert.equal(dropped.action, 'commit', dropped.error);
    const committed = await load();
    const journalBeforeAck = await journal();
    assert.equal(committed.revision, edited.revision + 1);
    assert.deepEqual(exactTasks(committed.data), [['accepted', 'Approved phone task'], ['desktop-deferred', 'Edited during review']]);
    assert.equal(committed.data.theme, 'midnight');
    assert.equal(journalBeforeAck.state.committed.tx, prepared.tx);
    assert.equal(journalBeforeAck.state.baseline, undefined);
    assert.deepEqual(await sendPacket(ready), dropped);
    assert.deepEqual(await load(), committed);
    assert.deepEqual(await journal(), journalBeforeAck);

    await reopenDesktop();
    phone = await workspace();
    assert.deepEqual(exactTasks(phone.data), originalPhone);
    const recovered = await hello();
    assert.equal(recovered.action, 'commit', recovered.error);
    assert.equal(recovered.tx, dropped.tx);
    assert.equal(recovered.raw, dropped.raw);
    await applyCommit(phone, recovered, check);
    phone = await workspace();
    assert.deepEqual(exactTasks(phone.data), originalPhone);
    assert.equal(phone.journal().receipt, dropped.tx);
    await assert.rejects(applyCommit(phone, recovered, check));
    await phone.write({ ...phone.data, tasks: phone.data.tasks.map((item) =>
      item.id === 'phone-deferred' ? { ...item, title: 'Deferred phone task edited before ack' } : item) });
    phone = await workspace();
    const editedPhone = exactTasks(phone.data);

    const ack = packet('ack', { tx: dropped.tx });
    const accepted = await sendPacket(ack);
    assert.equal(accepted.action, 'pending', accepted.error);
    await acknowledge(phone, dropped.tx);
    const journalAfterAck = await journal();
    assert.equal(journalAfterAck.state.baseline, dropped.tx);
    assert.deepEqual([...journalAfterAck.state.pending].sort(), ['tasks/desktop-deferred', 'tasks/phone-deferred']);
    assert.deepEqual(Object.keys(journalAfterAck.state.ancestor), ['tasks/accepted']);
    assert.deepEqual(await sendPacket(ack), accepted);
    assert.deepEqual(await journal(), journalAfterAck);
    assert.deepEqual(await load(), committed);

    await reopenDesktop();
    phone = await workspace();
    assert.equal(phone.journal().receipt, undefined);
    assert.deepEqual(exactTasks(phone.data), editedPhone);
    assert.ok(phone.journal().pending.some(({ key }) => key === 'tasks/phone-deferred'));
    assert.ok(!phone.journal().pending.some(({ key }) => key === 'tasks/accepted'));
    const agreedTask = (records) => records.tasks.find(({ id }) => id === 'accepted');
    assert.equal(await encodeRecords({ ...project(phone.data), tasks: [agreedTask(project(phone.data))] }),
      await encodeRecords({ ...toPhone(desktop.data), tasks: [agreedTask(toPhone(desktop.data))] }));
    assert.equal((await hello()).action, 'snapshot');
    const deferred = await snapshot();
    assert.equal(deferred.action, 'review', deferred.error);
    assert.deepEqual(deferred.plan.rows.map(({ key }) => key).sort(), ['tasks/desktop-deferred', 'tasks/phone-deferred']);
    assert.equal(deferred.plan.rows.find(({ key }) => key === 'tasks/phone-deferred').phone.title, 'Deferred phone task edited before ack');
    const deferredJournal = await journal();
    const oldAck = await sendPacket(ack);
    assert.equal(oldAck.action, 'error');
    assert.match(oldAck.error, /Session expired/);
    assert.deepEqual(await journal(), deferredJournal);
    assert.deepEqual(await load(), committed);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousLocalStorage) Object.defineProperty(globalThis, 'localStorage', previousLocalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    child.stdin.end();
    await exited;
  }
});
