import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  assemblePdfStudyNoteDraft,
  createPdfStudyNotePlan,
  formatPdfStudyNoteMarkdown,
  recordPdfStudyBatchAttempt,
  startPdfStudyNoteRun,
  validatePdfStudyBatchResult,
  type PdfStudyBatch,
  type PdfStudyPageInput,
  type PdfStudySourceInput,
} from './pdfStudyNoteCoverage';

const source = (
  sourceId: string,
  pageCount: number,
  pages: readonly PdfStudyPageInput[],
  selectedPages?: readonly number[],
): PdfStudySourceInput => ({
  sourceId, sourceVersion: `digest-${sourceId}`, fileName: 'රසායන විද්‍යාව.pdf',
  pageCount, pages, ...(selectedPages !== undefined ? { selectedPages } : {}),
});

const fixturePage = (pageNumber: number, prefix: string): PdfStudyPageInput => ({
  pageNumber,
  printedLabel: String(pageNumber + 10),
  text: `${prefix} ${pageNumber}: එන්තැල්පිය සහ ශක්තිය`,
});

const providerResult = (batch: PdfStudyBatch) => ({
  batchId: batch.batchId,
  chunks: batch.chunks.map(({ chunkId }) => ({ chunkId, disposition: 'noted' })),
  sections: batch.chunks.map(({ chunkId, text }) => ({
    kind: 'concept',
    heading: 'මූලික අදහස',
    paragraphs: [text],
    chunkIds: [chunkId],
  })),
});

const verify = (batch: PdfStudyBatch, response: unknown, finishReason: unknown = 'STOP') =>
  validatePdfStudyBatchResult(batch, { finishReason, response });

const exclusionLabel = ({ reason, start, end, pageCount, chunkCount }: import('./pdfStudyNoteCoverage').PdfStudyExclusionRange) =>
  'PDF ' + start.sourceNumber + ' viewer ' + start.pageNumber + ' through ' + end.pageNumber +
  ': ' + reason + '; ' + pageCount + ' pages and ' + chunkCount + ' chunks';

const accept = (run: ReturnType<typeof startPdfStudyNoteRun>, batch: PdfStudyBatch) =>
  recordPdfStudyBatchAttempt(run, { kind: 'returned', finishReason: 'STOP', batchId: batch.batchId, response: providerResult(batch) });

