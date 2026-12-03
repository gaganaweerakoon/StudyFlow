import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  createPdfStudyRunController, type PdfStudyRunIdentity, type PdfStudyRunInput, type PdfStudyRunPreview,
  type PdfStudyRunProviderRequest,
} from './pdfStudyNoteRun';
import { resolvePdfStudyNoteDestination, type PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';

const scope = { workspaceId: 'private-workspace', runId: 'private-run', subjectId: 'chem' };
const first = {
  sourceId: 'private-source-1', sourceVersion: 'private-v1', contentSha256: 'a'.repeat(64),
  fileName: 'same-sensitive-title.pdf', pageCount: 69,
  pages: Array.from({length: 69}, (_, index) => ({
    pageNumber: index + 1, printedLabel: 'private-label-' + (index + 1),
    text: 'page ' + (index + 1) + ' cell notes' + (index === 68 ? ' FIRST_FINAL_CANARY' : ''),
  })),
};
const second = {
  sourceId: 'private-source-2', sourceVersion: 'private-v2', contentSha256: 'b'.repeat(64),
  fileName: first.fileName, pageCount: 3,
  pages: [1, 2, 3].map(pageNumber => ({ pageNumber, text: 'second PDF page ' + pageNumber + (pageNumber === 3 ? ' SECOND_FINAL_CANARY' : '') })),
};
const input: PdfStudyRunInput = { scope, outputLanguage: 'si-LK', sources: [first, second], limits: {maxChunks: 7} };
const subjects: readonly PdfStudyNoteSyllabusSubject[] = [{
  id: 'chem', code: 'CH', name: 'Chemistry', units: [{id: 'unit-redox', title: 'Redox'}, {id: 'other', title: 'Other'}],
  chapters: [{id: 'intro', unitId: 'unit-redox', title: 'Introduction'}],
}];
const path = { subjectId: 'chem', unitId: 'unit-redox', chapterId: 'intro' };
const destination = resolvePdfStudyNoteDestination(subjects, scope, {kind: 'explicit', path});
if (destination.status !== 'ready') throw new Error('Invalid test fixture');
const selection = { subjects, currentDestination: path, binding: destination.binding };

function reply(request: PdfStudyRunProviderRequest, finishReason: unknown = 'STOP', excluded: string[] = []) {
  const chunks = request.chunks.map(({chunkId}) => excluded.includes(chunkId)
    ? {chunkId, disposition: 'excluded', reason: 'question_only'} : {chunkId, disposition: 'noted'});
  const sections = chunks.filter(ch => ch.disposition === 'noted').map(({chunkId}) => ({
    heading: 'සංකල්පය', kind: 'concept', chunkIds: [chunkId],
    paragraphs: ['ප්‍රතික්‍රියාවේදී ඉලෙක්ට්‍රෝන හුවමාරු වේ.'],
  }));
  return {finishReason, response: {batchId: request.batchId, chunks, sections}};
}

function active(preview: PdfStudyRunPreview) {
  if (preview.status !== 'active') throw new Error('Expected active preview');
  return preview;
}

test('all 69 viewer pages and second same-name PDF reach the bounded provider without unrelated metadata', async () => {
  const seen: PdfStudyRunProviderRequest[] = [];
  const runner = createPdfStudyRunController(input, {
    readLiveIdentity: () => input,
    provider: async request => {seen.push(request); return reply(request);},
  });
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'incomplete_attempt'});
  const ready = active(await runner.runPending());
  assert.equal(ready.draft.status, 'accounted');
  assert.equal(ready.generation, 'settled');
  assert.equal(ready.draft.selectedPageCount, 72);
  assert.equal(ready.draft.accountedPageCount, 72);
  assert.equal(ready.draft.sections.at(-1)?.sources[0].sourceId, second.sourceId);
  assert.equal(ready.draft.sections.at(-1)?.sources[0].pageNumber, 3);
  const serialized = JSON.stringify(seen);
  for (const withheld of [scope.workspaceId, scope.runId, scope.subjectId, first.sourceId, second.sourceId,
    first.sourceVersion, second.sourceVersion, first.contentSha256, second.contentSha256, first.fileName, 'private-label-69', path.chapterId]) {
    assert.ok(!serialized.includes(withheld), 'provider receives no local metadata field or value');
  }
  assert.ok(serialized.includes('FIRST_FINAL_CANARY'));
  assert.ok(serialized.includes('SECOND_FINAL_CANARY'));
  assert.equal(seen.flatMap(batch => batch.chunks).length, 72);
  assert.equal(seen.length, new Set(seen.map(batch => batch.batchId)).size);
  for (const batch of seen) {
    assert.deepEqual(Object.keys(batch).sort(), ['batchId', 'chunks', 'outputLanguage']);
    assert.equal(batch.outputLanguage, 'si-LK');
    assert.ok(batch.chunks.length <= 7);
    assert.equal(batch.batchId.length, 36);
    assert.ok(Object.isFrozen(batch) && Object.isFrozen(batch.chunks));
    for (const chunk of batch.chunks) {
      assert.deepEqual(Object.keys(chunk).sort(), ['chunkId', 'text']);
      assert.ok(Object.isFrozen(chunk));
    }
  }
  assert.ok(Object.isFrozen(ready) && Object.isFrozen(ready.draft) && Object.isFrozen(ready.draft.sections[0]));
  assert.equal(runner.prepareSave(selection).status, 'eligible');
  await runner.runPending();
  assert.equal(seen.flatMap(batch => batch.chunks).length, 72);
});

