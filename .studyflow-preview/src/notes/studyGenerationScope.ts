/** Local text-scope planning for Notes → quiz/flashcards. No provider, UI, or storage. */
export const MAX_STUDY_GENERATION_SOURCE_CHARACTERS = 28_000;

export interface StudyGenerationPageInput {
  /** Trusted 1-based PDF viewer position, not inferred from a Markdown heading. */
  readonly viewerPage: number;
  readonly text?: string;
  readonly hasText?: boolean;
  readonly unreliableText?: boolean;
  readonly ocrComplete?: boolean;
  /** Only a trusted viewer extraction should claim a known blank. */
  readonly unavailable?: 'blank' | 'scan' | 'unreadable';
}

export interface StudyGenerationPdfInput {
  readonly sourceId: string;
  /** The independently established PDF viewer page count, not cached text array length. */
  readonly viewerPageCount?: number;
  readonly pages?: readonly StudyGenerationPageInput[];
}

export interface StudyGenerationScopeInput {
  readonly noteId: string;
  readonly noteVersion: string;
  readonly body: string;
  /** Legacy merged Markdown may include partial text from PDFs whose identity/pages were not retained. */
  readonly bodyProvenance: 'note_text' | 'legacy_mixed';
  /** Include a source with unknown inventory for every linked PDF without trusted page evidence. */
  readonly pdfs?: readonly StudyGenerationPdfInput[];
}

export type StudyGenerationScopeKind = 'entire_note_text' | 'heading' | 'viewer_page' | 'bounded_excerpt';

export type StudyGenerationSourceRange =
  | { readonly origin: 'note_body'; readonly certainty: 'note_text' | 'legacy_mixed'; readonly start: number; readonly end: number }
  | { readonly origin: 'pdf_page'; readonly sourceId: string; readonly sourceNumber: number; readonly viewerPage: number;
      readonly start: number; readonly end: number };

export interface StudyGenerationScopeChoice {
  readonly id: string;
  readonly kind: StudyGenerationScopeKind;
  readonly label: string;
  /** UTF-16 code units of exact context, matching the existing transport's string.length cap. */
  readonly contextCharacters: number;
  readonly ranges: readonly StudyGenerationSourceRange[];
}

export interface StudyGenerationPdfCoverage {
  readonly sourceId: string;
  readonly sourceNumber: number;
  readonly viewerPageCount?: number;
  readonly inventoryUnverified: boolean;
  readonly readableViewerPages: readonly number[];
  readonly unreadableViewerPages: readonly number[];
  readonly blankViewerPages: readonly number[];
  readonly missingViewerPageCount?: number;
}

export interface StudyGenerationScopeCatalog {
  readonly noteId: string;
  readonly noteVersion: string;
  readonly cap: number;
  readonly entireNoteText: 'available' | 'over_cap' | 'unverified_sources' | 'no_readable_text';
  readonly bodyProvenance: StudyGenerationScopeInput['bodyProvenance'];
  /** Exact assembled length of available text/labels, not coverage of any missing PDF content. */
  readonly availableContextCharacters: number;
  readonly pdfCoverage: readonly StudyGenerationPdfCoverage[];
  readonly choices: readonly StudyGenerationScopeChoice[];
}

export type StudyGenerationScopeSelection =
  | { readonly status: 'ready'; readonly text: string; readonly sourceSection: string; readonly choice: StudyGenerationScopeChoice }
  | { readonly status: 'blocked'; readonly reason: 'select_scope' | 'wrong_or_stale_scope' };

const originalText = Symbol('exactStudyGenerationContext');
type InternalChoice = StudyGenerationScopeChoice & { readonly [originalText]: string };
const SEP = '\n\n';
const maxViewerPages = 100_000;

type Piece = { readonly label: string; readonly text: string; readonly range: StudyGenerationSourceRange };
type PdfInventory = { readonly coverage: StudyGenerationPdfCoverage; readonly pieces: readonly Piece[] };

