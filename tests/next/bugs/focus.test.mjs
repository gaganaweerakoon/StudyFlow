import assert from 'node:assert/strict';
import test from 'node:test';
import { serveWorkspace } from '../../../src/companion/desktopExchange.ts';
import { onDesktop, onPhone } from '../../../src/companion/liveFocus.ts';
import { pack, unpack } from '../../../src/companion/records.ts';
import { empty, change, finish } from '../../../src/mobile/standalone/model.ts';

const session = (id, start) => ({
  id, start, since: start, title: 'Synthetic', task: '', subject: '',
  spent: 0, target: 1500000, mode: 'focus', version: 0,
});

async function reconnect(t, pc, phone, closed = []) {
  const message = {
    action: 'hello', v: 2, phone: 'phone', pc: 'pc', session: null, seq: 0,
    requestId: 'connect', phoneRev: 1, baseline: 'established',
    capabilities: ['review', 'receipts', 'tombstones'], focus: { active: phone, closed },
  };
  let response;
  t.after(() => { delete globalThis.window; });
  globalThis.window = { __TAURI_INTERNALS__: {
    async invoke(_, { action, events }) {
      if (action === 'receive') return { peer: 'peer', generation: 'g', packet: pack(JSON.stringify(message)) };
      if (action === 'respond') { response = JSON.parse(unpack(events.packet)); return; }
      if (action === 'lan_state') return { pc: 'pc', revision: 1, pcRev: 1, epoch: 0,
        state: { baseline: 'established' }, serial: 0, changes: [] };
      throw Error(action);
    },
  } };
  const snapshot = { tasks: [], subjects: [], sessions: [], notes: [], goals: [], decks: [],
    flashcards: [], exams: [], quizzes: [], focusHistory: [], folders: [],
    focusClock: { at: 20000, timer: onDesktop({}, pc, 20000) } };
  await serveWorkspace(() => ({
    snapshot, revision: 1, save: async () => {},
    applySharedFocus(active) { snapshot.focusClock.timer = onDesktop(snapshot.focusClock.timer, active, 20000); },
  }));
  assert.equal(response.action, 'snapshot', response.error);
  return {
    desktop: snapshot.focusClock.timer,
    mobile: response.focus ? onPhone({ ...empty(), timer: phone }, response.focus) : phone,
  };
}

for (const start of [1000, 3000]) {
  test('reconnecting independent timers preserves both runs, Android start ' + start, async t => {
    const pc = session('shared-pc', 2000);
    const phone = change(session('shared-phone', start), 'break', 10000);
    const { desktop, mobile } = await reconnect(t, pc, phone);
    assert.equal(desktop.runId, pc.id);
    assert.equal(desktop.elapsedSeconds, 18);
    assert.deepEqual(mobile, phone);
    assert.equal(finish({ ...empty(), timer: mobile }, phone.id, 21000, false).logs[0].ms, 10000 - start);
  });
}

test('closing an old shared run still permits its successor to reach Windows', async t => {
  const pc = session('shared-old', 2000);
  const phone = session('shared-new', 10000);
  const { desktop, mobile } = await reconnect(t, pc, phone, [pc.id]);
  assert.equal(desktop.runId, phone.id);
  assert.deepEqual(mobile, phone);
});

test('a legacy Windows reply cannot replace an independent Android timer without closure', () => {
  const timer = change(session('shared-phone', 1000), 'paused', 5000);
  const data = { ...empty(), timer };
  const active = session('shared-pc', 6000);
  assert.equal(onPhone(data, { active, closed: [] }), timer);
  assert.equal(onPhone(data, { active, closed: [timer.id] }), active);
});
