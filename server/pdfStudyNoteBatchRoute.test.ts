import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import { FinishReason, type Content, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';
import { GEMINI_MODELS } from '../src/assistant/protocol.ts';
import { createPdfStudyNotePlan } from '../src/notes/pdfStudyNoteCoverage.ts';
import { PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES } from './pdfStudyNoteBatchContract.ts';
import {
  createPdfStudyNoteBatchRoute, createPdfStudyNoteGeminiTransport, pdfStudyNoteBatchDigest,
  PDF_STUDY_NOTE_BATCH_ENDPOINT, type PdfStudyNoteBatchAuthContext, type PdfStudyNoteBatchRouteConfig, type PdfStudyNoteRunGrant,
} from './pdfStudyNoteBatchRoute.ts';

const batchId = '947724bd-5c76-4bb3-975f-99eddf7e887e';
const chunkId = '7fadbe75-6e42-48b6-87fc-58641a30c94c';
const unrelatedId = '2865c7b5-bce1-4f99-883b-6d07fc276495';
const selected = 'ප්‍රතික්‍රියාවක එන්තැල්පි විපර්යාසය උෂ්ණත්වය මත රඳා පවතී.';
const plan = createPdfStudyNotePlan('fixture-local', [{
  sourceId: 'PRIVATE_LOCAL_SOURCE_ID', sourceVersion: 'private-revision', fileName: 'PRIVATE_LOCAL_FILE.pdf',
  pageCount: 3, selectedPages: [2, 3], pages: [
    { pageNumber: 1, text: 'UNCHECKED_WORKSPACE_CANARY' },
    { pageNumber: 2, text: selected },
    { pageNumber: 3, text: 'UNREADABLE_SCAN_CANARY', textState: 'scan' },
  ],
}]);
assert.equal(plan.batches.length, 1);
assert.deepEqual(plan.batches[0].chunks.map(chunk => chunk.page.pageNumber), [2]);
const request = { batchId, outputLanguage: 'si-LK', chunks: [{ chunkId, text: plan.batches[0].chunks[0].text }] };
const note = {
  batchId, chunks: [{ chunkId, disposition: 'noted' }], sections: [
    { kind: 'definition', heading: 'එන්තැල්පි විපර්යාසය', paragraphs: [selected], chunkIds: [chunkId] },
  ],
};
const sdkModel = GEMINI_MODELS[0];
type SdkResult = Pick<GenerateContentResponse, 'candidates' | 'promptFeedback'>;
type SdkCall = (params: GenerateContentParameters) => Promise<SdkResult>;
const sdkResponse = (finishReason = FinishReason.STOP, text = JSON.stringify(note)): SdkResult => ({
  candidates: [{ index: 0, finishReason, content: { role: 'model', parts: [{ thought: true, text: 'PRIVATE_THINKING' }, { text }] } }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function fixture(t: TestContext, generateOnce: SdkCall, extra: Partial<Pick<PdfStudyNoteBatchRouteConfig, 'timeoutMs'>> = {}) {
  const stubCalls: GenerateContentParameters[] = [];
  const authorization = new AbortController();
  let optedIn = true;
  let current = true;
  let hasBudget = true;
  const reservations: { batchId: string; requestBytes: number }[] = [];
  const authContexts: PdfStudyNoteBatchAuthContext[] = [];
  // Test grant has only approved, checked, readable text's digest, not a PDF or workspace snapshot.
  const grant: PdfStudyNoteRunGrant = {
    signal: authorization.signal,
    isCurrent: () => current,
    getAuthorizedBatchDigest: id => id === batchId ? pdfStudyNoteBatchDigest(request) : undefined,
    reserveProviderAttempt: async attempt => { reservations.push(attempt); return hasBudget; },
  };
  let middleware: ReturnType<typeof createPdfStudyNoteBatchRoute>;
  const server = createServer((req, res) => {
    void middleware(req, res).then(touched => {
      if (!touched) { res.writeHead(404); res.end(); }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const destination = new URL(typeof url === 'string' || url instanceof URL ? url : url.url);
    assert.equal(destination.origin, origin, 'fixture refuses real network');
    return realFetch(url, init);
  });
  middleware = createPdfStudyNoteBatchRoute({
    origin,
    authorizeApprovedRun: async context => { authContexts.push(context); return optedIn ? grant : undefined; },
    transport: createPdfStudyNoteGeminiTransport(sdkModel, params => {
      stubCalls.push(params);
      return generateOnce(params);
    }),
    ...extra,
  });
  const post = (body: string = JSON.stringify(request), init: RequestInit = {}) =>
    fetch(origin + PDF_STUDY_NOTE_BATCH_ENDPOINT, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body, ...init,
    });
  return {
    origin, post, stubCalls, reservations, authContexts,
    removeOptIn: () => { optedIn = false; },
    exhaustBudget: () => { hasBudget = false; },
    changeCurrent: () => { current = false; },
    revoke: () => { authorization.abort(); },
  };
}

test('only checked readable text reaches one isolated structured Gemini request; no tools, fallback, history, credentials or writes', async t => {
  const { post, stubCalls } = await fixture(t, async () => sdkResponse());
  const result = await post();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await result.json(), { finishReason: 'STOP', response: note });
  assert.equal(stubCalls.length, 1);
  const [call] = stubCalls;
  assert.equal(call.model, sdkModel);
  assert.equal(call.config?.responseMimeType, 'application/json');
  assert.equal(call.config?.candidateCount, 1);
  assert.equal(call.config?.automaticFunctionCalling?.disable, true);
  assert.equal(call.config?.httpOptions?.retryOptions?.attempts, 1);
  assert.ok(call.config?.abortSignal && !call.config.abortSignal.aborted);
  assert.equal(call.config?.tools, undefined);
  assert.equal(call.config?.toolConfig, undefined);
  assert.equal(call.config?.cachedContent, undefined);
  assert.doesNotMatch(JSON.stringify(call.config?.responseJsonSchema), /minLength|maxLength/u);
  assert.match(JSON.stringify(call.config?.responseJsonSchema), /"additionalProperties":false/u);
  const contents = call.contents as Content[];
  assert.deepEqual(contents, [{ role: 'user', parts: [{ text: JSON.stringify(request) }] }]);
  assert.doesNotMatch(JSON.stringify(call), /UNCHECKED_WORKSPACE_CANARY|UNREADABLE_SCAN_CANARY|PRIVATE_LOCAL_SOURCE_ID|PRIVATE_LOCAL_FILE|PRIVATE_THINKING/u);
  assert.throws(() => fetch('https://example.invalid/'), /fixture refuses real network/u);
});

test('readable selection digest and explicit authenticated intent are mandatory; body or headers cannot self-authorize', async t => {
  const { post, origin, stubCalls, authContexts, removeOptIn } = await fixture(t, async () => sdkResponse());
  const changed = { ...request, chunks: [{ chunkId, text: selected + ' UNAPPROVED_UNCHECKED_TEXT' }] };
  for (const body of [changed, { ...request, batchId: unrelatedId }]) {
    const result = await post(JSON.stringify(body));
    assert.equal(result.status, 403);
    assert.deepEqual(await result.json(), { code: 'batch_not_approved' });
  }
  const extraWorkspace = await post(JSON.stringify({ ...request, history: ['PRIVATE WORKSPACE DATA'] }));
  assert.equal(extraWorkspace.status, 400);
  assert.deepEqual(await extraWorkspace.json(), { code: 'invalid_batch' });

  removeOptIn();
  const noGrant = await post(undefined, {
    headers: { 'Content-Type': 'application/json', Origin: '', 'X-Confirmed-Pdf-Send': 'true' },
  });
  assert.equal(noGrant.status, 403);
  const noConsent = await post();
  assert.equal(noConsent.status, 403);
  assert.deepEqual(await noConsent.json(), { code: 'route_not_authorized' });
  assert.equal(stubCalls.length, 0);
  assert.ok(authContexts.length > 0);
  for (const context of authContexts) {
    assert.ok(Object.isFrozen(context));
    assert.deepEqual(context, { origin, remoteAddress: '127.0.0.1', cookie: undefined, authorization: undefined });
  }
});

test('budget reservation runs only on an approved batch and a denied reservation never reaches Gemini', async t => {
  const { post, exhaustBudget, reservations, stubCalls } = await fixture(t, async () => sdkResponse());
  exhaustBudget();
  await post(JSON.stringify({ ...request, batchId: unrelatedId }));
  assert.deepEqual(reservations, []);
  const limited = await post();
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { code: 'batch_budget_exhausted' });
  assert.deepEqual(reservations, [{ batchId, requestBytes: Buffer.byteLength(JSON.stringify(request)) }]);
  assert.equal(stubCalls.length, 0);
});

test('origin, request method, JSON-only body, and raw byte limit fail before Gemini', async t => {
  const { post, origin, stubCalls } = await fixture(t, async () => sdkResponse());
  assert.equal((await fetch(origin + '/unrelated', { method: 'POST' })).status, 404);
  assert.equal((await fetch(origin + PDF_STUDY_NOTE_BATCH_ENDPOINT)).status, 405);
  assert.equal((await fetch(origin + PDF_STUDY_NOTE_BATCH_ENDPOINT + '?grant=private', { method: 'POST' })).status, 400);
  assert.equal((await post(undefined, { headers: {
    'Content-Type': 'application/json', Origin: 'https://example.invalid', 'X-Forwarded-Host': new URL(origin).host,
  } })).status, 403);
  assert.equal((await post(undefined, { headers: { 'Content-Type': 'text/plain', Origin: origin } })).status, 415);
  assert.equal((await post(undefined, { headers: {
    'Content-Type': 'application/json', Origin: origin, 'Content-Encoding': 'gzip',
  } })).status, 415);
  assert.equal((await post('x'.repeat(PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES + 1))).status, 413);
  const encoder = new TextEncoder();
  const streamingBody = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('x'.repeat(PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES)));
      controller.enqueue(encoder.encode('x'));
      controller.close();
    },
  });
  assert.equal((await post('', { body: streamingBody, duplex: 'half' } as RequestInit)).status, 413);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('', { body: new Uint8Array([0xff]) })).status, 400);
  assert.equal(stubCalls.length, 0);
});