function nonEmpty(text: string): boolean {
  return /\S/u.test(text);
}

function cutBeforeSurrogatePair(text: string, offset: number): number {
  if (offset < 1 || offset >= text.length) return offset;
  const left = text.charCodeAt(offset - 1), right = text.charCodeAt(offset);
  return left >= 0xD800 && left <= 0xDBFF && right >= 0xDC00 && right <= 0xDFFF ? offset - 1 : offset;
}

function shortTitle(text: string): string {
  const clean = text.trim().replace(/\s+/gu, ' ');
  return clean.length <= 72 ? clean : clean.slice(0, cutBeforeSurrogatePair(clean, 71)) + '…';
}

function pageIsReadable(page: StudyGenerationPageInput): page is StudyGenerationPageInput & {text: string} {
  return page.unavailable === undefined && page.unreliableText !== true &&
    (page.hasText !== false || page.ocrComplete === true) && typeof page.text === 'string' && nonEmpty(page.text);
}

function collectPdf(pdf: StudyGenerationPdfInput, sourceNumber: number, duplicateSource: boolean): PdfInventory {
  const count = pdf.viewerPageCount;
  const validCount = Number.isSafeInteger(count) && count! > 0 && count! <= maxViewerPages;
  const viewerPageCount = validCount ? count : undefined;
  const positions = new Map<number, StudyGenerationPageInput | undefined>();
  let inventoryUnverified = duplicateSource || !validCount || !Array.isArray(pdf.pages);
  if (!duplicateSource && (count === undefined || validCount) && Array.isArray(pdf.pages)) {
    for (const page of pdf.pages) {
      if (!page || !Number.isSafeInteger(page.viewerPage) || page.viewerPage < 1 ||
        page.viewerPage > (validCount ? count! : maxViewerPages)) {
        inventoryUnverified = true;
        continue;
      }
      if (positions.has(page.viewerPage)) {
        positions.set(page.viewerPage, undefined);
        inventoryUnverified = true;
      } else {
        positions.set(page.viewerPage, page);
      }
    }
  }
  const readableViewerPages: number[] = [], unreadableViewerPages: number[] = [], blankViewerPages: number[] = [];
  const pieces: Piece[] = [];
  for (const position of [...positions.keys()].sort((a, b) => a - b)) {
    const page = positions.get(position);
    if (page && pageIsReadable(page)) {
      readableViewerPages.push(position);
      const range: StudyGenerationSourceRange = {
        origin: 'pdf_page', sourceId: pdf.sourceId, sourceNumber, viewerPage: position, start: 0, end: page.text.length,
      };
      pieces.push({label: 'PDF ' + sourceNumber + ', viewer page ' + position, text: page.text, range});
    } else if (page?.unavailable === 'blank' && page.hasText !== true && page.unreliableText !== true && !(typeof page.text === 'string' && nonEmpty(page.text))) {
      blankViewerPages.push(position);
    } else {
      unreadableViewerPages.push(position);
    }
  }
  const missingViewerPageCount = viewerPageCount === undefined ? undefined : viewerPageCount - positions.size;
  return {
    coverage: Object.freeze({
      sourceId: pdf.sourceId, sourceNumber, viewerPageCount, inventoryUnverified,
      readableViewerPages: Object.freeze(readableViewerPages), unreadableViewerPages: Object.freeze(unreadableViewerPages),
      blankViewerPages: Object.freeze(blankViewerPages), missingViewerPageCount,
    }),
    pieces,
  };
}