test('69-page first PDF and a second PDF with the same filename both contribute through the last page', () => {
  const sources = [
    source('chapter-lesson', 69, Array.from({ length: 69 }, (_, i) => fixturePage(i + 1, 'lesson'))),
    source('chapter-worksheet', 5, Array.from({ length: 5 }, (_, i) => fixturePage(i + 1, 'worksheet'))),
  ];
  const plan = createPdfStudyNotePlan('scope-run-1', sources, { maxTextBytes: 210, maxChunks: 6 });
  assert(plan.batches.length > 2);
  assert.equal(plan.pages.length, 74);
  assert.equal(new Set(plan.batches.map((b) => b.batchId)).size, plan.batches.length);
  assert.equal(new Set(plan.batches.flatMap((b) => b.chunks.map((c) => c.chunkId))).size, 74);

  for (const batch of plan.batches) {
    assert(batch.textBytes <= 210);
    assert(batch.chunks.length <= 6);
    assert.equal(batch.textBytes, batch.chunks.reduce((sum, c) => sum + Buffer.byteLength(c.text), 0));
    assert.equal(new Set(batch.chunks.map((c) => c.page.sourceId)).size, 1);
  }

  // Provider comes back out of order. Preview remains ordered as selected, with stable per-PDF addresses.
  const draft = assemblePdfStudyNoteDraft([...plan.batches].reverse().reduce(accept, startPdfStudyNoteRun(plan)));
  assert.equal(draft.status, 'accounted');
  assert(draft.pages.every((page) => page.status === 'processed'));
  assert.equal(draft.sections.length, 74);
  const checkpoints = [0, 33, 68, 69, 73];
  assert.deepEqual(checkpoints.map((i) => draft.sections[i].sources[0].pageNumber), [1, 34, 69, 1, 5]);
  assert.deepEqual(checkpoints.map((i) => draft.sections[i].sources[0].sourceId),
    ['chapter-lesson', 'chapter-lesson', 'chapter-lesson', 'chapter-worksheet', 'chapter-worksheet']);
  assert.equal(draft.sections[68].sources[0].printedLabel, '79');
  const markdown = formatPdfStudyNoteMarkdown(draft, {
    title: 'ශක්ති විද්‍යාව', partialNotice: 'අසම්පූර්ණයි', exclusionLabel, sourceLabel: ({ pageNumber, sourceNumber }) => `PDF ${sourceNumber}, පිටුව ${pageNumber}`,
  });
  assert.match(markdown, /^# ශක්ති විද්‍යාව/u);
  assert.match(markdown, /lesson 69.+එන්තැල්පිය/u);
  assert.match(markdown, /worksheet 5.+එන්තැල්පිය/u);
  assert.match(markdown, /PDF 2, පිටුව 5/u);
  assert.doesNotMatch(markdown, /අසම්පූර්ණයි/u);
});

test('source selection and known blank, missing, scan, and no-text pages never disappear', () => {
  const plan = createPdfStudyNotePlan('scope-run-2', [
    source('lesson', 7, [
      fixturePage(1, 'included'),
      { pageNumber: 2, textState: 'scan' },
      { pageNumber: 4, text: '  ' },
      { pageNumber: 5, textState: 'blank' },
      fixturePage(6, 'excluded'),
      { pageNumber: 7, text: 'bad OCR', textState: 'unreadable' },
    ], [1, 2, 3, 4, 5, 7]),
  ]);
  assert.deepEqual(plan.pages.map((item) => item.status), [
    'ready', 'scan_needs_ocr', 'missing', 'unreadable', 'blank', 'not_selected', 'unreadable',
  ]);
  assert.equal(plan.batches.length, 1);
  assert.deepEqual(plan.batches[0].chunks.map(({ page }) => page.pageNumber), [1]);
  const draft = assemblePdfStudyNoteDraft(plan.batches.reduce(accept, startPdfStudyNoteRun(plan)));
  assert.equal(draft.status, 'partial');
  const markdown = formatPdfStudyNoteMarkdown(draft, {
    title: 'Lesson', partialNotice: 'Some pages are not covered', exclusionLabel, sourceLabel: (ref) => `p. ${ref.pageNumber}`,
  });
  assert.match(markdown, /^# Lesson\n\n> Some pages are not covered/m);
  assert.doesNotMatch(markdown, /excluded|bad OCR/);
});

test('long pages are split on grapheme boundaries under the byte cap without clipping', () => {
  const syllable = 'ක්‍ෂී';
  const text = syllable.repeat(14);
  const maxTextBytes = Buffer.byteLength(syllable) + 1;
  const plan = createPdfStudyNotePlan('graphemes', [source('a', 1, [{ pageNumber: 1, text }])], {
    maxTextBytes,
    maxChunks: 1,
  });
  const chunks = plan.batches.flatMap((batch) => batch.chunks);
  assert.equal(chunks.length, 14);
  assert(chunks.every((chunk) => chunk.text === syllable && chunk.bytes <= maxTextBytes));
  assert.equal(chunks.map((item) => item.text).join(''), text);

  const unfinished = accept(startPdfStudyNoteRun(plan), plan.batches[0]);
  assert.equal(assemblePdfStudyNoteDraft(unfinished).pages[0].status, 'partially_processed');
  assert.equal(assemblePdfStudyNoteDraft(unfinished).status, 'partial');
  const complete = plan.batches.slice(1).reduce(accept, unfinished);
  assert.equal(assemblePdfStudyNoteDraft(complete).status, 'accounted');

  const oversized = createPdfStudyNotePlan('oversized-grapheme', [source('a', 1, [{ pageNumber: 1, text }])], {
    maxTextBytes: 1,
  });
  assert.equal(oversized.pages[0].status, 'oversized');
  assert.equal(oversized.batches.length, 0);
});

test('clip and failure remain retryable; accepted results never appear twice', () => {
  const plan = createPdfStudyNotePlan('retry', [
    source('a', 2, [fixturePage(1, 'a'), fixturePage(2, 'a')]),
    source('b', 1, [fixturePage(1, 'b')]),
  ], { maxChunks: 1 });
  const [first, second, third] = plan.batches;
  let run = accept(startPdfStudyNoteRun(plan), first);
  run = recordPdfStudyBatchAttempt(run, { kind: 'clipped', batchId: second.batchId });
  run = recordPdfStudyBatchAttempt(run, { kind: 'failed', batchId: third.batchId });
  assert.equal(assemblePdfStudyNoteDraft(run).status, 'partial');
  assert.deepEqual(assemblePdfStudyNoteDraft(run).pages.map((p) => p.status), ['processed', 'clipped', 'failed']);
  assert.equal(assemblePdfStudyNoteDraft(run).sections.length, 1);
  run = accept(accept(run, third), second);
  assert.equal(assemblePdfStudyNoteDraft(run).status, 'accounted');
  assert.equal(assemblePdfStudyNoteDraft(run).sections.length, 3);
  assert.strictEqual(accept(run, second), run);
  assert.strictEqual(recordPdfStudyBatchAttempt(run, { kind: 'failed', batchId: first.batchId }), run);
});

test('a cleanly finished but incomplete model response is rejected, then retry can fill the missing batch', () => {
  const plan = createPdfStudyNotePlan('clean-truncation', [source('a', 3, [
    fixturePage(1, 'a'), fixturePage(2, 'a'), fixturePage(3, 'a'),
  ])]);
  const batch = plan.batches[0];
  const full = providerResult(batch);
  const clipped = { ...full, chunks: full.chunks.slice(0, 1), sections: full.sections.slice(0, 1) };
  const run = recordPdfStudyBatchAttempt(startPdfStudyNoteRun(plan), { kind: 'returned', finishReason: 'STOP', batchId: batch.batchId, response: clipped });
  assert.deepEqual(run.outcomes[batch.batchId], { kind: 'rejected', reason: 'missing_coverage' });
  assert.equal(assemblePdfStudyNoteDraft(run).status, 'partial');
  assert.equal(assemblePdfStudyNoteDraft(run).sections.length, 0);
  assert.equal(assemblePdfStudyNoteDraft(accept(run, batch)).status, 'accounted');
});

test('duplicate, foreign, and inconsistent coverage never yields a validated section', () => {
  const plan = createPdfStudyNotePlan('bad-refs', [source('a', 2, [fixturePage(1, 'a'), fixturePage(2, 'a')])]);
  const batch = plan.batches[0];
  const result = providerResult(batch);
  assert.deepEqual(verify(batch, { ...result, chunks: [result.chunks[0], result.chunks[0]] }),
    { ok: false, reason: 'duplicate_coverage' });
  assert.deepEqual(verify(batch, { ...result, chunks: [result.chunks[0], { chunkId: 'from a different batch', disposition: 'noted' }] }),
    { ok: false, reason: 'foreign_chunk' });
  assert.deepEqual(verify(batch, { ...result, sections: result.sections.slice(0, 1) }),
    { ok: false, reason: 'inconsistent_section_refs' });
  assert.deepEqual(verify(batch, {
    ...result,
    chunks: result.chunks.map((chunk) => ({ ...chunk, disposition: 'excluded', reason: 'question_only' })),
  }), { ok: false, reason: 'inconsistent_section_refs' });
  assert.deepEqual(verify(batch, {
    ...result,
    sections: [{ ...result.sections[0], chunkIds: ['invented'] }, result.sections[1]],
  }), { ok: false, reason: 'foreign_chunk' });
});

test('a worksheet-only chunk can be covered without copying its questions', () => {
  const plan = createPdfStudyNotePlan('worksheet-only', [source('a', 1, [
    { pageNumber: 1, text: '1. පීඩනය යනු කුමක්ද?\n2. ශක්තිය යනු කුමක්ද?' },
  ])]);
  const batch = plan.batches[0];
  const result = providerResult(batch);
  assert.deepEqual(verify(batch, result), { ok: false, reason: 'invalid_section' });
  assert.deepEqual(verify(batch, {
    ...result, sections: [{ ...result.sections[0], kind: 'practice_question' }],
  }), { ok: false, reason: 'invalid_section' });

  const noContentRun = recordPdfStudyBatchAttempt(startPdfStudyNoteRun(plan), {
    kind: 'returned',
    finishReason: 'STOP',
    batchId: batch.batchId,
    response: {
      ...result,
      chunks: [{ chunkId: batch.chunks[0].chunkId, disposition: 'excluded', reason: 'question_only' }],
      sections: [],
    },
  });
  const draft = assemblePdfStudyNoteDraft(noContentRun);
  assert.equal(draft.status, 'no_note_generated');
  assert.equal(draft.pages[0].status, 'excluded');
  assert.equal(draft.sections.length, 0);
});

test('worked examples require steps and conclusion; Markdown rendering does not create model-supplied links or HTML', () => {
  const plan = createPdfStudyNotePlan('worked', [source('a', 1, [fixturePage(1, 'a')])]);
  const batch = plan.batches[0];
  const result = providerResult(batch);
  const sample = {
    kind: 'worked_example', heading: 'ගණනය',
    setup: 'm = 2 kg, a = 3 m/s²', steps: ['F = ma', 'F = 2 × 3'],
    conclusion: 'F = 6 N.',
    chunkIds: [batch.chunks[0].chunkId],
  };
  assert.deepEqual(verify(batch, {
    ...result, sections: [{ ...sample, conclusion: undefined }],
  }), { ok: false, reason: 'invalid_section' });
  const run = recordPdfStudyBatchAttempt(startPdfStudyNoteRun(plan), {
    kind: 'returned', finishReason: 'STOP', batchId: batch.batchId,
    response: {
      ...result, sections: [sample, { ...result.sections[0], paragraphs: [
        '<img src=x onerror=alert(1)> ![image](https://example.com/a.svg)',
        'Visit https://example.com and www.example.com or email untrusted@example.com.',
      ] }],
    },
  });
  const draft = assemblePdfStudyNoteDraft(run);
  assert.equal(draft.status, 'accounted');
  assert.equal(draft.sections[0].kind, 'worked_example');
  const markdown = formatPdfStudyNoteMarkdown(draft, {
    title: 'උදාහරණය', partialNotice: 'Partial', exclusionLabel, sourceLabel: (ref) => `PDF ${ref.sourceNumber}, viewer page ${ref.pageNumber}`,
  });
  const html = renderToStaticMarkup(React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], children: markdown }));
  assert.match(html, /<h1>උදාහරණය<\/h1>/u);
  assert.match(html, /<h2>ගණනය<\/h2>/u);
  assert.match(html, /F = 6 N\./u);
  assert.match(html, /PDF 1, viewer page 1/u);
  assert.doesNotMatch(html, /<a\b|<img\b|onerror="/iu);
  assert.match(html, /https:\/\/example.com/u);
});

