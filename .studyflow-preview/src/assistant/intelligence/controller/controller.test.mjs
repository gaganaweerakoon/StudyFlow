import assert from 'node:assert/strict';
import test from 'node:test';
import { startTurn } from './index.ts';

function fixture(transport = 'local', retention = 'normal') {
  const session = new AbortController();
  const scope = { profile: 'synthetic-a', workspaceRevision: '1', epoch: 1, turn: 'first',
    expiresAt: 50, transport, retention };
  const policy = { study: true, notes: false, memory: false, files: false, history: true };
  const selection = { documents: [], preferences: [], live: [] };
  const calls = [];
  const host = {
    signal: session.signal, scope: () => scope, now: () => 1,
    permittedSources: () => policy,
    current(allowed) {
      calls.push(allowed);
      return { prompt: 'test', language: 'en', mode: 'source', selection };
    },
    page: () => assert.fail('no page access'),
    reviewed: (_, body) => body === 'approved',
  };
  return { session, scope, policy, selection, calls, host };
}

test('local routing preserves Today and Focus and never invokes review or transport', async () => {
  const { host } = fixture();
  let calls = 0;
  host.reviewed = () => { calls++; return true; };
  const turn = startTurn(host);
  assert.equal(turn.route('today'), 'today');
  assert.equal(turn.route('focus'), 'focus');
  assert.equal(turn.route('inference'), 'offline');
  await assert.rejects(turn.stream('approved', () => { calls++; }).next(), /denied/);
  assert.equal(calls, 0);
});

test('invalid scope stops before selection and excluded documents stop before page access', () => {
  for (const change of [{ profile: '' }, { expiresAt: 1 }, { transport: 'unknown' }]) {
    const { host, scope, calls } = fixture();
    Object.assign(scope, change);
    assert.throws(() => startTurn(host), TypeError);
    assert.equal(calls.length, 0);
  }
  const { host, selection } = fixture();
  selection.documents.push({});
  assert.throws(() => startTurn(host), /denied/);
});

test('review binds each attempt and changed payloads cannot reuse it', async () => {
  const { host, policy } = fixture('reviewed-remote');
  const turn = startTurn(host);
  let calls = 0;
  async function* open(body, signal) {
    calls++;
    assert.equal(signal, turn.signal);
    yield body;
  }
  assert.deepEqual(await Array.fromAsync(turn.stream('approved', open)), ['approved']);
  await assert.rejects(turn.stream('repair', open).next(), /denied/);
  policy.study = false;
  await assert.rejects(turn.stream('approved', open).next(), TypeError);
  assert.equal(calls, 1);
  assert.ok(turn.signal.aborted);
});

test('pending results and subsequent writes fail after a host change', async () => {
  for (const change of [
    f => { f.scope.profile = 'synthetic-b'; },
    f => { f.scope.workspaceRevision = '2'; },
    f => { f.host.now = () => 50; },
    f => { f.session.abort(); },
    f => { f.scope.epoch++; },
  ]) {
    const f = fixture('reviewed-remote');
    const turn = startTurn(f.host);
    const pending = Promise.withResolvers();
    const next = turn.stream('approved', async function* () { yield await pending.promise; }).next();
    change(f);
    pending.resolve('stale');
    await assert.rejects(next, TypeError);
    assert.ok(turn.signal.aborted);
    assert.throws(() => turn.saveHistory(assert.fail), TypeError);
  }
});

test('temporary turns exclude history and suppress both partial and final saves', () => {
  const { host, calls } = fixture('local', 'temporary');
  const turn = startTurn(host);
  assert.equal(turn.saveHistory(assert.fail), false);
  assert.equal(turn.saveHistory(assert.fail), false);
  assert.ok(calls.every(c => !c.history && !c.notes && Object.isFrozen(c)));
  const normal = startTurn(fixture().host);
  const saved = [];
  assert.equal(normal.saveHistory(t => saved.push(t.scope.turn)), true);
  assert.deepEqual(saved, ['first']);
  normal.stop();
  assert.throws(normal.check, TypeError);
});

