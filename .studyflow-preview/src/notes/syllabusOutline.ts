import type { PdfTextRun } from './pdfMarkdown';
import type { SyllabusMarkdownPage } from './syllabusMarkdown';

interface OutlineRow { code: string; title: string }

export function collectNumberedSyllabusRows(items: PdfTextRun[], width: number, height: number): OutlineRow[] {
  const positioned = items.flatMap(item => {
    if (!item.str?.trim() || !item.transform || item.transform.length < 6) return [];
    const [, , , , x, y] = item.transform;
    return [{ x, y, text: item.str.trim(), height: item.height ?? 10 }];
  });
  const anchors = positioned.flatMap(run => {
    const match = /^(\d{1,2})[.']([1-9]\d?)$/u.exec(run.text);
    return match && run.x > width * 0.13 && run.x < width * 0.27 && run.y > height * 0.07
      ? [{ ...run, code: Number(match[1]) + '.' + Number(match[2]) }] : [];
  }).sort((left, right) => right.y - left.y);
  return anchors.map((anchor, index) => {
    let previousY = anchor.y;
    const lines: string[] = [];
    const nearby = positioned.filter(run => run.y < anchor.y - 1 &&
      run.y > (anchors[index + 1]?.y ?? 0) + 1 && Math.abs(run.x - anchor.x) < width * 0.013)
      .sort((left, right) => right.y - left.y || left.x - right.x);
    for (const run of nearby) {
      if (previousY - run.y > Math.max(12, anchor.height * (lines.length ? 2.25 : 3.4)) ||
          /^(?:\d+[.']\d+|[·•§|])/u.test(run.text)) break;
      lines.push(run.text);
      previousY = run.y;
    }
    return { code: anchor.code, title: lines.join(' ').normalize('NFC') };
  });
}

/**
 * Compact only documents with a discrete, numbered unit table and a complete
 * sequence of numbered body rows. Ambiguous or incomplete grids use full text.
 */
export function compactNumberedSyllabus(pages: SyllabusMarkdownPage[]) {
  const index = pages.findIndex(page => readUnitTable(page.markdown).length >= 4);
  if (index < 0) return;
  const units = readUnitTable(pages[index].markdown);
  if (units.some((unit, index) => unit.number !== index + 1 || unit.label !== units[0].label)) return;

  const body = pages.slice(index + 1);
  const rows = new Map<string, { title: string; page: number }>();
  for (const page of body) {
    for (const row of page.numberedRows ?? []) {
      if (rows.has(row.code)) return;
      rows.set(row.code, { title: row.title, page: page.number });
    }
  }
  if (!rows.size) return;
  const sourceFallback = new Set([...rows.values()].filter(row => !row.title).map(row => row.page));
  if (sourceFallback.size > Math.ceil(body.length / 10)) return;
  const byUnit = units.map(unit => [...rows.entries()].filter(([code]) => Number(code.split('.')[0]) === unit.number)
    .sort(([a], [b]) => Number(a.split('.')[1]) - Number(b.split('.')[1])));
  if (byUnit.reduce((count, group) => count + group.length, 0) !== rows.size ||
      byUnit.some(group => !group.length || group.some(([code], index) => Number(code.split('.')[1]) !== index + 1))) return;

  const outline = byUnit.map((group, index) => {
    const unit = units[index];
    return [
      '## ' + unit.number + '. ' + unit.title,
      ...group.map(([code, row]) => '- ' + code + ' ' + (row.title || '(Read the numbered row in the full source page below.)') + ' [PDF page ' + row.page + ']'),
    ].join('\n');
  }).join('\n\n');
  const firstBodyPage = Math.min(...[...rows.values()].map(row => row.page));
  const overview = body.filter(page => page.number < firstBodyPage || sourceFallback.has(page.number)).map(page =>
    '<!-- PDF page ' + page.number + ' -->\n\n' + page.markdown).join('\n\n');
  return { markdown: [outline, overview].filter(Boolean).join('\n\n'), codes: [...rows.keys()], units };
}

function readUnitTable(text: string) {
  return [...text.matchAll(/^\|\s*(\d{1,2})\s+([^|]+?)\s*\|\s*[-–—]\s*\|\s*([^|]+?)\s*\|\s*\d+\s*\|\s*$/gmu)]
    .map(match => ({ number: Number(match[1]), label: match[2], title: match[3] }));
}