test('valid JSON with MAX_TOKENS is clipped, missing terminal metadata is rejected, then retries recover', async () => {
  const short = {...input, sources: [second], limits: {maxChunks: 1}};
  let retried = false;
  const calls = new Map<string, number>();
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => {
      calls.set(request.batchId, (calls.get(request.batchId) ?? 0) + 1);
      const terminal = retried ? 'STOP' : request.chunks[0].text.endsWith('CANARY') ? 'MAX_TOKENS' :
        request.chunks[0].text.endsWith('2') ? null : 'STOP';
      return JSON.parse(JSON.stringify(reply(request, terminal)));
    },
  });
  const partial = active(await runner.runPending());
  assert.equal(partial.draft.status, 'partial');
  assert.deepEqual(partial.draft.pages.map(page => page.status), ['processed', 'rejected', 'clipped']);
  assert.equal(partial.draft.sections.length, 1);
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'acknowledgement_required'});
  assert.equal(runner.acknowledgePartial(partial), true);
  assert.equal(runner.prepareSave(selection).status, 'eligible');
  retried = true;
  const running = runner.runPending();
  assert.equal(runner.acknowledgePartial(partial), false);
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'incomplete_attempt'});
  const complete = active(await running);
  assert.equal(complete.draft.status, 'accounted');
  assert.deepEqual([...calls.values()].sort(), [1, 2, 2]);
  const eligible = runner.prepareSave(selection);
  assert.equal(eligible.status, 'eligible');
  if (eligible.status === 'eligible') assert.equal(eligible.partialAcknowledged, false);
});