test('unselected sources, invalid metadata, and stale run responses fail safely', () => {
  const input = source('a', 1, [fixturePage(1, 'a')]);
  assert.throws(() => createPdfStudyNotePlan('dupe', [input, input]), /Duplicate PDF source ID/);
  assert.throws(() => createPdfStudyNotePlan('duplicate pages', [{ ...input, pages: [...input.pages, ...input.pages] }]), /Duplicate PDF viewer page/);
  assert.throws(() => createPdfStudyNotePlan('bad selection', [{ ...input, selectedPages: [2] }]), /Invalid selected PDF page/);
  assert.throws(() => createPdfStudyNotePlan('bad cap', [input], { maxChunks: 500 }), /Invalid batch chunk limit/);
  const none = startPdfStudyNoteRun(createPdfStudyNotePlan('none', [{ ...input, selectedPages: [] }]));
  assert.equal(assemblePdfStudyNoteDraft(none).status, 'no_selection');
  assert.equal(none.plan.batches.length, 0);

  const before = createPdfStudyNotePlan('old run', [input]).batches[0];
  const newer = createPdfStudyNotePlan('new run', [{ ...input, sourceVersion: 'changed-bytes' }]).batches[0];
  assert.deepEqual(verify(newer, providerResult(before)), { ok: false, reason: 'wrong_batch' });
});