function noteHeadingPieces(body: string): Piece[] {
  const starts: {start: number; title: string}[] = [];
  let fence: {character: string; length: number} | undefined;
  for (const match of body.matchAll(/[^\n]+(?:\n|$)|\n/gu)) {
    const line = match[0].replace(/\r?\n$/u, '');
    const fenceRun = line.match(/^ {0,3}([~\x60]{3,})(.*)$/u);
    if (fenceRun && new Set(fenceRun[1]).size === 1) {
      const character = fenceRun[1][0];
      if (!fence && (character !== '\x60' || !fenceRun[2].includes('\x60'))) {
        fence = {character, length: fenceRun[1].length};
      } else if (fence && fence.character === character && fenceRun[1].length >= fence.length && !fenceRun[2].trim()) {
        fence = undefined;
      }
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^ {0,3}#{1,6}[\t ]+(.+)$/u)?.[1]?.replace(/[\t ]+#+[\t ]*$/u, '').trim();
    if (heading && match.index !== undefined) starts.push({start: match.index, title: 'Heading: ' + shortTitle(heading)});
  }
  if (!starts.length) return [];
  if (starts[0].start > 0) starts.unshift({start: 0, title: 'Note text before the first heading'});
  return starts.flatMap(({start, title}, index) => {
    const end = starts[index + 1]?.start ?? body.length;
    const text = body.slice(start, end);
    return nonEmpty(text) ? [{
      label: title, text, range: {origin: 'note_body' as const, certainty: 'note_text' as const, start, end},
    }] : [];
  });
}

function addChoice(
  choices: StudyGenerationScopeChoice[],
  kind: StudyGenerationScopeKind,
  label: string,
  text: string,
  ranges: readonly StudyGenerationSourceRange[],
): void {
  const option: StudyGenerationScopeChoice = {
    id: kind + ':' + (choices.length + 1),
    kind, label, contextCharacters: text.length,
    ranges: Object.freeze(ranges.map(range => Object.freeze({...range}))),
  };
  // Payload is intentionally not enumerable: a dropdown/catalogue serializer cannot accidentally send every option.
  Object.defineProperty(option, originalText, { value: text });
  choices.push(Object.freeze(option));
}

function excerpts(
  choices: StudyGenerationScopeChoice[],
  piece: Piece,
  cap: number,
  category: string,
): void {
  let start = 0;
  for (let part = 1; start < piece.text.length; part++) {
    const label = category + ' ' + part;
    const bodyBudget = cap - label.length - 1;
    if (bodyBudget < 1) break; // No honest labelled excerpt fits this configured cap.
    const end = cutBeforeSurrogatePair(piece.text, Math.min(start + bodyBudget, piece.text.length));
    if (end <= start) break; // Do not skip or split an oversized Unicode code point.
    const slice = piece.text.slice(start, end);
    if (nonEmpty(slice)) addChoice(choices, 'bounded_excerpt', label, label + '\n' + slice,
      [{...piece.range, start: piece.range.start + start, end: piece.range.start + end}]);
    start = end;
  }

  // Offer an independent ending slice, not only the remainder of fixed-size
  // segments: the user can deliberately include material across the last cut.
  if (piece.text.length > cap - category.length - ' 1\n'.length) {
    const label = category + ' · tail';
    const budget = cap - label.length - 1;
    if (budget > 0) {
      const tentative = Math.max(0, piece.text.length - budget);
      const from = cutBeforeSurrogatePair(piece.text, tentative) < tentative ? tentative + 1 : tentative;
      const slice = piece.text.slice(from);
      if (from < piece.text.length && nonEmpty(slice)) addChoice(choices, 'bounded_excerpt', label, label + '\n' + slice,
        [{...piece.range, start: piece.range.start + from, end: piece.range.end}]);
    }
  }
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

/** Build a current catalogue from explicit local inputs. Rebuild on source/scope edits. */
export function createStudyGenerationScopeCatalog(
  input: StudyGenerationScopeInput,
  cap: number = MAX_STUDY_GENERATION_SOURCE_CHARACTERS,
): StudyGenerationScopeCatalog {
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > MAX_STUDY_GENERATION_SOURCE_CHARACTERS) {
    throw new RangeError('Invalid study generation text cap.');
  }
  if (!hasText(input.noteId) || !hasText(input.noteVersion) || typeof input.body !== 'string' ||
    !['note_text', 'legacy_mixed'].includes(input.bodyProvenance)) {
    throw new TypeError('Expected current note text and provenance.');
  }

  const sourceCounts = new Map<string, number>();
  for (const pdf of input.pdfs ?? []) sourceCounts.set(pdf.sourceId, (sourceCounts.get(pdf.sourceId) ?? 0) + 1);
  const inventories = (input.pdfs ?? []).map((pdf, index) =>
    collectPdf(pdf, index + 1, !hasText(pdf.sourceId) || sourceCounts.get(pdf.sourceId) !== 1));
  const pdfCoverage = inventories.map(inventory => inventory.coverage);
  const pdfPieces = inventories.flatMap(inventory => inventory.pieces);

  const body: Piece | undefined = nonEmpty(input.body) ? {
    label: 'Note text', text: input.body,
    range: {origin: 'note_body', certainty: input.bodyProvenance, start: 0, end: input.body.length},
  } : undefined;
  const pieces = [...(body ? [body] : []), ...pdfPieces];
  const incomplete = (!!body && input.bodyProvenance === 'legacy_mixed') || pdfCoverage.some(coverage =>
    coverage.inventoryUnverified || coverage.unreadableViewerPages.length > 0 || (coverage.missingViewerPageCount ?? 0) > 0);
  const assembledLength = pieces.reduce((size, piece, index) =>
    size + (index ? SEP.length : 0) + piece.label.length + 1 + piece.text.length, 0);
  const entireNoteText: StudyGenerationScopeCatalog['entireNoteText'] = !pieces.length ? 'no_readable_text' :
    incomplete ? 'unverified_sources' : assembledLength > cap ? 'over_cap' : 'available';

  const choices: StudyGenerationScopeChoice[] = [];
  if (entireNoteText === 'available') {
    addChoice(choices, 'entire_note_text', 'Entire note text', pieces.map(piece => piece.label + '\n' + piece.text).join(SEP),
      pieces.map(piece => piece.range));
  }
  if (body) {
    if (input.bodyProvenance === 'legacy_mixed') {
      excerpts(choices, body, cap, 'Bounded note excerpt (PDF coverage unverified) ·');
    } else {
      const headings = noteHeadingPieces(body.text);
      if (!headings.length && entireNoteText !== 'available') {
        excerpts(choices, body, cap, 'Bounded note excerpt');
      } else {
        for (const [index, part] of headings.entries()) {
          const text = part.label + '\n' + part.text;
          if (text.length <= cap) addChoice(choices, 'heading', part.label, text, [part.range]);
          else excerpts(choices, part, cap, 'Note section ' + (index + 1) + ' · excerpt');
        }
      }
    }
  }
  for (const piece of pdfPieces) {
    const text = piece.label + '\n' + piece.text;
    if (text.length <= cap) addChoice(choices, 'viewer_page', piece.label, text, [piece.range]);
    else excerpts(choices, piece, cap, piece.label + ' · excerpt');
  }
  return Object.freeze({
    noteId: input.noteId, noteVersion: input.noteVersion, cap, entireNoteText,
    bodyProvenance: input.bodyProvenance, availableContextCharacters: assembledLength, pdfCoverage: Object.freeze(pdfCoverage), choices: Object.freeze(choices),
  });
}

/** Only an exact in-memory choice from the current catalogue can yield context. No index or prefix fallback. */
export function resolveStudyGenerationScope(
  live: StudyGenerationScopeCatalog,
  selected?: StudyGenerationScopeChoice,
): StudyGenerationScopeSelection {
  if (selected === undefined) return {status: 'blocked', reason: 'select_scope'};
  if (!live.choices.includes(selected) || typeof (selected as InternalChoice)[originalText] !== 'string') {
    return {status: 'blocked', reason: 'wrong_or_stale_scope'};
  }
  const text = (selected as InternalChoice)[originalText];
  if (text.length > live.cap) return {status: 'blocked', reason: 'wrong_or_stale_scope'};
  return {status: 'ready', text, sourceSection: selected.label, choice: selected};
}