test('scanned page stays partial, page selection is respected and only an exact settled receipt can be acknowledged', async () => {
  const scan = { ...second, selectedPages: [3, 1], pages: [
    {...second.pages[0], text: 'OCR_NEEDED_CANARY_MUST_NOT_SEND', textState: 'scan' as const},
    {...second.pages[1], text: 'NOT_SELECTED_CANARY_MUST_NOT_SEND'},
    second.pages[2],
  ]};
  const short = {...input, sources: [scan]};
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => ({...short, sources: [{...scan, selectedPages: [1, 3, 3]}]}),
    provider: async request => {
      assert.equal(request.chunks.length, 1);
      assert.ok(request.chunks[0].text.includes('SECOND_FINAL_CANARY'));
      return reply(request);
    },
  });
  const preview = active(await runner.runPending());
  assert.equal(preview.draft.status, 'partial');
  assert.deepEqual(preview.draft.pages.map(p => p.status), ['scan_needs_ocr', 'not_selected', 'processed']);
  assert.equal(runner.acknowledgePartial({...preview}), false);
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'acknowledgement_required'});
  assert.equal(runner.acknowledgePartial(preview), true);
  const handoff = runner.prepareSave(selection);
  assert.equal(handoff.status, 'eligible');
  if (handoff.status === 'eligible') {
    assert.equal(handoff.partialAcknowledged, true);
    assert.deepEqual(handoff.identity.sources[0].selectedPages, [1, 3]);
    assert.ok(Object.isFrozen(handoff.identity.sources[0].selectedPages));
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

test('replacement in flight invalidates the run, suppresses response and subsequent batches, and cannot be revived', async () => {
  let live: PdfStudyRunIdentity = input;
  const arrived = deferred<PdfStudyRunProviderRequest>();
  const pending = deferred<ReturnType<typeof reply>>();
  let calls = 0;
  const runner = createPdfStudyRunController(input, {
    readLiveIdentity: () => live,
    provider: request => {calls++; arrived.resolve(request); return pending.promise;},
  });
  const inFlight = runner.runPending();
  assert.equal(runner.runPending(), inFlight);
  const request = await arrived.promise;
  live = {...input, sources: [first, {...second, contentSha256: 'c'.repeat(64)}]};
  pending.resolve(reply(request));
  assert.deepEqual(await inFlight, {status: 'stale'});
  assert.deepEqual(runner.preview(), {status: 'stale'});
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'stale'});
  live = input;
  assert.deepEqual(await runner.runPending(), {status: 'stale'});
  assert.equal(calls, 1);
});

test('version, workspace/run, selected pages, language and source order changes prevent any provider call', async () => {
  const changes = [
    {...input, scope: {...scope, workspaceId: 'other'}},
    {...input, scope: {...scope, runId: 'other'}},
    {...input, scope: {...scope, subjectId: 'other'}},
    {...input, sources: [{...first, sourceVersion: 'other'}, second]},
    {...input, sources: [{...first, selectedPages: [1, 2]}, second]},
    {...input, sources: [second, first]},
    {...input, outputLanguage: 'en'},
  ];
  for (const live of changes) {
    let calls = 0;
    const runner = createPdfStudyRunController(input, {
      readLiveIdentity: () => live, provider: async request => {calls++; return reply(request);},
    });
    assert.deepEqual(await runner.runPending(), {status: 'stale'});
    assert.equal(calls, 0);
  }
});

test('exclusion-only notes are previewable but neither acknowledgement nor save is eligible', async () => {
  const short = {...input, sources: [second]};
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => reply(request, 'STOP', request.chunks.map(ch => ch.chunkId)),
  });
  const result = active(await runner.runPending());
  assert.equal(result.draft.status, 'no_note_generated');
  assert.equal(result.draft.exclusions.pageCount, 3);
  assert.equal(runner.acknowledgePartial(result), false);
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'no_study_content'});
});

test('known exclusions require review even when accounted; malformed destination stays blocked after acknowledgement', async () => {
  const short = {...input, sources: [second]};
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => reply(request, 'STOP', [request.chunks[0].chunkId]),
  });
  const result = active(await runner.runPending());
  assert.equal(result.draft.status, 'accounted_with_exclusions');
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'acknowledgement_required'});
  assert.equal(runner.acknowledgePartial(result), true);
  const moved = [{...subjects[0], chapters: [{id: 'intro', unitId: 'other', title: 'Introduction'}]}];
  assert.deepEqual(runner.prepareSave({...selection, subjects: moved}), {
    status: 'blocked', reason: 'destination', destination: {status: 'blocked', reason: 'destination_unavailable'},
  });
  assert.deepEqual(runner.prepareSave({...selection, currentDestination: undefined}), {
    status: 'blocked', reason: 'destination', destination: {status: 'blocked', reason: 'selection_changed'},
  });
  assert.equal(runner.prepareSave(selection).status, 'eligible');
});

