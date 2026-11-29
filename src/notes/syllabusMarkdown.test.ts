import assert from 'node:assert/strict';
import test from 'node:test';
import { hasBrokenPdfText, syllabusMarkdownBatches } from './syllabusMarkdown';

test('retains valid Unicode and catches sample legacy encodings, mojibake, and missing glyphs', () => {
  assert.equal(hasBrokenPdfText('මුල් ඒකකය', 'FM Abhaya'), false);
  assert.equal(hasBrokenPdfText('第1課 · Présentation'), false);
  assert.equal(hasBrokenPdfText('الوحدة الأولى · مبادئ الفيزياء'), false);
  assert.equal(hasBrokenPdfText('mSvklyd', 'ABCDEF+FMAbhaya'), true);
  assert.equal(hasBrokenPdfText('fyan¾pl%h'), true);
  assert.equal(hasBrokenPdfText('Word \uFFFD'), true);
  assert.equal(hasBrokenPdfText('Ã©cole Ã¨ve â€™'), true);
});

test('batches page-labelled Markdown within the input budget, including long pages', () => {
  const longPage = 'භාෂාව '.repeat(30);
  const pages = [{ number: 1, markdown: '導入', needsRecovery: false },
    { number: 2, markdown: longPage, needsRecovery: false }];
  const batches = syllabusMarkdownBatches(pages, 72);
  assert.ok(batches.length < 12);
  assert.ok(batches.every(batch => batch.markdown.length <= 72));
  assert.match(batches[0].markdown, /PDF page 1[\s\S]*導入/);
  assert.ok(batches.filter(batch => batch.pages.includes(2)).every(batch => batch.markdown.includes('PDF page 2')));
});
