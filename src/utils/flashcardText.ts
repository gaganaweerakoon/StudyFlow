export type TextFlashcard = { front: string; back: string; hint?: string };
type ImportFormat = 'studyflow' | 'legacy';
export type FlashcardTextReview = {
  format: ImportFormat;
  cards: TextFlashcard[];
  skipped: number;
  notices: string[];
  error?: string;
};

const MARKER = '#studyflow-flashcards:1';
export const MAX_FLASHCARD_TEXT_BYTES = 2 * 1024 * 1024;
export const MAX_FLASHCARD_TEXT_CARDS = 5000;
const invalidControl = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

function invalidText(value: string) {
  // Reject unpaired UTF-16 before encoding; TextEncoder would silently replace it.
  return invalidControl.test(value) || /[\uD800-\uDFFF]/u.test(value);
}

function lineEnd(raw: string, from: number) {
  let at = from;
  while (at < raw.length && raw[at] !== '\r' && raw[at] !== '\n') at++;
  return at;
}

function afterLine(raw: string, at: number) {
  return at + (raw[at] === '\r' && raw[at + 1] === '\n' ? 2 : 1);
}

type RecordRead = { cells: string[]; next: number; lines: number } | { error: string };
function readRecord(raw: string, start: number, divider: ',' | '\t', owned: boolean): RecordRead {
  const cells: string[] = [];
  let value = '', quoted = false, closed = false, lines = 0;
  const finish = () => {
    if (owned && !closed) return false;
    cells.push(owned ? value : value.trim());
    return true;
  };
  for (let at = start; at < raw.length; at++) {
    const char = raw[at];
    if (quoted) {
      if (char === '"') {
        if (raw[at+1] === '"') { value += '"'; at++; }
        else { quoted = false; closed = true; }
      } else if (char === '\r' || char === '\n') {
        const next = afterLine(raw,at);
        value += raw.slice(at,next);
        at = next - 1;
        lines++;
      } else value += char;
      continue;
    }
    if (char === divider || char === '\r' || char === '\n') {
      if (!finish()) return { error:'StudyFlow TSV requires every field to be quoted.' };
      if (char !== divider) return { cells, next:afterLine(raw,at), lines:lines+1 };
      value = '';
      closed = false;
      continue;
    }
    if (closed) {
      if (!owned && char === ' ') continue;
      return { error:'Unexpected text after a quoted field.' };
    }
    if (char === '"' && (value === '' || (!owned && /^ *$/.test(value)))) {
      value = '';
      quoted = true;
    } else {
      if (owned) return { error:'StudyFlow TSV requires every field to be quoted.' };
      value += char;
    }
  }
  if (quoted) return { error:'A quoted field is not closed.' };
  if (!finish()) return { error:'StudyFlow TSV requires every field to be quoted.' };
  return { cells, next:raw.length, lines };
}

const textColumnError = 'Unsupported flashcard columns. Use Front, Back and optional Hint, in that order.';
const extraColumnError = 'This Anki export declares extra metadata columns. Export front, back and optional hint as plain text.';

const columnLabels = (columns: string[]) => columns.map(value => {
  const label = value.trim().toLowerCase();
  return label === 'question' ? 'front' : label === 'answer' ? 'back' : label;
});

function declaredTextColumns(labels: readonly string[]): 2 | 3 | undefined {
  if (labels[0] !== 'front' || labels[1] !== 'back') return;
  if (labels.length === 2) return 2;
  if (labels.length === 3 && labels[2] === 'hint') return 3;
}

function looksLikeTextHeader(labels: readonly string[]): boolean {
  // Keep legacy headerless positional rows. A first row naming both sides,
  // or naming one side and a second recognized column, is a header, not a card.
  return (labels.includes('front') || labels.includes('back')) &&
    labels.filter(label => /^(front|back|hint|tags?|deck|notetype|guid)$/.test(label)).length >= 2;
}