test('original manifest or page mutations do not enter provider requests; stale failed work is ignored', async () => {
  const mutable = {
    ...second, selectedPages: [3], pages: second.pages.map(page => ({...page})),
  };
  const short = {...input, sources: [mutable]};
  const liveSnapshot = structuredClone(short);
  let live: PdfStudyRunIdentity = liveSnapshot;
  const arrived = deferred<PdfStudyRunProviderRequest>();
  const requestFailure = deferred<ReturnType<typeof reply>>();
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => live,
    provider: request => { arrived.resolve(request); return requestFailure.promise; },
  });
  mutable.selectedPages[0] = 1;
  mutable.pages[2].text = 'CHANGED_SOURCE_TEXT';
  const running = runner.runPending();
  const request = await arrived.promise;
  assert.equal(request.chunks.length, 1);
  assert.ok(request.chunks[0].text.includes('SECOND_FINAL_CANARY'));
  live = {...liveSnapshot, scope: {...scope, runId: 'replaced-run'}};
  requestFailure.reject(new Error('ignore this provider failure'));
  assert.deepEqual(await running, {status: 'stale'});
});

test('a retry invalidates partial acknowledgement even when the retry fails again', async () => {
  const short = {...input, sources: [second], limits: {maxChunks: 1}};
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => {
      if (request.chunks[0].text.includes('CANARY')) throw new Error('synthetic provider failure');
      return reply(request);
    },
  });
  const first = active(await runner.runPending());
  assert.equal(first.draft.pages.at(-1)?.status, 'failed');
  assert.equal(runner.acknowledgePartial(first), true);
  const secondPreview = active(await runner.runPending());
  assert.equal(secondPreview.draft.pages.at(-1)?.status, 'failed');
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'acknowledgement_required'});
  assert.equal(runner.acknowledgePartial(first), false);
});

test('EOF without a finish reason on second PDF final page and STOP with missing chunks are independently retryable', async () => {
  const set = { ...input, limits: { maxChunks: 2 } };
  const requests = new Map<string, number>();
  let retry = false;
  const runner = createPdfStudyRunController(set, {
    readLiveIdentity: () => set,
    provider: async request => {
      requests.set(request.batchId, (requests.get(request.batchId) ?? 0) + 1);
      const answer = reply(request);
      const texts = request.chunks.map(chunk => chunk.text);
      if (retry) return answer;
      if (texts.some(text => text.includes('SECOND_FINAL_CANARY'))) {
        // Simulate a transport that parsed useful JSON then hit EOF without candidate terminal metadata.
        return JSON.parse(JSON.stringify({ response: answer.response }));
      }
      if (texts.some(text => text.startsWith('page 10 '))) {
        const [firstChunk] = answer.response.chunks;
        const [firstSection] = answer.response.sections;
        return { ...answer, response: { ...answer.response, chunks: [firstChunk], sections: [firstSection] } };
      }
      return answer;
    },
  });
  const result = active(await runner.runPending());
  assert.equal(result.draft.status, 'partial');
  assert.equal(result.draft.pages[9].status, 'rejected');
  assert.equal(result.draft.pages.at(-1)?.status, 'rejected');
  assert.equal(result.draft.pages.at(-1)?.ref.sourceId, second.sourceId);
  assert.equal(result.draft.pages.at(-1)?.ref.pageNumber, 3);
  assert.equal(result.draft.sections.length, 69);
  retry = true;
  const completed = active(await runner.runPending());
  assert.equal(completed.draft.status, 'accounted');
  assert.equal(completed.draft.sections.length, 72);
  assert.equal([...requests.values()].filter(count => count > 1).length, 2);
  assert.ok([...requests.values()].every(count => count === 1 || count === 2));
});