test('syntactically valid response cannot pass without explicit provider STOP', () => {
  const plan = createPdfStudyNotePlan('provider-terminal', [source('a', 1, [fixturePage(1, 'a')])]);
  const batch = plan.batches[0];
  const completeJson = providerResult(batch);
  for (const finishReason of [undefined, null, '', 'stop', 'MAX_TOKENS', 'SAFETY', 'UNKNOWN_FUTURE_REASON']) {
    assert.deepEqual(validatePdfStudyBatchResult(batch, { finishReason, response: completeJson }),
      { ok: false, reason: 'nonterminal_finish' });
  }

  const run = startPdfStudyNoteRun(plan);
  const blocked = recordPdfStudyBatchAttempt(run, {
    kind: 'returned', batchId: batch.batchId, finishReason: undefined, response: completeJson,
  });
  assert.deepEqual(blocked.outcomes[batch.batchId], { kind: 'rejected', reason: 'nonterminal_finish' });
  assert.equal(assemblePdfStudyNoteDraft(blocked).status, 'partial');

  const clipped = recordPdfStudyBatchAttempt(blocked, {
    kind: 'returned', batchId: batch.batchId, finishReason: 'MAX_TOKENS', response: completeJson,
  });
  assert.deepEqual(clipped.outcomes[batch.batchId], { kind: 'clipped' });
  assert.equal(assemblePdfStudyNoteDraft(clipped).sections.length, 0);
  assert.equal(assemblePdfStudyNoteDraft(accept(clipped, batch)).status, 'accounted');
});

