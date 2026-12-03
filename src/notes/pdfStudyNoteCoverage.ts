/**
 * Pure PDF-to-study-note planning and result verification. This module does not
 * extract PDFs, call a model, choose a syllabus destination, or save notes.
 * The caller must supply a fresh run ID on any source/version/selection change
 * and a stable attachment ID for each selected input (never a filename).
 */
export interface PdfStudyPageInput {
  readonly pageNumber: number; // 1-based PDF viewer position, not the printed label.
  readonly printedLabel?: string;
  readonly text?: string;
  readonly textState?: 'text' | 'scan' | 'unreadable' | 'blank';
}

export interface PdfStudySourceInput {
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly fileName: string;
  readonly pageCount: number;
  readonly pages: readonly PdfStudyPageInput[];
  readonly selectedPages?: readonly number[]; // Undefined means all; [] means none.
}

export interface PdfStudyPageRef {
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly fileName: string;
  readonly sourceNumber: number;
  readonly pageNumber: number;
  readonly printedLabel?: string;
}

export interface PdfStudyTextChunk {
  readonly chunkId: string;
  readonly page: PdfStudyPageRef;
  readonly part: number;
  readonly text: string;
  readonly bytes: number;
}

export interface PdfStudyBatch {
  readonly batchId: string;
  readonly chunks: readonly PdfStudyTextChunk[];
  readonly textBytes: number;
}

export type PdfStudyInventoryStatus =
  | 'ready'
  | 'not_selected'
  | 'blank'
  | 'missing'
  | 'scan_needs_ocr'
  | 'unreadable'
  | 'oversized';

export interface PdfStudyInventoryPage {
  readonly ref: PdfStudyPageRef;
  readonly status: PdfStudyInventoryStatus;
  readonly chunkIds: readonly string[];
}

export interface PdfStudyPlan {
  readonly runId: string;
  readonly batches: readonly PdfStudyBatch[];
  readonly pages: readonly PdfStudyInventoryPage[];
}

export interface PdfStudyBatchLimits {
  /** UTF-8 source text bytes only. The provider adapter still budgets prompt/JSON and output. */
  readonly maxTextBytes?: number;
  readonly maxChunks?: number;
}

const encoder = new TextEncoder();
const DEFAULT_BATCH_BYTES = 24_000;
const DEFAULT_BATCH_CHUNKS = 12;
// Reject accidental invalid settings rather than letting a huge request slip through.
const MAX_BATCH_BYTES = 128_000;
const MAX_BATCH_CHUNKS = 64;
const MAX_DRAFT_FIELD_LENGTH = 8_000;
const MAX_SECTION_COUNT = 64;
const MAX_SECTION_PARAGRAPHS = 32;
const MAX_TOTAL_RESULT_TEXT = 64_000;

function requireId(id: string, label: string): void {
  if (typeof id !== 'string' || id.length === 0 || id.length > 256 || id !== id.trim() || /[\u0000-\u001f\u007f]/u.test(id)) {
    throw new Error(`Invalid ${label}`);
  }
}