test('a structurally valid model result containing only common placeholders cannot become save-eligible', async () => {
  const short = {...input, sources: [second]};
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => {
      const response = reply(request);
      return {...response, response: {...response.response, sections:
        response.response.sections.map(section => ({...section, paragraphs: ['[Notes go here]', '...']}))}};
    },
  });
  const result = active(await runner.runPending());
  assert.equal(result.draft.status, 'accounted');
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'no_study_content'});
});

test('provider deadline aborts a hung request; a late resolution cannot replace its successful retry', async () => {
  const short = {...input, sources: [{...second, selectedPages: [3]}], requestLimits: {deadlineMs: 15}};
  const late = deferred<ReturnType<typeof reply>>();
  let oldRequest: PdfStudyRunProviderRequest | undefined;
  let oldSignal: AbortSignal | undefined;
  let calls = 0;
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async (request, signal) => {
      calls++;
      if (calls === 1) {
        oldRequest = request;
        oldSignal = signal;
        return late.promise; // Deliberately ignore cancellation.
      }
      return reply(request);
    },
  });
  const expired = active(await runner.runPending());
  assert.equal(expired.draft.pages.at(-1)?.status, 'failed');
  assert.equal(expired.budget.timedOutCalls, 1);
  assert.equal(expired.budget.retryableBatches, 1);
  assert.equal(oldSignal?.aborted, true);
  const recovered = active(await runner.runPending());
  assert.equal(recovered.draft.status, 'accounted');
  assert.equal(recovered.budget.callsUsed, 2);
  const old = reply(oldRequest!);
  late.resolve({...old, response: {...old.response, sections: old.response.sections.map(section => ({
    ...section, paragraphs: ['LATE_CANARY must not enter the note.'],
  }))}});
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(runner.preview(), recovered);
  assert.ok(!JSON.stringify(runner.preview()).includes('LATE_CANARY'));
});

test('scope cancellation before dispatch or during an ignored in-flight call prevents later sends', async () => {
  const before = new AbortController();
  before.abort();
  const never = createPdfStudyRunController(input, {
    signal: before.signal, readLiveIdentity: () => input,
    provider: async () => {throw new Error('no dispatch authorized');},
  });
  assert.deepEqual(await never.runPending(), {status: 'cancelled'});
  assert.deepEqual(never.prepareSave(selection), {status: 'blocked', reason: 'cancelled'});

  const scopeCancellation = new AbortController();
  const begun = deferred<{request: PdfStudyRunProviderRequest; signal: AbortSignal}>();
  const late = deferred<ReturnType<typeof reply>>();
  let calls = 0;
  const runner = createPdfStudyRunController(input, {
    signal: scopeCancellation.signal, readLiveIdentity: () => input,
    provider: (request, signal) => {calls++; begun.resolve({request, signal}); return late.promise;},
  });
  const running = runner.runPending();
  const {request, signal} = await begun.promise;
  scopeCancellation.abort();
  assert.equal(signal.aborted, true);
  assert.deepEqual(await running, {status: 'cancelled'});
  late.resolve(reply(request));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(await runner.runPending(), {status: 'cancelled'});
  assert.equal(calls, 1);
});

test('local cancellation before queued dispatch and observed scope change while pending stop the adapter', async () => {
  const local = createPdfStudyRunController(input, {
    readLiveIdentity: () => input,
    provider: async () => {assert.fail('cancelled before queued dispatch');},
  });
  const queued = local.runPending();
  local.cancel();
  assert.deepEqual(await queued, {status: 'cancelled'});

  const begun = deferred<AbortSignal>();
  const hung = deferred<ReturnType<typeof reply>>();
  let live: PdfStudyRunIdentity = input;
  const scoped = createPdfStudyRunController(input, {
    readLiveIdentity: () => live,
    provider: (_request, signal) => {begun.resolve(signal); return hung.promise;},
  });
  const running = scoped.runPending();
  const liveSignal = await begun.promise;
  live = {...input, scope: {...scope, workspaceId: 'moved'}};
  assert.deepEqual(scoped.preview(), {status: 'stale'});
  assert.equal(liveSignal.aborted, true);
  assert.deepEqual(await running, {status: 'stale'});
});

