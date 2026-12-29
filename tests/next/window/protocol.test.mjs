import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WindowLink, transcript } from '../../../.studyflow-preview/src/assistant/window/protocol.ts';

const hello = { type: 'ready', client: 'a', started: 1, instance: 1 };
test('heartbeats cannot rearm sends, delayed intents cannot cross chats or revisions', () => {
  const link = new WindowLink();
  assert.ok(link.connect(hello));
  const send = { ...hello, type: 'send', seq: 1, revision: link.revision, session: 'physics' };
  assert.ok(!link.accept(send, 'chemistry'));
  assert.ok(link.accept(send, 'physics'));
  assert.ok(link.connect(hello));
  assert.ok(!link.accept(send, 'physics'));
  assert.ok(!link.accept({ ...send, seq: 2 }, 'physics'));
  assert.ok(!link.accept({ ...send, revision: link.revision }, 'physics'));
  assert.ok(!link.accept({ ...send, seq: NaN, revision: link.revision }, 'physics'));
});
test('reload and close retire the old client and late close cannot kill a reopened window', () => {
  const link = new WindowLink();
  assert.ok(link.connect(hello));
  assert.ok(link.connect({ ...hello, client: 'b', started: 2 }));
  assert.ok(!link.connect(hello));
  assert.ok(
    !link.accept({ ...hello, type: 'stop', revision: link.revision, seq: 1, session: 'a' }, 'a'),
  );
  assert.ok(link.close(1));
  assert.ok(!link.connect({ ...hello, started: 3 }));
  assert.ok(link.connect({ ...hello, instance: 2, client: 'c' }));
  assert.ok(!link.close(1));
  assert.equal(link.client, 'c');
});
test('only authorized final text crosses the boundary, never source data or review payloads', () => {
  const row = {
    id: 'a',
    role: 'assistant',
    state: 'complete',
    text: 'visible',
    sources: ['secret'],
    generatedImage: { base64: 'secret' },
  };
  const restricted = [
    { hidden: true },
    { privateContext: true },
    { derived: true },
    { stale: true },
    { role: 'system' },
    { state: 'streaming' },
    { state: 'stopped' },
    { attachment: 'secret' },
    { localCommand: true },
    { edit: {} },
    { pendingEdits: [{}] },
  ];
  const rows = transcript(
    [row, ...restricted.map((flags) => ({ ...row, text: 'secret', ...flags }))],
    true,
  );
  assert.deepEqual(rows, [{ id: 'a', role: 'assistant', text: 'visible' }]);
  assert.deepEqual(transcript(undefined, true), []);
  assert.deepEqual(transcript(rows, true), rows);
  assert.deepEqual(transcript([row], false), []);
  assert.deepEqual(transcript([row], true, true), []);
  const many = transcript(Array(500).fill({ ...row, text: 'a'.repeat(20000) }), true);
  assert.equal(many.length, 32);
  assert.ok(many.every((r) => r.text.length < 12100));
});
