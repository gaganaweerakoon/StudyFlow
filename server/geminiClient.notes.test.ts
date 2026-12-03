import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { streamNotesRestructure, type RestructureEvent } from './geminiClient.ts';

const note = '# Energetics\n\nEnthalpy is a state function.';
const candidate = (finishReason?: string, text?: string, index?: number) => ({
  candidates: [{ content: { parts: text ? [{ text }] : [] }, finishReason, index }],
});

async function collect(
  t: TestContext,
  chunks: object[],
  abortAfterText = false,
): Promise<RestructureEvent[]> {
  const controller = new AbortController();
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Response(
    chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  ));
  const events: RestructureEvent[] = [];
  for await (const event of streamNotesRestructure({ markdown: 'Input' }, 'synthetic-key', controller.signal)) {
    events.push(event);
    if (abortAfterText && event.type === 'text') controller.abort();
  }
  assert.equal(fetchMock.mock.callCount(), 1);
  return events;
}

test('Notes rejects a clean EOF after streamed text without an explicit terminal reason', async t => {
  assert.deepEqual(await collect(t, [candidate(undefined, note), candidate('FINISH_REASON_UNSPECIFIED')]), [
    { type: 'text', text: note },
    { type: 'error', message: 'Gemini disconnected before it confirmed the notes were complete. Try again.' },
  ]);
});

test('Notes reports success only with STOP and content, keeping STOP across a usage-only chunk', async t => {
  assert.deepEqual(await collect(t, [
    candidate(undefined, '<!-- studyflow-meta: {"detectedLanguage":"English"} -->\n'),
    candidate('STOP', note, 0),
    { usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 5, totalTokenCount: 20 } },
  ]), [
    { type: 'meta', detectedLanguage: 'English', keptFigures: [], removedFigures: [] },
    { type: 'text', text: note },
    { type: 'usage', usage: { input: 15, output: 5, cached: 0, total: 20 } },
    { type: 'done', truncated: false },
  ]);
});

test('Notes reports a MAX_TOKENS terminal as partial', async t => {
  assert.deepEqual(await collect(t, [candidate('MAX_TOKENS', note), { usageMetadata: {} }]), [
    { type: 'text', text: note },
    { type: 'usage', usage: { input: 0, output: 0, cached: 0, total: 0 } },
    { type: 'done', truncated: true },
  ]);
});

test('Notes rejects stopped output that contains only its metadata comment', async t => {
  const events = await collect(t, [candidate('STOP', '<!-- studyflow-meta: {"detectedLanguage":"English"} -->')]);
  assert.deepEqual(events, [{ type: 'error', message: 'Gemini did not return any note content.' }]);
});

for (const [label, terminalChunks] of [
  ['a safety finish', [candidate('SAFETY')]],
  ['blocked prompt feedback', [{ promptFeedback: { blockReason: 'SAFETY' } }, candidate('STOP')]],
  ['an unknown finish', [candidate('FUTURE_FINISH_REASON'), candidate('STOP')]],
  ['contradictory terminal reasons', [candidate('MAX_TOKENS'), candidate('STOP')]],
] as const) {
  test(`Notes never completes after ${label}`, async t => {
    const events = await collect(t, [candidate(undefined, note), ...terminalChunks]);
    assert.deepEqual(events.map(e => e.type), ['text', 'error']);
  });
}


test('Notes rejects post-terminal content without yielding that later text', async t => {
  assert.deepEqual(await collect(t, [
    candidate('STOP', note),
    { usageMetadata: {} },
    candidate(undefined, 'Unexpected continuation.'),
  ]), [
    { type: 'text', text: note },
    { type: 'error', message: 'Gemini sent more note output after it had finished.' },
  ]);
});

test('Notes rejects a terminal frame belonging to a different candidate index', async t => {
  assert.deepEqual(await collect(t, [candidate(undefined, note, 0), candidate('STOP', undefined, 1)]), [
    { type: 'text', text: note },
    { type: 'error', message: 'Gemini returned multiple responses for the notes.' },
  ]);
});

test('Notes rejects multiple candidates in a single frame', async t => {
  const candidates = [...candidate('STOP', note, 0).candidates, ...candidate('STOP', 'Other note', 1).candidates];
  assert.deepEqual(await collect(t, [{ candidates }]), [
    { type: 'error', message: 'Gemini returned multiple responses for the notes.' },
  ]);
});

test('Notes never completes if cancelled after the last text, even with STOP', async t => {
  assert.deepEqual(await collect(t, [candidate('STOP', note)], true), [{ type: 'text', text: note }]);
});