test('explicit exclusions must have a supported reason, and blanket exclusions are visibly not an unqualified note', () => {
  const plan = createPdfStudyNotePlan('excluded', [
    source('first', 4, [1, 2, 3, 4].map((n) => fixturePage(n, 'a'))),
    source('second', 2, [1, 2].map((n) => fixturePage(n, 'b'))),
  ]);
  const first = plan.batches[0];
  const second = plan.batches[1];
  const firstResult = providerResult(first);
  const excludedFirst = {
    ...firstResult,
    chunks: firstResult.chunks.map((chunk, index) => index === 0 ? chunk : {
      chunkId: chunk.chunkId, disposition: 'excluded', reason: index === 3 ? 'index_or_navigation' : 'question_only',
    }),
    sections: firstResult.sections.slice(0, 1),
  };

  assert.deepEqual(verify(first, {
    ...excludedFirst,
    chunks: [excludedFirst.chunks[0], { chunkId: first.chunks[1].chunkId, disposition: 'excluded' },
      ...excludedFirst.chunks.slice(2)],
  }), { ok: false, reason: 'invalid_exclusion_reason' });
  assert.deepEqual(verify(first, {
    ...excludedFirst,
    chunks: [excludedFirst.chunks[0], { ...excludedFirst.chunks[1], reason: 'not relevant' },
      ...excludedFirst.chunks.slice(2)],
  }), { ok: false, reason: 'invalid_exclusion_reason' });

  const secondResult = {
    ...providerResult(second),
    chunks: second.chunks.map(({ chunkId }) => ({ chunkId, disposition: 'excluded', reason: 'administrative' })),
    sections: [],
  };
  const run = recordPdfStudyBatchAttempt(recordPdfStudyBatchAttempt(startPdfStudyNoteRun(plan), {
    kind: 'returned', finishReason: 'STOP', batchId: first.batchId, response: excludedFirst,
  }), { kind: 'returned', finishReason: 'STOP', batchId: second.batchId, response: secondResult });
  const draft = assemblePdfStudyNoteDraft(run);
  assert.equal(draft.status, 'accounted_with_exclusions');
  assert.equal(draft.selectedPageCount, 6);
  assert.equal(draft.accountedPageCount, 6);
  assert.equal(draft.sections.length, 1);
  assert.equal(draft.exclusions.pageCount, 5);
  assert.equal(draft.exclusions.chunkCount, 5);
  assert.deepEqual(draft.exclusions.ranges.map(({ reason, start, end, pageCount, chunkCount }) =>
    [reason, start.sourceId, start.pageNumber, end.pageNumber, pageCount, chunkCount]), [
    ['question_only', 'first', 2, 3, 2, 2],
    ['index_or_navigation', 'first', 4, 4, 1, 1],
    ['administrative', 'second', 1, 2, 2, 2],
  ]);
  const report = formatPdfStudyNoteMarkdown(draft, {
    title: 'Preview', partialNotice: 'Partial', exclusionLabel, sourceLabel: ({ fileName }) => fileName,
  });
  assert.match(report, /viewer 2 through 3: question\\_only; 2 pages and 2 chunks/u);
  assert.match(report, /PDF 2 viewer 1 through 2: administrative; 2 pages and 2 chunks/u);
});

