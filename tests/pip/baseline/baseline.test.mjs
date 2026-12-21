import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const preview = new URL('../../../.studyflow-preview/', import.meta.url);
const { build } = createRequire(new URL('package.json', preview))('esbuild');
const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('src/assistant/', preview)),
    contents: `
      export { rank } from './learning/lesson';
      export { commandSources } from './commandSources';
      export { validateBoundTaskRecord } from './boundTask';
      export { pipScope, permittedSources } from './pipBoundary';
      export { sendChat } from './chatClient';
    `,
  },
  bundle: true, write: false, format: 'cjs', define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'dummy-ipc',
    setup(builder) {
      builder.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'ipc', namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
        contents: 'export class Channel {} export const isTauri = () => native, invoke = dummyInvoke;',
      }));
    },
  }],
});

// Each case gets new globals without persistent storage, network or native bindings.
function profile(native = false, replies = []) {
  const calls = [];
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, native, crypto, TextDecoder, TextEncoder, AbortSignal,
    window: { setTimeout, clearTimeout },
    async dummyInvoke(name, args) {
      calls.push(name);
      args.events.onmessage(replies.shift());
    },
    async fetch(url, init) {
      calls.push(url);
      assert.equal(init.headers.Authorization, undefined);
      return new Response(JSON.stringify(replies.shift()) + '\n', {
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    },
  });
  const api = module.exports;
  assert.equal(api.pipScope(undefined, 'synthetic-baseline'), 'synthetic-baseline');
  return { ...api, calls };
}

test('Study Tools initial selection keeps three zero scores in input order', () => {
  const { rank } = profile();
  const pages = ['mass', 'time', 'length', 'force'].map(text => ({ text, label: text }));
  const selected = rank(pages, 'quasar').slice(0, 3);
  assert.deepEqual(Array.from(selected, p => [p.label, p.score]), [['mass',0],['time',0],['length',0]]);
  assert.equal(rank(pages, 'force')[0].label, 'force');
});

test('command prefix loses late PDF rule that Study Tools can rank', () => {
  const { commandSources, rank } = profile();
  const note = { id: 'n', title: 'Physics', content: 'x'.repeat(16001),
    pdf: { pages: [{ text: '' }, { text: 'force rule' }] } };
  const select = limit => commandSources([note], {}, note.id, limit).used[0];
  assert.equal(select().text.length, 16000);
  assert.equal(select().partial, true);
  assert.equal(select().pages, 0);
  assert.match(select(17000).text, /PDF page 2\nforce rule/);
  assert.equal(rank(note.pdf.pages, 'force')[0].score, 1);
});

test('same title and day do not authorize a different subject', () => {
  const { validateBoundTaskRecord, permittedSources } = profile();
  const subjects = ['physics', 'chemistry'].map(id => ({ id, name: id }));
  const tasks = subjects.map(({ id }) => ({ id: id + '-task', subjectId: id, title: 'Review', dueDate: '2026-09-01' }));
  const options = { includeWorkspace: true, excludedChannels: [], expectedSubjectId: 'physics' };
  const get = id => validateBoundTaskRecord(id, { tasks, subjects }, options);
  assert.equal(get('chemistry-task'), null);
  assert.equal(get('physics-task').task, tasks[0]);
  options.includeWorkspace = permittedSources(undefined, false).study;
  assert.equal(get('physics-task'), null);
});

for (const native of [false, true]) {
  test((native ? 'IPC' : 'browser') + ' rechecks before retry and stops on denial', async () => {
    const { sendChat, calls } = profile(native, [
      { type: 'error', status: 503, retryAfter: '1' }, { type: 'done' },
    ]);
    let guards = 0;
    const run = () => Array.fromAsync(sendChat({ provider: 'gemini', prompt: 'Synthetic' },
      undefined, new AbortController().signal, { beforeDispatch() { guards++; } }));
    assert.deepEqual((await run()).map(e => e.type), ['retry','done']);
    assert.equal(guards, 2);
    await assert.rejects(Array.fromAsync(sendChat({ provider: 'gemini' }, undefined,
      new AbortController().signal, { beforeDispatch() { throw Error('denied'); } })), /denied/);
    assert.deepEqual(calls, Array(2).fill(native ? 'assistant_chat' : '/api/study-assistant/chat'));
  });
}