export function parseFlashcardText(rawText: string): FlashcardTextReview {
  const raw = rawText.replace(/^\uFEFF/,'');
  const firstEnd = lineEnd(raw,0);
  const first = raw.slice(0,firstEnd);
  const owned = first.startsWith('#studyflow-flashcards:');
  const format = owned ? 'studyflow' : 'legacy';
  const empty = {format,cards:[],skipped:0,notices:[]} satisfies FlashcardTextReview;
  const fail = (error: string):FlashcardTextReview => ({...empty,error});
  if (raw.length > MAX_FLASHCARD_TEXT_BYTES || new TextEncoder().encode(raw).length > MAX_FLASHCARD_TEXT_BYTES) {
    return fail('This text exceeds the 2 MiB flashcard import limit.');
  }
  if (/^PK\x03\x04/.test(raw)) return fail('Anki decks (.apkg) are not text. Export TSV or CSV first.');
  if (invalidText(raw)) return fail('This file contains unsupported text characters. Use UTF-8 plain text.');
  if (owned && first !== MARKER) return fail('This StudyFlow TSV version is not supported.');

  const cards: TextFlashcard[] = [];
  let divider: ',' | '\t' | undefined = owned ? '\t' : undefined;
  let namedColumns: 2 | 3 | undefined;
  let readLegacyHeader = false;
  let index = owned && firstEnd < raw.length ? afterLine(raw,firstEnd) : owned ? raw.length : 0;
  let line = owned ? 2 : 1;
  let records = 0, skipped = 0, hasMetadata = false;
  const skipExamples: number[] = [];
  while (index < raw.length) {
    // Only a record boundary can start a comment/directive; hash text within
    // a quoted field/newline (or a legacy hash front with a separator) is data.
    let lead=index;
    while (raw[lead] === ' ') lead++;
    if (raw[lead] === '#' || raw[lead] === '\r' || raw[lead] === '\n') {
      const end = lineEnd(raw,index);
      const physical = raw.slice(index,end);
      if (!physical.trim()) {
        index=afterLine(raw,end); line++; continue;
      }
      if (!owned && raw[lead] === '#') {
        if (/^\s*#studyflow-flashcards:/i.test(physical))
          return fail('The StudyFlow TSV version marker must be the first line of the file.');
        const meta = records === 0
          ? physical.match(/^\s*#(separator|html|notetype|deck|tags|columns|(?:tags|deck|notetype|guid) column):[ ]*(.*)$/i)
          : null;
        const kind = meta?.[1].toLowerCase();
        const declaration = meta?.[2];
        const isDirective = Boolean(kind && (kind === 'columns' || !declaration?.includes('\t')));
        if (isDirective && kind) {
          hasMetadata=true;
          if (kind.endsWith(' column')) return fail(extraColumnError);
          if (kind === 'columns') {
            if (!declaration) return fail(textColumnError);
            const delimiter: ',' | '\t' = divider ?? (declaration.includes('\t') ? '\t' : ',');
            const heading = readRecord(declaration,0,delimiter,false);
            if ('error' in heading) return fail(textColumnError);
            const labels = columnLabels(heading.cells);
            if (labels.some(label => /^(tags?|deck|notetype|guid)$/.test(label))) return fail(extraColumnError);
            const width = declaredTextColumns(labels);
            if (!width || (namedColumns && namedColumns !== width)) return fail(textColumnError);
            namedColumns = width;
            divider = delimiter;
          }
          if (kind === 'separator') {
            const name = declaration?.trim().toLowerCase();
            if (name !== 'tab' && name !== 'comma') return fail('Only tab- or comma-separated text is supported.');
            const declared = name === 'tab' ? '\t' : ',';
            if (divider && divider !== declared) return fail('This file declares conflicting separators.');
            divider=declared;
          }
          index=afterLine(raw,end); line++; continue;
        }
        if (!physical.includes('\t') && !physical.includes(',')) {
          index=afterLine(raw,end); line++; continue;
        }
      }
    }

    const previousLine = line;
    let record: RecordRead;
    if (!divider) {
      const tsv = readRecord(raw,index,'\t',false);
      // A tab inside a quoted CSV field does not select TSV.
      if (!('error' in tsv) && tsv.cells.length >= 2) {
        divider = '\t';
        record = tsv;
      } else {
        record = readRecord(raw,index,',',false);
        if (!('error' in record) && record.cells.length >= 2) divider = ',';
      }
    } else record=readRecord(raw,index,divider,owned);
    if ('error' in record) return fail(`Line ${line}: ${record.error}`);
    const { cells:[front,back,hint], cells, next, lines } = record;
    index=next;
    line+=lines;
    if (++records > MAX_FLASHCARD_TEXT_CARDS + (owned ? 0 : 1))
      return fail('This file exceeds the 5,000 flashcard row limit.');
    // The owned format has no column heading; Front/Back is valid card text.
    if (!owned && !readLegacyHeader && cards.length === 0) {
      const labels = columnLabels(cells);
      if (looksLikeTextHeader(labels)) {
        const width = declaredTextColumns(labels);
        if (!width || (namedColumns && namedColumns !== width)) return fail(textColumnError);
        namedColumns = width;
        readLegacyHeader = true;
        continue;
      }
    }
    if (!owned && namedColumns && cells.length > namedColumns)
      return fail(`Line ${previousLine}: the row has fields outside the named flashcard columns.`);
    if (!front?.trim() || !back?.trim() || cells.length < 2 || cells.length > 3) {
      if (owned) return fail(`Line ${previousLine}: each StudyFlow card needs a front, back and optional hint.`);
      skipped++;
      if(skipExamples.length < 5) skipExamples.push(previousLine);
      continue;
    }
    const hasHint = owned ? cells.length === 3 : Boolean(hint);
    cards.push({ front, back, ...(hasHint ? { hint } : {}) });
    if(cards.length > MAX_FLASHCARD_TEXT_CARDS) return fail('This file has more than 5,000 flashcards.');
  }
  const notices = [
    ...(hasMetadata ? ['Only card text is imported. Anki formatting, tags, deck metadata and scheduling are not transferred.'] : []),
    ...(skipped ? [`Skipped ${skipped} incomplete or unsupported row${skipped === 1 ? '' : 's'} (line${skipExamples.length === 1 ? '' : 's'} ${skipExamples.join(', ')}${skipped > skipExamples.length ? ', …' : ''}).`] : []),
  ];
  return {format,cards,skipped,notices,...(!cards.length && rawText.trim() ? {error:'No complete flashcards were found.'} : {})};
}

export function exportStudyFlowFlashcardsTsv(cards: readonly TextFlashcard[]): string {
  if (!cards.length || cards.length > MAX_FLASHCARD_TEXT_CARDS) throw new Error('Export between 1 and 5,000 flashcards.');
  const quote = (value: string) => {
    if (invalidText(value)) throw new Error('A card contains unsupported text characters.');
    return '"' + value.replace(/"/g,'""') + '"';
  };
  const rows = cards.map(({front,back,hint}) => {
    if (!front.trim() || !back.trim()) throw new Error('A card is missing its front or back.');
    return (hint === undefined ? [front,back] : [front,back,hint]).map(quote).join('\t');
  });
  const text = MARKER + '\n' + rows.join('\n') + '\n';
  if (text.length > MAX_FLASHCARD_TEXT_BYTES || new TextEncoder().encode(text).length > MAX_FLASHCARD_TEXT_BYTES)
    throw new Error('This deck exceeds the 2 MiB StudyFlow export limit.');
  return text;
}