test('uncertain exclusion is partial even with a valid STOP and a correctly cited section', () => {
  const plan = createPdfStudyNotePlan('uncertain', [source('a', 2, [fixturePage(1, 'fact'), fixturePage(2, 'unclear')])]);
  const batch = plan.batches[0];
  const original = providerResult(batch);
  const run = recordPdfStudyBatchAttempt(startPdfStudyNoteRun(plan), {
    kind: 'returned', finishReason: 'STOP', batchId: batch.batchId,
    response: {
      ...original,
      chunks: [original.chunks[0], { chunkId: batch.chunks[1].chunkId, disposition: 'excluded', reason: 'uncertain' }],
      sections: original.sections.slice(0, 1),
    },
  });
  const draft = assemblePdfStudyNoteDraft(run);
  assert.equal(draft.status, 'partial');
  assert.equal(draft.accountedPageCount, 1);
  assert.equal(draft.pages[1].status, 'uncertain');
  assert.deepEqual(draft.exclusions.ranges.map(({ reason, start, chunkCount }) => [reason, start.pageNumber, chunkCount]),
    [['uncertain', 2, 1]]);
  const report = formatPdfStudyNoteMarkdown(draft, {
    title: 'Preview', partialNotice: 'Partial', exclusionLabel, sourceLabel: ({ fileName }) => fileName,
  });
  assert.match(report, /> Partial/u);
  assert.match(report, /viewer 2 through 2: uncertain; 1 pages and 1 chunks/u);
});

test('copied question lists cannot be disguised as structurally nonempty worked examples', () => {
  const plan = createPdfStudyNotePlan('copied-questions', [source('a', 1, [fixturePage(1, 'worksheet')])]);
  const batch = plan.batches[0];
  const original = providerResult(batch);
  const mixed = {
    kind: 'worked_example',
    heading: 'අභ්‍යාස',
    setup: '1. පීඩනය යනු කුමක්ද?\n2. ශක්තිය යනු කුමක්ද?',
    steps: ['[Step 1]', 'TBD'],
    conclusion: '[Answer here]',
    chunkIds: [batch.chunks[0].chunkId],
  };
  const responses = [
    mixed,
    { ...mixed, steps: ['F = ma'], conclusion: 'F = 6 N' },
    { ...mixed, setup: '1. First unanswered question? 2. Second unanswered question?', steps: ['F = ma'], conclusion: 'F = 6 N' },
    { ...mixed, setup: 'Find the force when mass and acceleration are known.', conclusion: 'F = 6 N' },
    { ...mixed, setup: 'Find the force when mass and acceleration are known.', steps: ['F = ma'], conclusion: '…' },
  ];
  for (const section of responses) {
    assert.deepEqual(verify(batch, { ...original, sections: [section] }), { ok: false, reason: 'invalid_section' });
  }
});
