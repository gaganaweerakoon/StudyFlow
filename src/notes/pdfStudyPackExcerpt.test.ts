import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createPdfStudyNotePlan } from './pdfStudyNoteCoverage';
import { buildReviewedPdfStudyExcerpt, createPdfStudyPackCatalog, pdfStudyPackPageKey, REVIEWED_PDF_EXCERPT_MARKER } from './pdfStudyPackExcerpt';
import type { PdfStudyRunInput } from './pdfStudyNoteRun';

const sources: PdfStudyRunInput['sources'] = [{
  sourceId: 'first', sourceVersion: 'first-version', contentSha256: 'a'.repeat(64),
  fileName: 'overlap.pdf', pageCount: 5, selectedPages: [1, 2, 3, 4, 5],
  pages: [
    {pageNumber: 1, textState: 'text', text: '1. What is UNSOLVED?\n2. Why is this another question?'},
    {pageNumber: 2, textState: 'text', text: 'Formula & full steps EXACT_ALPHA\nරසායන විද්‍යාව'},
    {pageNumber: 3, textState: 'scan'},
    {pageNumber: 4, textState: 'blank'},
  ],
}, {
  sourceId: 'second', sourceVersion: 'second-version', contentSha256: 'b'.repeat(64),
  fileName: 'overlap.pdf', pageCount: 2, selectedPages: [2],
  pages: [{pageNumber: 2, textState: 'text', text: 'What does it mean? A worked explanation EXACT_OMEGA'}],
}];
const catalog = createPdfStudyPackCatalog(sources, createPdfStudyNotePlan('run', sources));
const key = pdfStudyPackPageKey;

test('study pack accounts for page exclusion without implying completeness', () => {
  assert.deepEqual([catalog.total, catalog.reviewable.length, catalog.unavailable, catalog.blank, catalog.uninspected], [7, 3, 2, 1, 1]);
  const partial = buildReviewedPdfStudyExcerpt(catalog, 'study', new Map([
    [key('first', 1), 'include'], [key('first', 2), 'include'], [key('second', 2), 'exclude'], [key('first', 3), 'include'],
  ]));
  assert.equal(partial.text, REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 2\n\n' + sources[0].pages[1].text);
  assert.deepEqual([partial.partial, partial.questionLists, partial.excluded, partial.unreviewed], [true, 1, 1, 0]);
  assert.doesNotMatch(partial.text, /UNSOLVED|OMEGA|overlap\.pdf/u);
});

test('faithful extracted-text mode permits question lists in physical document order without adding other pages', () => {
  const decisions = new Map([[key('second', 2), 'include'], [key('first', 1), 'include']] as const);
  const result = buildReviewedPdfStudyExcerpt(catalog, 'transcription', decisions);
  assert.equal(result.text, REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 1\n\n' + sources[0].pages[0].text +
    '\n\n### PDF 2, viewer page 2\n\n' + sources[1].pages[0].text);
  assert.equal(result.questionLists, 0);
  assert.equal(result.unreviewed, 1);
  assert.doesNotMatch(result.text, /ALPHA/u);
  assert.equal(buildReviewedPdfStudyExcerpt(catalog, 'study', new Map()).text, '');
});

test('an inventory does not accept text under a different source digest/version or absent viewer anchor', () => {
  const inventory = createPdfStudyNotePlan('old', sources);
  const result = createPdfStudyPackCatalog([{...sources[0], sourceVersion: 'new'}, sources[1]], inventory);
  assert.deepEqual(result.reviewable.map(page => page.key), [key('second', 2)]);
  assert.equal(result.unavailable, 4);
});

test('preview and clipboard share textarea-compatible LF while source text and selection stay unchanged', () => {
  const raw = 'Alpha\r\n  තාපය\r\n\rBeta  \rGamma';
  const source = {...sources[0], pages: [{pageNumber: 2, textState: 'text' as const, text: raw}]};
  const projection = createPdfStudyPackCatalog([source], createPdfStudyNotePlan('same-unmodified-source', [source]));
  const choice = key(source.sourceId, 2);
  const review = buildReviewedPdfStudyExcerpt(projection, 'transcription', new Map([[choice, 'include']]));
  const expected = REVIEWED_PDF_EXCERPT_MARKER + '\n\n### PDF 1, viewer page 2\n\nAlpha\n  තාපය\n\nBeta  \nGamma';
  assert.equal(review.text, expected);
  assert.equal(review.included[0].key, choice);
  assert.equal(review.included[0].text, raw);
  assert.equal(source.pages[0].text, raw);
  assert.equal(projection.runId, 'same-unmodified-source');
});