function requireBoundedInt(value: number, max: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid ${label}`);
}

function splitStudyText(text: string, cap: number): { text: string; bytes: number }[] | undefined {
  const totalBytes = encoder.encode(text).length;
  if (totalBytes <= cap) return [{ text, bytes: totalBytes }];
  // For exceptional long pages, never cut Sinhala or another script's graphemes.
  // Fail visibly rather than making an unsafe break on runtimes missing Segmenter.
  if (typeof Intl.Segmenter !== 'function') return undefined;
  const parts: { text: string; bytes: number }[] = [];
  let start = 0;
  let currentBytes = 0;
  for (const { segment, index } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
    const size = encoder.encode(segment).length;
    if (size > cap) return undefined;
    if (currentBytes + size > cap) {
      parts.push({ text: text.slice(start, index), bytes: currentBytes });
      start = index;
      currentBytes = 0;
    }
    currentBytes += size;
  }
  if (currentBytes > 0) parts.push({ text: text.slice(start), bytes: currentBytes });
  return parts;
}

export function createPdfStudyNotePlan(
  runId: string,
  sources: readonly PdfStudySourceInput[],
  limits: PdfStudyBatchLimits = {},
): PdfStudyPlan {
  requireId(runId, 'study note run ID');
  const maxTextBytes = limits.maxTextBytes ?? DEFAULT_BATCH_BYTES;
  const maxChunks = limits.maxChunks ?? DEFAULT_BATCH_CHUNKS;
  requireBoundedInt(maxTextBytes, MAX_BATCH_BYTES, 'batch byte limit');
  requireBoundedInt(maxChunks, MAX_BATCH_CHUNKS, 'batch chunk limit');
  const seenSources = new Set<string>();
  const pages: PdfStudyInventoryPage[] = [];
  const batches: PdfStudyBatch[] = [];
  let pending: PdfStudyTextChunk[] = [];
  let pendingBytes = 0;
  const flush = () => {
    if (!pending.length) return;
    batches.push(Object.freeze({
      batchId: JSON.stringify([runId, 'batch', batches.length + 1]),
      chunks: Object.freeze(pending),
      textBytes: pendingBytes,
    }));
    pending = [];
    pendingBytes = 0;
  };

  sources.forEach((source, sourceIndex) => {
    requireId(source.sourceId, 'PDF source ID');
    requireId(source.sourceVersion, 'PDF source version');
    requireBoundedInt(source.pageCount, 100_000, 'PDF page count');
    if (seenSources.has(source.sourceId)) throw new Error('Duplicate PDF source ID');
    seenSources.add(source.sourceId);
    if (typeof source.fileName !== 'string' || !source.fileName.trim() || source.fileName.length > 500) {
      throw new Error('Invalid PDF filename');
    }

    const byViewerPage = new Map<number, PdfStudyPageInput>();
    for (const page of source.pages) {
      requireBoundedInt(page.pageNumber, source.pageCount, 'PDF page number');
      if (byViewerPage.has(page.pageNumber)) throw new Error('Duplicate PDF viewer page');
      byViewerPage.set(page.pageNumber, page);
    }
    const selection = source.selectedPages === undefined ? undefined : new Set<number>();
    if (selection && source.selectedPages) {
      for (const page of source.selectedPages) {
        requireBoundedInt(page, source.pageCount, 'selected PDF page number');
        selection.add(page);
      }
    }

    for (let pageNumber = 1; pageNumber <= source.pageCount; pageNumber++) {
      const page = byViewerPage.get(pageNumber);
      const ref = Object.freeze({
        sourceId: source.sourceId,
        sourceVersion: source.sourceVersion,
        fileName: source.fileName,
        sourceNumber: sourceIndex + 1,
        pageNumber,
        ...(page?.printedLabel ? { printedLabel: page.printedLabel } : {}),
      });
      const record = (status: PdfStudyInventoryStatus, ids: readonly string[] = []) =>
        pages.push(Object.freeze({ ref, status, chunkIds: Object.freeze(ids) }));
      if (selection && !selection.has(pageNumber)) {
        record('not_selected');
      } else if (!page) {
        record('missing');
      } else if (page.textState === 'scan') {
        record('scan_needs_ocr');
      } else if (page.textState === 'unreadable') {
        record('unreadable');
      } else if (page.textState === 'blank' && !page.text?.trim()) {
        record('blank');
      } else if (!page.text?.trim()) {
        record('unreadable');
      } else {
        const parts = splitStudyText(page.text, maxTextBytes);
        if (!parts) {
          record('oversized');
          continue;
        }
        const ids = parts.map((part, partIndex) => {
          if (pending.length >= maxChunks || pendingBytes + part.bytes > maxTextBytes) flush();
          // Compact opaque chunk ID; its source/page meaning is solely the immutable plan's.
          const chunkId = JSON.stringify([ref.sourceNumber, ref.pageNumber, partIndex + 1]);
          pending.push(Object.freeze({ chunkId, page: ref, part: partIndex + 1, ...part }));
          pendingBytes += part.bytes;
          return chunkId;
        });
        record('ready', ids);
      }
    }
    // Prevent an individual response mixing content across the source-file boundary.
    flush();
  });

  return Object.freeze({ runId, batches: Object.freeze(batches), pages: Object.freeze(pages) });
}

/** Model contract: no quiz/practice kind. A worked example requires an explained solution. */
type ConceptSection = {
  readonly kind: 'concept' | 'definition' | 'formula';
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly chunkIds: readonly string[];
};
type WorkedSection = {
  readonly kind: 'worked_example';
  readonly heading: string;
  readonly setup: string;
  readonly steps: readonly string[];
  readonly conclusion: string;
  readonly chunkIds: readonly string[];
};
export type PdfStudySection = ConceptSection | WorkedSection;
export type PdfStudyExclusionReason = 'question_only' | 'index_or_navigation' | 'administrative' | 'uncertain';
export type PdfStudyChunkOutcome =
  | { readonly chunkId: string; readonly disposition: 'noted' }
  | { readonly chunkId: string; readonly disposition: 'excluded'; readonly reason: PdfStudyExclusionReason };

/** Untrusted provider response boundary. Omitting a finish reason never implies STOP. */
export interface PdfStudyProviderResponse {
  readonly finishReason: unknown;
  readonly response: unknown;
}

type ExactResult = {
  readonly batchId: string;
  readonly chunks: readonly PdfStudyChunkOutcome[];
  readonly sections: readonly PdfStudySection[];
};
export type PdfStudyBatchRejectReason =
  | 'invalid_shape'
  | 'wrong_batch'
  | 'nonterminal_finish'
  | 'invalid_exclusion_reason'
  | 'missing_coverage'
  | 'duplicate_coverage'
  | 'foreign_chunk'
  | 'invalid_section'
  | 'inconsistent_section_refs'
  | 'output_limit';

type Validation =
  | { readonly ok: true; readonly result: ExactResult }
  | { readonly ok: false; readonly reason: PdfStudyBatchRejectReason };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_DRAFT_FIELD_LENGTH &&
    value.trim().length > 0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
}
function paragraphs(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_SECTION_PARAGRAPHS &&
    value.every(validText);
}
export function looksLikeCopiedQuestionList(parts: readonly string[]): boolean {
  // A narrow deterministic backstop, not a language classifier: catch a raw
  // list of unanswered questions disguised as a study section. Teaching
  // headings and a single rhetorical question in prose remain valid.
  const questionEnd = /[?？؟][\s"'“”‘’)]*$/u;
  const leadingListMarker = /^\s*(?:[-*+•]|\d{1,4}[.)])\s+/u;
  const lines = parts.flatMap((part) => part.split(/\r?\n/u)).filter((line) => line.trim());
  const questions = lines.filter((line) => questionEnd.test(line.trim()));
  return lines.some((line) =>
    /^\s*\d{1,4}[.)]\s+.+?[?？؟]\s+\d{1,4}[.)]\s+.+[?？؟]\s*$/u.test(line)) ||
    (questions.length >= 2 &&
      (questions.length === lines.length || questions.filter((line) => leadingListMarker.test(line)).length >= 2));
}
function hasNonPlaceholderText(value: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(value)) return false;
  // Narrow backstop for common unfinished template tokens. Does not judge the
  // correctness or pedagogical substance of arbitrary generated prose.
  const normalized = value.trim().toLowerCase().replace(/[\s[\]{}():_/\-.]+/gu, ' ').trim();
  return !/^(?:todo|tbd|n a|placeholder|insert (?:answer|solution|step)|answer(?: goes)? here|solution(?: goes)? here|step\s*\d*|answer|solution)$/u.test(normalized);
}
function exclusionReason(value: unknown): value is PdfStudyExclusionReason {
  return value === 'question_only' || value === 'index_or_navigation' ||
    value === 'administrative' || value === 'uncertain';
}
function heading(value: unknown): value is string {
  return validText(value) && value.length <= 240 && !/[\r\n]/u.test(value);
}

/**
 * Reject the whole batch when the response omits a chunk, references another
 * batch, or contains incomplete section structure. Only an explicit provider
 * STOP is admissible, even when the response JSON is syntactically valid.
 */
export function validatePdfStudyBatchResult(batch: PdfStudyBatch, envelope: PdfStudyProviderResponse): Validation {
  const reject = (reason: PdfStudyBatchRejectReason): Validation => ({ ok: false, reason });
  if (envelope?.finishReason !== 'STOP') return reject('nonterminal_finish');
  const value = envelope.response;
  if (!object(value) || !Array.isArray(value.chunks) || !Array.isArray(value.sections)) {
    return reject('invalid_shape');
  }
  if (value.batchId !== batch.batchId) return reject('wrong_batch');
  if (value.sections.length > MAX_SECTION_COUNT) return reject('output_limit');
  if (value.chunks.length < batch.chunks.length) return reject('missing_coverage');
  const allowed = new Set(batch.chunks.map((chunk) => chunk.chunkId));
  const outcomes = new Map<string, PdfStudyChunkOutcome>();
  for (const entry of value.chunks) {
    if (!object(entry) || typeof entry.chunkId !== 'string' ||
      (entry.disposition !== 'noted' && entry.disposition !== 'excluded')) {
      return reject('invalid_shape');
    }
    if (!allowed.has(entry.chunkId)) return reject('foreign_chunk');
    if (outcomes.has(entry.chunkId)) return reject('duplicate_coverage');
    if (entry.disposition === 'excluded') {
      if (!exclusionReason(entry.reason)) return reject('invalid_exclusion_reason');
      outcomes.set(entry.chunkId, Object.freeze({ chunkId: entry.chunkId, disposition: 'excluded', reason: entry.reason }));
    } else {
      if (entry.reason !== undefined) return reject('invalid_exclusion_reason');
      outcomes.set(entry.chunkId, Object.freeze({ chunkId: entry.chunkId, disposition: 'noted' }));
    }
  }
  if (outcomes.size !== allowed.size) return reject('missing_coverage');

  const referenced = new Set<string>();
  const sections: PdfStudySection[] = [];
  let textLength = 0;
  for (const raw of value.sections) {
    if (!object(raw) || !heading(raw.heading) || !Array.isArray(raw.chunkIds) ||
      raw.chunkIds.length === 0 || raw.chunkIds.length > allowed.size) return reject('invalid_section');
    const refs = new Set<string>();
    for (const id of raw.chunkIds) {
      if (typeof id !== 'string' || !allowed.has(id)) return reject('foreign_chunk');
      if (outcomes.get(id)?.disposition !== 'noted' || refs.has(id)) return reject('inconsistent_section_refs');
      refs.add(id);
      referenced.add(id);
    }
    const shared = { heading: raw.heading.trim(), chunkIds: Object.freeze([...refs]) };
    textLength += raw.heading.length;
    if (raw.kind === 'worked_example') {
      if (!validText(raw.setup) || !paragraphs(raw.steps) || !validText(raw.conclusion) ||
        looksLikeCopiedQuestionList([raw.setup, ...raw.steps, raw.conclusion]) ||
        !raw.steps.every(hasNonPlaceholderText) || !hasNonPlaceholderText(raw.conclusion)) {
        return reject('invalid_section');
      }
      textLength += raw.setup.length + raw.conclusion.length + raw.steps.reduce((n, part) => n + part.length, 0);
      sections.push(Object.freeze({
        ...shared,
        kind: raw.kind,
        setup: raw.setup.trim(),
        steps: Object.freeze(raw.steps.map((part) => part.trim())),
        conclusion: raw.conclusion.trim(),
      }));
    } else if (raw.kind === 'concept' || raw.kind === 'definition' || raw.kind === 'formula') {
      if (!paragraphs(raw.paragraphs) || looksLikeCopiedQuestionList(raw.paragraphs)) return reject('invalid_section');
      textLength += raw.paragraphs.reduce((n, part) => n + part.length, 0);
      sections.push(Object.freeze({
        ...shared,
        kind: raw.kind,
        paragraphs: Object.freeze(raw.paragraphs.map((part) => part.trim())),
      }));
    } else {
      return reject('invalid_section');
    }
    if (textLength > MAX_TOTAL_RESULT_TEXT) return reject('output_limit');
  }
  if ([...outcomes].some(([id, outcome]) => outcome.disposition === 'noted' && !referenced.has(id))) {
    return reject('inconsistent_section_refs');
  }
  return {
    ok: true,
    result: Object.freeze({
      batchId: batch.batchId,
      chunks: Object.freeze(batch.chunks.map(({ chunkId }) => outcomes.get(chunkId)!)),
      sections: Object.freeze(sections),
    }),
  };
}

type BatchRecorded = { readonly kind: 'accepted'; readonly result: ExactResult } |
  { readonly kind: 'failed' | 'clipped' } |
  { readonly kind: 'rejected'; readonly reason: PdfStudyBatchRejectReason };
export type PdfStudyBatchAttempt =
  | ({ readonly kind: 'returned'; readonly batchId: string } & PdfStudyProviderResponse)
  | { readonly kind: 'failed' | 'clipped'; readonly batchId: string };
export interface PdfStudyNoteRun {
  readonly plan: PdfStudyPlan;
  readonly outcomes: Readonly<Record<string, BatchRecorded | undefined>>;
}

export function startPdfStudyNoteRun(plan: PdfStudyPlan): PdfStudyNoteRun {
  return Object.freeze({ plan, outcomes: Object.freeze({}) });
}

export function recordPdfStudyBatchAttempt(run: PdfStudyNoteRun, attempt: PdfStudyBatchAttempt): PdfStudyNoteRun {
  const batch = run.plan.batches.find(({ batchId }) => batchId === attempt.batchId);
  if (!batch || run.outcomes[batch.batchId]?.kind === 'accepted') return run;
  let outcome: BatchRecorded;
  if (attempt.kind === 'returned') {
    if (attempt.finishReason === 'MAX_TOKENS') {
      outcome = { kind: 'clipped' }; // Keep retryable, even when the partial JSON parsed.
    } else {
      const check = validatePdfStudyBatchResult(batch, attempt);
      outcome = check.ok ? { kind: 'accepted', result: check.result } : { kind: 'rejected', reason: check.reason };
    }
  } else {
    outcome = { kind: attempt.kind };
  }
  return Object.freeze({
    plan: run.plan,
    outcomes: Object.freeze({ ...run.outcomes, [batch.batchId]: Object.freeze(outcome) }),
  });
}

export type PdfStudyPageStatus = Exclude<PdfStudyInventoryStatus, 'ready'> |
  'pending' | 'partially_processed' | 'failed' | 'clipped' | 'rejected' | 'processed' |
  'processed_with_exclusions' | 'excluded' | 'uncertain';
export interface PdfStudyExclusionRange {
  readonly reason: PdfStudyExclusionReason;
  readonly start: PdfStudyPageRef;
  readonly end: PdfStudyPageRef;
  readonly pageCount: number;
  readonly chunkCount: number;
}
type CitedSection = PdfStudySection & { readonly sources: readonly PdfStudyPageRef[] };
export interface PdfStudyDraft {
  /** 'accounted' describes structural page accounting, never semantic completeness. */
  readonly status: 'accounted' | 'accounted_with_exclusions' | 'partial' | 'no_note_generated' | 'no_selection';
  readonly selectedPageCount: number;
  readonly accountedPageCount: number;
  /** Provider-classified exclusions, unverified semantically, including uncertain ranges. */
  readonly exclusions: {
    readonly chunkCount: number;
    readonly pageCount: number;
    readonly ranges: readonly PdfStudyExclusionRange[];
  };
  readonly pages: readonly {
    readonly ref: PdfStudyPageRef;
    readonly status: PdfStudyPageStatus;
    readonly acceptedChunks: number;
    readonly expectedChunks: number;
  }[];
  readonly sections: readonly CitedSection[];
}

/** Preserve plan order even if parallel responses arrive out of order. No output is silently truncated. */
export function assemblePdfStudyNoteDraft(run: PdfStudyNoteRun): PdfStudyDraft {
  const chunkOutcomes = new Map<string, PdfStudyChunkOutcome | 'pending' | 'failed' | 'clipped' | 'rejected'>();
  const sections: CitedSection[] = [];
  for (const batch of run.plan.batches) {
    const outcome = run.outcomes[batch.batchId];
    if (outcome?.kind !== 'accepted') {
      for (const chunk of batch.chunks) chunkOutcomes.set(chunk.chunkId, outcome?.kind ?? 'pending');
      continue;
    }
    for (const chunk of outcome.result.chunks) chunkOutcomes.set(chunk.chunkId, chunk);
    const byChunk = new Map(batch.chunks.map((chunk) => [chunk.chunkId, chunk.page]));
    for (const section of outcome.result.sections) {
      const refs = new Map<string, PdfStudyPageRef>();
      for (const id of section.chunkIds) {
        const ref = byChunk.get(id)!;
        refs.set(JSON.stringify([ref.sourceId, ref.sourceVersion, ref.pageNumber]), ref);
      }
      const sources = [...refs.values()].sort((a, b) => a.sourceNumber - b.sourceNumber || a.pageNumber - b.pageNumber);
      sections.push(Object.freeze({ ...section, sources: Object.freeze(sources) }));
    }
  }

  type MutableRange = { -readonly [Key in keyof PdfStudyExclusionRange]: PdfStudyExclusionRange[Key] };
  const rangesBySourceAndReason = new Map<string, MutableRange[]>();
  let excludedChunkCount = 0;
  let excludedPageCount = 0;
  const pages = run.plan.pages.map(({ ref, status, chunkIds }) => {
    const chunkStates = chunkIds.map((id) => chunkOutcomes.get(id) ?? 'pending');
    const accepted = chunkStates.filter((state): state is PdfStudyChunkOutcome => typeof state === 'object');
    const acceptedChunks = accepted.length;
    const reasons = new Map<PdfStudyExclusionReason, number>();
    for (const state of accepted) {
      if (state.disposition === 'excluded') reasons.set(state.reason, (reasons.get(state.reason) ?? 0) + 1);
    }
    if (reasons.size) excludedPageCount++;
    for (const [reason, chunkCount] of reasons) {
      excludedChunkCount += chunkCount;
      const key = JSON.stringify([ref.sourceId, ref.sourceVersion, reason]);
      const ranges = rangesBySourceAndReason.get(key) ?? [];
      const tail = ranges.at(-1);
      if (tail?.end.pageNumber === ref.pageNumber - 1) {
        tail.end = ref;
        tail.pageCount++;
        tail.chunkCount += chunkCount;
      } else {
        ranges.push({ reason, start: ref, end: ref, pageCount: 1, chunkCount });
      }
      rangesBySourceAndReason.set(key, ranges);
    }
    let coverage: PdfStudyPageStatus = status === 'ready' ? 'pending' : status;
    if (status === 'ready') {
      if (acceptedChunks === chunkStates.length) {
        const anyNoted = accepted.some((outcome) => outcome.disposition === 'noted');
        coverage = reasons.has('uncertain') ? 'uncertain' :
          anyNoted ? (reasons.size ? 'processed_with_exclusions' : 'processed') : 'excluded';
      } else if (acceptedChunks) coverage = 'partially_processed';
      else if (chunkStates.includes('rejected')) coverage = 'rejected';
      else if (chunkStates.includes('clipped')) coverage = 'clipped';
      else if (chunkStates.includes('failed')) coverage = 'failed';
    }
    return Object.freeze({ ref, status: coverage, acceptedChunks, expectedChunks: chunkIds.length });
  });

  const selected = pages.filter((page) => page.status !== 'not_selected');
  const accountedPageCount = selected.filter((page) =>
    page.status === 'blank' || page.status === 'processed' ||
    page.status === 'processed_with_exclusions' || page.status === 'excluded').length;
  const status = !selected.length ? 'no_selection' : accountedPageCount !== selected.length ? 'partial' :
    !sections.length ? 'no_note_generated' : excludedChunkCount ? 'accounted_with_exclusions' : 'accounted';
  const ranges = [...rangesBySourceAndReason.values()].flat()
    .sort((a, b) => a.start.sourceNumber - b.start.sourceNumber || a.start.pageNumber - b.start.pageNumber)
    .map((range) => Object.freeze(range));

  return Object.freeze({
    status,
    selectedPageCount: selected.length,
    accountedPageCount,
    exclusions: Object.freeze({
      chunkCount: excludedChunkCount,
      pageCount: excludedPageCount,
      ranges: Object.freeze(ranges),
    }),
    pages: Object.freeze(pages),
    sections: Object.freeze(sections),
  });
}

const LITERAL_WEB_TOKEN = /((?:https?:\/\/|www\.)[^\s<>\[\](){}"'\x60]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+)/giu;

function markdownText(text: string): string {
  // Plain text only. GFM linkifies literal URLs and email addresses even if
  // escaped/entities are used, so format these tokens in inert code spans.
  // Formulas remain legible as Unicode/plain text; math rendering is separate.
  const flattened = text.replace(/\r\n?/g, '\n').replace(/\n+/g, ' ');
  return flattened.split(LITERAL_WEB_TOKEN).map((part, index) => {
    if (index % 2 === 1) return '\x60' + part + '\x60'; // The pattern excludes backticks.
    return part.replace(/[&<>]/gu, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!)
      .replace(/[\\\x60*_{}\[\]()#+.!|=~\-$]/gu, '\\$&');
  }).join('');
}

/**
 * Localized labels are supplied by the caller. Printed labels are not used as page
 * identifiers. Source links remain typed in `draft.sections[*].sources`; this
 * plain Markdown export never guesses, visits, or accepts a model-generated URL.
 */
export function formatPdfStudyNoteMarkdown(
  draft: PdfStudyDraft,
  options: {
    readonly title: string;
    readonly partialNotice: string;
    /** Localized full range label, including the explicit reason and page/chunk counts. */
    readonly exclusionLabel: (range: PdfStudyExclusionRange) => string;
    readonly sourceLabel: (page: PdfStudyPageRef) => string;
  },
): string {
  if (!draft.sections.length && !draft.exclusions.ranges.length) return '';
  const blocks = [`# ${markdownText(options.title)}`];
  if (draft.status === 'partial') blocks.push(`> ${markdownText(options.partialNotice)}`);
  // Exclusion evidence is always visible in the report, even if the model
  // marked the entire input as not containing study content. Do not pretend
  // this is a complete note; no verified substantive sections means no note.
  if (draft.exclusions.ranges.length) {
    blocks.push(draft.exclusions.ranges.map((range) =>
      '- ' + markdownText(options.exclusionLabel(range))).join('\n'));
  }
  for (const section of draft.sections) {
    const content = section.kind === 'worked_example'
      ? [markdownText(section.setup), ...section.steps.map((part, index) => `${index + 1}. ${markdownText(part)}`), markdownText(section.conclusion)]
      : section.paragraphs.map(markdownText);
    blocks.push([
      `## ${markdownText(section.heading)}`,
      content.join('\n\n'),
      section.sources.map((page) => markdownText(options.sourceLabel(page))).join(' · '),
    ].join('\n\n'));
  }
  return blocks.join('\n\n');
}