test('invalid source citations and untrusted provider terminals cannot report success, while MAX_TOKENS discards output', async t => {
  const results: SdkResult[] = [
    sdkResponse(FinishReason.STOP, JSON.stringify({ ...note, sections: [{ ...note.sections[0], chunkIds: [unrelatedId] }] })),
    sdkResponse(FinishReason.MAX_TOKENS),
    { candidates: [{ index: 0, content: { parts: [{ text: JSON.stringify({ ...note, finishReason: 'STOP' }) }] } }] },
    { candidates: [{ index: 1, finishReason: FinishReason.STOP, content: { parts: [{ text: JSON.stringify(note) }] } }] },
    { candidates: [...sdkResponse().candidates!, ...sdkResponse().candidates!] },
    { candidates: [{ finishReason: FinishReason.STOP, content: { parts: [
      { text: JSON.stringify(note) }, { functionCall: { name: 'forbidden' } },
    ] } }] },
  ];
  const { post, stubCalls } = await fixture(t, async () => results.shift()!);
  const invalid = await post();
  assert.equal(invalid.status, 502);
  assert.deepEqual(await invalid.json(), { code: 'batch_not_complete' });
  const partial = await post();
  assert.equal(partial.status, 200);
  assert.deepEqual(await partial.json(), { finishReason: 'MAX_TOKENS', response: null });
  for (let i = 0; i < 4; i++) {
    const next = await post();
    assert.equal(next.status, 502);
    assert.deepEqual(await next.json(), { code: 'batch_not_complete' });
  }
  assert.equal(stubCalls.length, 6); // no fallback or auto-retry for any failure
});

