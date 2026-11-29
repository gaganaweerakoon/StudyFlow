import assert from 'node:assert/strict';
import test from 'node:test';
import { collectNumberedSyllabusRows, compactNumberedSyllabus } from './syllabusOutline';

test('reads numbered rows using text positions and leaves a neighboring column out', () => {
  const run = (str: string, x: number, y: number) => ({ str, transform: [10, 0, 0, 10, x, y], height: 10 });
  const rows = collectNumberedSyllabusRows([
    run('1.1', 160, 500), run('பாடம் ஒன்று', 162, 488), run('Other column', 300, 488),
    run('1.2', 160, 450), run('பாடம் இரண்டு', 161, 438),
  ], 840, 600);
  assert.deepEqual(rows, [
    { code: '1.1', title: 'பாடம் ஒன்று' },
    { code: '1.2', title: 'பாடம் இரண்டு' },
  ]);
});

test('compacts explicit complete unit grids and falls back on gaps or duplicate rows', () => {
  const outline = {
    number: 1, needsRecovery: false,
    markdown: '| 01 単元 | - | 会話 | 2 |\n| 02 単元 | - | 読解 | 2 |\n| 03 単元 | - | 文法 | 2 |\n| 04 単元 | - | 作文 | 2 |',
  };
  const body = { number: 2, needsRecovery: false, markdown: 'Long body that is not needed for the heading preview.',
    numberedRows: [1, 2, 3, 4].map(unit => ({ code: unit + '.1', title: '練習 ' + unit })) };
  const result = compactNumberedSyllabus([outline, body]);
  assert.ok(result);
  assert.deepEqual(result.codes, ['1.1', '2.1', '3.1', '4.1']);
  assert.match(result.markdown, /## 1\. 会話\n- 1\.1 練習 1 \[PDF page 2\]/u);
  assert.equal(compactNumberedSyllabus([outline, { ...body, numberedRows: body.numberedRows.slice(1) }]), undefined);
  assert.equal(compactNumberedSyllabus([outline, body, { ...body, number: 3 }]), undefined);
});