test('transport guard rejects a retry after review revocation within a stream', async () => {
  const { host } = fixture('reviewed-remote');
  const turn = startTurn(host);
  let sent = 0;
  const events = turn.stream('approved', async function* (_, signal, guard) {
    guard();
    sent++;
    yield 'retry';
    guard();
    sent++;
  });
  assert.equal((await events.next()).value, 'retry');
  host.reviewed = () => false;
  await assert.rejects(events.next(), /denied/);
  assert.equal(sent, 1);
});

// Exercise the production transport with a disposable IPC channel and no network.
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../../chatClient.ts', import.meta.url))],
  bundle: true, write: false, format: 'cjs',
  define: { 'import.meta.env': '{}', __STUDYFLOW_EDITION__: '"offline"' },
  plugins: [{
    name: 'test-channel',
    setup(builder) {
      builder.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'ipc', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: 'export class Channel {} export const isTauri = () => native, invoke = ipc;',
      }));
    },
  }],
});

function client(native, onStage = () => {}) {
  const calls = [];
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, native, crypto, AbortSignal, AbortController, TextEncoder, TextDecoder,
    window: { setTimeout, clearTimeout },
    async ipc(name, args) {
      calls.push(name);
      if (name === 'stage_assistant_chat') onStage();
      if (name === 'assistant_chat') args.events.onmessage({ type: 'done' });
    },
    async fetch(url) { calls.push(url); throw new Error('unexpected fetch'); },
  });
  return { calls, ...module.exports };
}

for (const native of [false, true]) {
  test('local transport denies chat, overview and note paths before ' + (native ? 'IPC' : 'fetch'), async () => {
    const api = client(native);
    const turn = startTurn(fixture().host);
    const authorize = payload => ({
      payload, signal: turn.signal, guard: () => turn.beforeDispatch(JSON.stringify(payload)), check: turn.check,
    });
    for (const kind of ['turn_intent', 'main', 'repair', 'companion', 'progress', 'lesson', 'generate', 'notes']) {
      const request = { prompt: kind, provider: 'gemini' };
      await assert.rejects(api.sendChat(request, undefined, turn.signal, {
        beforeDispatch: authorize(request).guard,
      }).next(), /denied/);
    }
    await assert.rejects(api.fetchDashboardOverview({ diagnosticsJson: '{}' }, undefined,
      turn.signal, undefined, authorize), /denied/);
    await assert.rejects(api.streamNotesRestructureClient({}, undefined, turn.signal, authorize).next(), /denied/);
    assert.deepEqual(api.calls, []);
  });
}

test('native staging revalidates before inference', async () => {
  for (const revoke of [false, true]) {
    const f = fixture('reviewed-remote');
    const request = { provider: 'gemini', prompt: 'hello' };
    f.host.reviewed = (_, body) => body === JSON.stringify(request);
    const turn = startTurn(f.host);
    const api = client(true, () => { if (revoke) f.scope.epoch++; });
    const read = Array.fromAsync(api.sendChat(request, undefined, turn.signal, {
      beforeDispatch: () => turn.beforeDispatch(JSON.stringify(request)), checkResult: turn.check,
    }));
    if (revoke) {
      await assert.rejects(read);
      assert.ok(api.calls.includes('cancel_assistant_chat'));
      assert.ok(!api.calls.includes('assistant_chat'));
    } else {
      assert.equal((await read)[0].type, 'done');
      assert.deepEqual(api.calls, ['stage_assistant_chat', 'assistant_chat']);
    }
  }
});

test('temporary memory is disabled before selection, including on retry', async () => {
  const f = fixture('reviewed-remote', 'temporary');
  f.policy.memory = true;
  const turn = startTurn(f.host);
  const payload = JSON.stringify({
    preferences: turn.allowed.memory ? ['PRIVATE_PREF'] : [],
    history: turn.allowed.history ? ['PRIVATE_HISTORY'] : [],
  });
  f.host.reviewed = (_, body) => body === payload;
  const sent = await Array.fromAsync(turn.stream(payload, async function* (body, _, guard) {
    guard();
    yield body;
  }));
  assert.doesNotMatch(sent[0], /PRIVATE/);
  assert.ok(f.calls.every(c => !c.memory && !c.history));
  f.selection.preferences.push({ profile: f.scope.profile, revision: 'r', id: 'p', field: 'general' });
  assert.throws(() => startTurn(f.host), /denied/);
});