test('per-batch retries and aggregate calls stay capped across repeated runs', async () => {
  const short = {...input, sources: [second], limits: {maxChunks: 1},
    requestLimits: {maxCalls: 4, maxAttemptsPerBatch: 2}};
  const counts = new Map<string, number>();
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => {
      counts.set(request.batchId, (counts.get(request.batchId) ?? 0) + 1);
      return reply(request, 'MAX_TOKENS');
    },
  });
  await runner.runPending();
  for (let iteration = 0; iteration < 5; iteration++) await runner.runPending();
  const result = active(runner.preview());
  assert.deepEqual([...counts.values()], [2, 1, 1]);
  assert.equal(result.budget.callsUsed, 4);
  assert.equal(result.budget.retryableBatches, 0);
  assert.equal(result.budget.cappedBatches.call_limit, 2);
  assert.equal(result.budget.cappedBatches.attempt_limit, 1);
  assert.equal(result.draft.status, 'partial');
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'no_study_content'});
});

test('aggregate byte cap counts UTF-8 serialized adapter requests and preserves a reviewable partial preview', async () => {
  const text = 'සටහන "UTF-8", first page.';
  const source = {...second, pageCount: 2, pages: [
    {pageNumber: 1, text},
    {pageNumber: 2, text: 'Second page must not be uploaded because this run budget is spent.'},
  ]};
  const cap = new TextEncoder().encode(JSON.stringify({
    batchId: '0'.repeat(36), outputLanguage: 'si-LK', chunks: [{chunkId: '0'.repeat(36), text}],
  })).length;
  const short = {...input, sources: [source], limits: {maxChunks: 1}, requestLimits: {maxRequestBytes: cap}};
  let calls = 0;
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async request => {
      calls++;
      assert.equal(new TextEncoder().encode(JSON.stringify(request)).length, cap);
      return reply(request);
    },
  });
  const result = active(await runner.runPending());
  assert.equal(result.generation, 'settled');
  assert.equal(result.draft.status, 'partial');
  assert.equal(result.budget.requestBytesUsed, cap);
  assert.equal(result.budget.cappedBatches.byte_limit, 1);
  assert.equal(result.draft.pages[1].status, 'pending');
  assert.deepEqual(runner.prepareSave(selection), {status: 'blocked', reason: 'acknowledgement_required'});
  assert.equal(runner.acknowledgePartial(result), true);
  assert.equal(runner.prepareSave(selection).status, 'eligible');
  await runner.runPending();
  assert.equal(calls, 1);
});

test('failed attempts consume the same aggregate byte budget and cannot auto retry past it', async () => {
  const cap = new TextEncoder().encode(JSON.stringify({
    batchId: '0'.repeat(36), outputLanguage: 'si-LK',
    chunks: [{chunkId: '0'.repeat(36), text: second.pages[2].text}],
  })).length;
  const short = {...input, sources: [{...second, selectedPages: [3]}], requestLimits: {maxRequestBytes: cap}};
  let calls = 0;
  const runner = createPdfStudyRunController(short, {
    readLiveIdentity: () => short,
    provider: async () => {calls++; throw new Error('test failure');},
  });
  await runner.runPending();
  const result = active(await runner.runPending());
  assert.equal(calls, 1);
  assert.equal(result.budget.requestBytesUsed, cap);
  assert.equal(result.budget.cappedBatches.byte_limit, 1);
  assert.throws(() => createPdfStudyRunController({...short, requestLimits: {deadlineMs: Infinity}}, {
    readLiveIdentity: () => short, provider: async request => reply(request),
  }), /invalid pdf study note request limit/i);
});