test('provider error is not reflected; one request triggers one configured-model attempt', async t => {
  const { post, stubCalls } = await fixture(t, async () => { throw new Error('PRIVATE_PROVIDER_DIAGNOSTIC'); });
  const error = await post();
  assert.equal(error.status, 502);
  assert.deepEqual(await error.json(), { code: 'provider_unavailable' });
  assert.equal(stubCalls.length, 1);
});

test('revoked run aborts upstream and prevents even a late nominal STOP from returning', async t => {
  const started = deferred<AbortSignal>();
  const held = deferred<SdkResult>();
  const { post, revoke, stubCalls } = await fixture(t, async params => {
    started.resolve(params.config!.abortSignal!);
    return held.promise;
  });
  const requestResult = post();
  const signal = await started.promise;
  revoke();
  const stale = await requestResult;
  assert.equal(signal.aborted, true);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { code: 'run_stale' });
  held.resolve(sdkResponse());
  assert.equal(stubCalls.length, 1);
});

test('route rechecks current run at terminal, even if the grant did not signal staleness', async t => {
  const started = deferred<void>();
  const held = deferred<SdkResult>();
  const { post, changeCurrent } = await fixture(t, async () => { started.resolve(); return held.promise; });
  const requestResult = post();
  await started.promise;
  changeCurrent();
  held.resolve(sdkResponse());
  const stale = await requestResult;
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { code: 'run_stale' });
});

test('deadline bounds an uncooperative SDK and cancels its signal without waiting for the result', { timeout: 5_000 }, async t => {
  const started = deferred<AbortSignal>();
  const held = deferred<SdkResult>();
  const { post, stubCalls } = await fixture(t, async params => {
    started.resolve(params.config!.abortSignal!);
    return held.promise;
  }, { timeoutMs: 180 });
  const requestResult = post();
  const [signal, expired] = await Promise.all([started.promise, requestResult]);
  assert.equal(signal.aborted, true);
  assert.equal(expired.status, 504);
  assert.deepEqual(await expired.json(), { code: 'batch_timeout' });
  held.resolve(sdkResponse());
  assert.equal(stubCalls.length, 1);
});

test('disconnected HTTP caller aborts the upstream SDK, even when it ignored the signal itself', { timeout: 5_000 }, async t => {
  const started = deferred<AbortSignal>();
  const held = deferred<SdkResult>();
  const { post } = await fixture(t, async params => {
    started.resolve(params.config!.abortSignal!);
    return held.promise;
  });
  const client = new AbortController();
  const pending = assert.rejects(post(undefined, { signal: client.signal }), { name: 'AbortError' });
  const signal = await started.promise;
  const observed = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  client.abort();
  await Promise.all([pending, observed]);
  assert.equal(signal.aborted, true);
  held.resolve(sdkResponse());
});
