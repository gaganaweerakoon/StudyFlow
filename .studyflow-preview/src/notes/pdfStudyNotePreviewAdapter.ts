// Local-only, unmounted PDF-to-preview boundary. No provider, workspace writer, or feature flag is imported.
import { decodeLegacyFontRun } from './legacyFonts/decode';
import { extractPageMarkdown, type PdfTextRun, type PdfTextStyle } from './pdfMarkdown';
import { hasBrokenPdfText } from './syllabusMarkdown';
import type { PdfStudyPageInput, PdfStudyBatchLimits } from './pdfStudyNoteCoverage';
import type { PdfStudyRunInput, PdfStudyRunRequestLimits } from './pdfStudyNoteRun';
import { ensureLocalPdfOperatorCompatibility } from './localPdfOperatorCompatibility';
import { LOCAL_PDF_REVIEW_SLOTS, type LocalPdfReviewManifest, type LocalPdfSlot } from './localPdfReviewLedger';

/** Only user-selected file handles/bytes belong here. No path, URL, or resolver is accepted. */
export interface PdfStudyPreviewFile {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface PdfStudyPreviewLimits {
  readonly maxFiles?: number;
  readonly maxBytesPerFile?: number;
  readonly maxTotalBytes?: number;
  readonly maxPagesPerFile?: number;
  readonly maxTotalPages?: number;
  readonly maxExtractedTextBytes?: number;
}

export interface PdfStudyPreviewInput {
  readonly scope: PdfStudyRunInput['scope'];
  readonly outputLanguage: string;
  readonly files: readonly {
    readonly file: PdfStudyPreviewFile;
    readonly selectedPages?: readonly number[];
  }[];
  readonly extractionLimits?: PdfStudyPreviewLimits;
  readonly batchLimits?: PdfStudyBatchLimits;
  readonly requestLimits?: PdfStudyRunRequestLimits;
}

type IssueReason = 'no_files' | 'invalid_input' | 'invalid_limits' | 'file_count_limit' | 'file_size_limit' |
  'total_byte_limit' | 'file_page_limit' | 'total_page_limit' | 'extracted_text_limit' | 'read_failed' |
  'invalid_pdf' | 'encrypted_pdf' | 'parser_failed' | 'invalid_page_selection' |
  'scan_needs_ocr' | 'page_unreadable' | 'source_text_fidelity_loss';

export interface PdfStudyPreviewIssue {
  readonly reason: IssueReason;
  /** 1-based position in the selection, not inferred from the filename. */
  readonly fileNumber?: number;
  readonly viewerPage?: number;
}

export type PdfStudyPreviewPreparation =
  | { readonly status: 'ready'; readonly input: PdfStudyRunInput; readonly issues: readonly PdfStudyPreviewIssue[] }
  | { readonly status: 'blocked'; readonly issue: PdfStudyPreviewIssue }
  | { readonly status: 'cancelled' };

interface PdfPage {
  getTextContent(options: { disableNormalization: boolean }): Promise<{items: PdfTextRun[]; styles: Record<string, PdfTextStyle>}>;
  getOperatorList(options: { annotationMode: number }): Promise<{fnArray: number[]; argsArray: unknown[]}>;
  getViewport(options: { scale: number }): {convertToViewportPoint(x: number, y: number): number[]};
  commonObjs?: { has(id: string): boolean; get(id: string): {name?: string} | undefined };
  cleanup(): boolean;
}

interface PdfDoc {
  numPages: number;
  getPageLabels(): Promise<string[] | null>;
  getPage(pageNumber: number): Promise<PdfPage>;
}

interface LoadingTask {
  promise: Promise<PdfDoc>;
  destroy(): Promise<void>;
}

const MIB = 1024 * 1024;
const DEFAULTS = {
  maxFiles: 4, maxBytesPerFile: 20 * MIB, maxTotalBytes: 48 * MIB,
  maxPagesPerFile: 300, maxTotalPages: 500, maxExtractedTextBytes: 8 * MIB,
} satisfies Required<PdfStudyPreviewLimits>;
const MAXIMA: Required<PdfStudyPreviewLimits> = {
  maxFiles: 8, maxBytesPerFile: 32 * MIB, maxTotalBytes: 80 * MIB,
  maxPagesPerFile: 500, maxTotalPages: 1000, maxExtractedTextBytes: 16 * MIB,
};
const aborted = Symbol('local-pdf-preview-aborted');
const cancelled = Object.freeze({status: 'cancelled'} as const);
const encoder = new TextEncoder();

function bounds(options: PdfStudyPreviewLimits | undefined): Required<PdfStudyPreviewLimits> | undefined {
  const result = {...DEFAULTS};
  for (const name of Object.keys(DEFAULTS) as (keyof PdfStudyPreviewLimits)[]) {
    const value = options?.[name];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 1 || value > MAXIMA[name]) return undefined;
    result[name] = value;
  }
  return result;
}

function issue(reason: IssueReason, fileNumber?: number, viewerPage?: number): PdfStudyPreviewIssue {
  return Object.freeze({
    reason, ...(fileNumber === undefined ? {} : {fileNumber}), ...(viewerPage === undefined ? {} : {viewerPage}),
  });
}

function blocked(reason: IssueReason, fileNumber?: number, viewerPage?: number): Extract<PdfStudyPreviewPreparation, {status: 'blocked'}> {
  return Object.freeze({status: 'blocked', issue: issue(reason, fileNumber, viewerPage)});
}

function checkSignal(signal?: AbortSignal): void {
  if (signal?.aborted) throw aborted;
}

/** Native File.arrayBuffer/digest are not abortable; discard their result and stop before any further work. */
function guarded<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  checkSignal(signal);
  if (!signal) return start();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(aborted);
    signal.addEventListener('abort', onAbort, {once: true});
    const finish = () => signal.removeEventListener('abort', onAbort);
    try {
      Promise.resolve(start()).then(
        value => {finish(); if (signal.aborted) reject(aborted); else resolve(value);},
        error => {finish(); reject(signal.aborted ? aborted : error);},
      );
    } catch (error) {
      finish();
      reject(signal.aborted ? aborted : error);
    }
  });
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function anchoredLabel(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 80 || /[\p{Cc}\p{Cf}]/u.test(value.replace(/[\u200C\u200D]/gu, ''))) return;
  return value.trim().normalize('NFC') || undefined;
}

function looksLikePdf(buffer: ArrayBuffer): boolean {
  // PDF headers can have a leading wrapper. The bounded probe does not substitute for real parsing.
  const prefix = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024)));
  return /%PDF-[12]\.\d/u.test(prefix);
}

function parseProblem(error: unknown): 'encrypted_pdf' | 'invalid_pdf' | 'parser_failed' {
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined;
  return name === 'PasswordException' ? 'encrypted_pdf' :
    name === 'InvalidPDFException' ? 'invalid_pdf' : 'parser_failed';
}

type PageExtraction = Pick<PdfStudyPageInput, 'textState' | 'text'> & {
  readonly issue?: 'source_text_fidelity_loss';
};

// Scope the extra local operator pass to plausible text. Combining-mark scripts
// (including Indic/Sinhala), cursive joining scripts and emoji need not match the
// requested output language. This is a targeted warning, not a Unicode audit.
const JOINER_CANDIDATE = /[\u200C\u200D]|\p{M}|\p{Extended_Pictographic}|\p{Script=Sinhala}|\p{Script_Extensions=Arabic}|\p{Script_Extensions=Syriac}|\p{Script_Extensions=Mongolian}|\p{Script_Extensions=Nko}|\p{Script_Extensions=Mandaic}|\p{Script_Extensions=Adlam}|\p{Script_Extensions=Hanifi_Rohingya}/u;

function joiners(text: string): [zwnj: number, zwj: number] {
  let zwnj = 0;
  let zwj = 0;
  for (const character of text) {
    if (character === '\u200C') zwnj++;
    else if (character === '\u200D') zwj++;
  }
  return [zwnj, zwj];
}

/** Positive loss evidence only; rendering operators are not a reading-order or replacement text source. */
function mappedJoinerLoss(
  operators: Awaited<ReturnType<PdfPage['getOperatorList']>>, showText: number, extracted: string,
): boolean {
  const [extractedZwnj, extractedZwj] = joiners(extracted);
  let mappedZwnj = 0;
  let mappedZwj = 0;
  for (const [index, operator] of operators.fnArray.entries()) {
    if (operator !== showText) continue;
    const args = operators.argsArray[index];
    const glyphs: unknown = Array.isArray(args) ? args[0] : undefined;
    if (!Array.isArray(glyphs)) continue;
    for (const glyph of glyphs) {
      if (!glyph || typeof glyph !== 'object' || !('unicode' in glyph) || typeof glyph.unicode !== 'string') continue;
      const [zwnj, zwj] = joiners(glyph.unicode);
      mappedZwnj += zwnj;
      mappedZwj += zwj;
      if (mappedZwnj > extractedZwnj || mappedZwj > extractedZwj) return true;
    }
  }
  return false;
}

async function inspectPage(
  page: PdfPage, imageOps: ReadonlySet<number>, showText: number, signal?: AbortSignal,
): Promise<PageExtraction> {
  const {items, styles} = await guarded(() => page.getTextContent({disableNormalization: true}), signal);
  const text = items.map(item => item.str ?? '').join('');
  if (!text.trim()) {
    // Only an actually operator-free page is called blank. Non-text drawings/forms remain unreadable.
    const operators = await guarded(() => page.getOperatorList({annotationMode: 0}), signal);
    if (mappedJoinerLoss(operators, showText, text)) return {textState: 'unreadable', issue: 'source_text_fidelity_loss'};
    if (operators.fnArray.some(operation => imageOps.has(operation))) return {textState: 'scan'};
    return {textState: operators.fnArray.length ? 'unreadable' : 'blank'};
  }

  if (JOINER_CANDIDATE.test(text)) {
    // The pinned PDF.js getTextContent drops standalone Cf glyphs before its
    // optional normalization. Its unmodified renderer retains their Unicode.
    const operators = await guarded(() => page.getOperatorList({annotationMode: 0}), signal);
    if (mappedJoinerLoss(operators, showText, text)) return {textState: 'unreadable', issue: 'source_text_fidelity_loss'};
  }

  const fonts = new Map<string, string>();
  for (const item of items) {
    const fontKey = item.fontName;
    if (!fontKey || fonts.has(fontKey)) continue;
    try {
      const name = page.commonObjs?.has(fontKey) ? page.commonObjs.get(fontKey)?.name : undefined;
      if (name) fonts.set(fontKey, name);
    } catch { /* Font resolution is best-effort, no font fetch or canvas render is requested here. */ }
  }
  const fontOf = (item: PdfTextRun) => item.fontName ? fonts.get(item.fontName) ?? styles[item.fontName]?.fontFamily : undefined;
  const decoded = items.map(item => item.str ? {...item, str: decodeLegacyFontRun(item.str, fontOf(item))} : item);
  const {markdown, detectedFont} = extractPageMarkdown(decoded, page.getViewport({scale: 1}), [], styles, fonts);
  if (!markdown.trim() || hasBrokenPdfText(markdown, detectedFont) ||
    decoded.some(item => item.str && hasBrokenPdfText(item.str, fontOf(item)))) return {textState: 'unreadable'};
  return {textState: 'text', text: markdown};
}

/**
 * Stage browser file bytes and extract selected local viewer pages. Caller owns a fresh runId
 * for each changed input and should abort on route/scope changes. No OCR or media rendering.
 */
export async function preparePdfStudyNotePreview(
  request: PdfStudyPreviewInput, options: {readonly signal?: AbortSignal} = {},
): Promise<PdfStudyPreviewPreparation> {
  const {signal} = options;
  if (signal?.aborted) return cancelled;
  const limits = bounds(request.extractionLimits);
  if (!limits) return blocked('invalid_limits');
  let scope: PdfStudyRunInput['scope'];
  let outputLanguage: string;
  try {
    const {workspaceId, runId, subjectId} = request.scope;
    if (!id(workspaceId) || !id(runId) || (subjectId !== undefined && !id(subjectId)) ||
      typeof request.outputLanguage !== 'string' || request.outputLanguage.length > 80) return blocked('invalid_input');
    [outputLanguage] = Intl.getCanonicalLocales(request.outputLanguage);
    if (!outputLanguage) return blocked('invalid_input');
    scope = Object.freeze({workspaceId, runId, subjectId});
  } catch { return blocked('invalid_input'); }

  if (!Array.isArray(request.files) || !request.files.length) return blocked('no_files');
  if (request.files.length > limits.maxFiles) return blocked('file_count_limit');
  const entries: {file: PdfStudyPreviewFile; name: string; size: number; selected?: readonly number[]}[] = [];
  let inputBytes = 0;
  for (const [index, selection] of request.files.entries()) {
    const file = selection?.file;
    if (!file || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 500 ||
      !Number.isSafeInteger(file.size) || file.size < 1 || typeof file.arrayBuffer !== 'function') {
      return blocked('invalid_input', index + 1);
    }
    if (file.size > limits.maxBytesPerFile) return blocked('file_size_limit', index + 1);
    inputBytes += file.size;
    if (inputBytes > limits.maxTotalBytes) return blocked('total_byte_limit', index + 1);
    const pages: readonly number[] | undefined = selection.selectedPages;
    if (pages !== undefined && (!Array.isArray(pages) || pages.length > MAXIMA.maxPagesPerFile ||
      pages.some(page => !Number.isSafeInteger(page) || page < 1))) return blocked('invalid_page_selection', index + 1);
    entries.push({file, name: file.name, size: file.size,
      ...(pages === undefined ? {} : {selected: Object.freeze([...new Set<number>(pages)].sort((a, b) => a - b))}),
    });
  }
  const batchLimits = request.batchLimits && Object.freeze({...request.batchLimits});
  const requestLimits = request.requestLimits && Object.freeze({...request.requestLimits});
  const pending = new Set<LoadingTask>();
  const close = (task: LoadingTask) => {
    if (!pending.delete(task)) return Promise.resolve();
    try { return task.destroy().catch(() => {}); } catch { return Promise.resolve(); }
  };
  const stopWorkers = () => { for (const task of pending) void close(task); };
  signal?.addEventListener('abort', stopWorkers, {once: true});
  try {
    checkSignal(signal);
    ensureLocalPdfOperatorCompatibility();
    const pdf = await guarded(() => import('../vendor/pdf.min.mjs'), signal);
    // Match the app's vendored worker. No CMaps/font CDN or user-controlled URLs.
    pdf.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
    const imageOps = new Set<number>((Object.entries(pdf.OPS) as [string, number][])
      .filter(([name]) => /^(?:paintImage|paintInlineImage|paintJpeg)/u.test(name)).map(([, op]) => op));
    const opened: {doc: PdfDoc; task: LoadingTask; contentSha256: string; sourceId: string}[] = [];
    const occurrences = new Map<string, number>();
    let totalPages = 0;
    let actualTotalBytes = 0;

    // Establish every file/page bound before reading any page text or producing a runnable manifest.
    for (const [index, entry] of entries.entries()) {
      const number = index + 1;
      let bytes: ArrayBuffer;
      try {
        bytes = await guarded(() => entry.file.arrayBuffer(), signal);
        if (!(bytes instanceof ArrayBuffer)) return blocked('read_failed', number);
      } catch (error) {
        if (error === aborted || signal?.aborted) return cancelled;
        return blocked('read_failed', number);
      }
      if (bytes.byteLength > limits.maxBytesPerFile) return blocked('file_size_limit', number);
      actualTotalBytes += bytes.byteLength;
      if (actualTotalBytes > limits.maxTotalBytes) return blocked('total_byte_limit', number);
      if (bytes.byteLength !== entry.size) return blocked('read_failed', number);
      bytes = bytes.slice(0); // Do not retain/transfer a caller-owned mutable buffer.
      if (!looksLikePdf(bytes)) return blocked('invalid_pdf', number);
      const digest = await guarded(() => crypto.subtle.digest('SHA-256', bytes), signal);
      const contentSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      checkSignal(signal);
      // PDF.js may transfer this buffer to its worker, so hash the original bytes first.
      let doc: PdfDoc;
      let task: LoadingTask;
      try {
        task = pdf.getDocument({data: new Uint8Array(bytes), isEvalSupported: false, enableXfa: false,
          stopAtErrors: true, useSystemFonts: false, disableFontFace: true}) as LoadingTask;
        pending.add(task);
        doc = await guarded(() => task.promise, signal);
      } catch (error) {
        if (error === aborted || signal?.aborted) return cancelled;
        return blocked(parseProblem(error), number);
      }
      if (!Number.isSafeInteger(doc.numPages) || doc.numPages < 1) return blocked('invalid_pdf', number);
      if (doc.numPages > limits.maxPagesPerFile) return blocked('file_page_limit', number);
      totalPages += doc.numPages;
      if (totalPages > limits.maxTotalPages) return blocked('total_page_limit', number);
      if (entry.selected?.some(pageNumber => pageNumber > doc.numPages)) return blocked('invalid_page_selection', number);
      const occurrence = (occurrences.get(contentSha256) ?? 0) + 1;
      occurrences.set(contentSha256, occurrence);
      opened.push({doc, task, contentSha256, sourceId: 'pdf-sha256-' + contentSha256 + '-' + occurrence});
    }

    const sources: PdfStudyRunInput['sources'][number][] = [];
    const issues: PdfStudyPreviewIssue[] = [];
    let textBytes = 0;
    for (const [index, {doc, task, contentSha256, sourceId}] of opened.entries()) {
      const {name, selected} = entries[index];
      const pageCount = doc.numPages;
      let labels: string[] | null = null;
      try { labels = await guarded(() => doc.getPageLabels(), signal); }
      catch (error) { if (error === aborted || signal?.aborted) return cancelled; }
      const selectedSet = selected === undefined ? undefined : new Set(selected);
      const pages: PdfStudyPageInput[] = [];
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
        checkSignal(signal);
        const printedLabel = anchoredLabel(labels?.[pageNumber - 1]);
        const anchor = {pageNumber, ...(printedLabel ? {printedLabel} : {})};
        if (selectedSet && !selectedSet.has(pageNumber)) {
          pages.push(Object.freeze(anchor)); // Physical anchor is retained; no getPage or text read for deselection.
          continue;
        }
        let page: PdfPage | undefined;
        let extracted: PageExtraction;
        try {
          page = await guarded(() => doc.getPage(pageNumber), signal);
          extracted = await inspectPage(page, imageOps, pdf.OPS.showText, signal);
        } catch (error) {
          if (error === aborted || signal?.aborted) return cancelled;
          extracted = {textState: 'unreadable'};
        } finally {
          try { page?.cleanup(); } catch { /* doc teardown also releases page resources. */ }
        }
        if (extracted.issue) issues.push(issue(extracted.issue, index + 1, pageNumber));
        else if (extracted.textState === 'scan') issues.push(issue('scan_needs_ocr', index + 1, pageNumber));
        else if (extracted.textState === 'unreadable') issues.push(issue('page_unreadable', index + 1, pageNumber));
        if (extracted.text) {
          textBytes += encoder.encode(extracted.text).byteLength;
          if (textBytes > limits.maxExtractedTextBytes) return blocked('extracted_text_limit', index + 1, pageNumber);
        }
        pages.push(Object.freeze({
          ...anchor, textState: extracted.textState,
          ...(extracted.text === undefined ? {} : {text: extracted.text}),
        }));
      }
      await guarded(() => close(task), signal);
      sources.push(Object.freeze({
        sourceId, sourceVersion: 'pdfjs-study-text-v1:' + contentSha256, contentSha256, fileName: name,
        pageCount, pages: Object.freeze(pages), ...(selected === undefined ? {} : {selectedPages: selected}),
      }));
    }
    checkSignal(signal);
    const input: PdfStudyRunInput = Object.freeze({
      scope, outputLanguage, sources: Object.freeze(sources),
      ...(batchLimits && {limits: batchLimits}), ...(requestLimits && {requestLimits}),
    });
    return Object.freeze({status: 'ready', input, issues: Object.freeze(issues)});
  } catch (error) {
    return error === aborted || signal?.aborted ? cancelled : blocked('parser_failed');
  } finally {
    signal?.removeEventListener('abort', stopWorkers);
    const closing = Array.from(pending, task => close(task));
    if (!signal?.aborted) {
      try { await guarded(() => Promise.all(closing), signal); } catch { /* Aborted cleanup continues independently. */ }
    }
  }
}

export interface LocalPdfReviewReady {
  readonly status: 'ready';
  readonly input: PdfStudyRunInput;
  readonly manifest: LocalPdfReviewManifest;
  readonly issues: readonly PdfStudyPreviewIssue[];
}

export type LocalPdfReviewPreparation = LocalPdfReviewReady |
  Exclude<PdfStudyPreviewPreparation, {status:'ready'}>;

/**
 * Local review only. Unlike the strict provider staging API above, a later
 * rejected slot cannot erase earlier evidence. One document is open at a time;
 * existing budgets apply to inspected bytes/pages, and no work is repeated
 * within the same run. Checkpoints contain completed slots only.
 */
export async function prepareLocalPdfReview(
  request: PdfStudyPreviewInput, options: {
    readonly signal?: AbortSignal;
    readonly selectionCount?: number;
    readonly onCheckpoint?: (completed: LocalPdfReviewReady) => void;
  } = {},
): Promise<LocalPdfReviewPreparation> {
  const {signal} = options;
  if (signal?.aborted) return cancelled;
  const limits = bounds(request.extractionLimits);
  if (!limits) return blocked('invalid_limits');
  const raw = request.scope;
  let outputLanguage: string;
  try {
    if (!id(raw.workspaceId) || !id(raw.runId) || (raw.subjectId !== undefined && !id(raw.subjectId)) ||
      typeof request.outputLanguage !== 'string' || request.outputLanguage.length > 80) throw new Error();
    [outputLanguage] = Intl.getCanonicalLocales(request.outputLanguage);
    if (!outputLanguage) throw new Error();
  } catch { return blocked('invalid_input'); }
  if (!Array.isArray(request.files) || !request.files.length) return blocked('no_files');
  const selectionCount = options.selectionCount ?? request.files.length;
  if (request.files.length > LOCAL_PDF_REVIEW_SLOTS ||
      !Number.isSafeInteger(selectionCount) || selectionCount < request.files.length)
    return blocked('file_count_limit');

  const entries = request.files.map((selection, index) => {
    const file = selection?.file;
    const selected = selection?.selectedPages;
    const fileNumber = index + 1;
    const goodFile = file && typeof file.name === 'string' && file.name.trim() && file.name.length <= 500 &&
      Number.isSafeInteger(file.size) && file.size > 0 && typeof file.arrayBuffer === 'function';
    const goodPages = selected === undefined || (Array.isArray(selected) && selected.length <= MAXIMA.maxPagesPerFile &&
      selected.every(page => Number.isSafeInteger(page) && page >= 1 && page <= MAXIMA.maxPagesPerFile));
    const name = goodFile ? file.name : 'PDF ' + fileNumber;
    const size = goodFile ? file.size : 0;
    const requested = selected !== undefined && goodPages
      ? Object.freeze([...new Set<number>(selected)].sort((a,b)=>a-b)) : undefined;
    return {file, size, fileNumber, name, requested,
      bad: (!goodFile ? 'invalid_input' : !goodPages ? 'invalid_page_selection' : undefined) as LocalPdfSlot['unavailable']};
  });
  const scope = Object.freeze({workspaceId:raw.workspaceId, runId:raw.runId, subjectId:raw.subjectId});
  const sources: PdfStudyRunInput['sources'][number][] = [];
  const slots: LocalPdfSlot[] = [];
  const issues: PdfStudyPreviewIssue[] = [];
  let opened: LoadingTask | undefined;
  let allocatedBytes = 0;
  let allocatedPages = 0;
  let textBytes = 0;
  let textBudgetHit = false;
  const close = () => {
    const task = opened;
    opened = undefined;
    if (!task) return Promise.resolve();
    try { return task.destroy().catch(()=>{}); } catch { return Promise.resolve(); }
  };
  const stopWorker = () => {void close();};
  signal?.addEventListener('abort', stopWorker, {once:true});

  function assembled(): LocalPdfReviewReady {
    // Incomplete (e.g. explicit Stop) checkpoints show every original
    // captured slot as uninspected, with unknown totals, not silently absent.
    const rows = [...slots, ...entries.slice(slots.length).map(({fileNumber,name,requested}) =>
      Object.freeze({fileNumber,name,requested,unavailable:'not-inspected' as const}))];
    return Object.freeze({status:'ready',
      input:Object.freeze({scope,outputLanguage,sources:Object.freeze([...sources])}),
      manifest:Object.freeze({runId:scope.runId,selectionCount,slots:Object.freeze(rows)}),
      issues:Object.freeze([...issues]),
    });
  }

  try {
    checkSignal(signal);
    ensureLocalPdfOperatorCompatibility();
    const pdf = await guarded(() => import('../vendor/pdf.min.mjs'), signal);
    pdf.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
    const imageOps = new Set<number>((Object.entries(pdf.OPS) as [string,number][])
      .filter(([name])=>/^(?:paintImage|paintInlineImage|paintJpeg)/u.test(name)).map(([,n])=>n));
    for (const {file,size,fileNumber,name,requested,bad} of entries) {
      checkSignal(signal);
      let slot: LocalPdfSlot = {fileNumber,name,requested};
      const reject = (reason: NonNullable<Exclude<LocalPdfSlot['unavailable'], 'not-inspected'>>) => {
        slot = {...slot,unavailable:reason};
        issues.push(issue(reason,fileNumber));
      };
      if (fileNumber > limits.maxFiles) reject('file_count_limit');
      else if (bad && bad !== 'not-inspected') reject(bad);
      else if (size > limits.maxBytesPerFile) reject('file_size_limit');
      else if (allocatedBytes + size > limits.maxTotalBytes) reject('total_byte_limit');
      else if (textBudgetHit) reject('extracted_text_limit');

      if (!slot.unavailable) {
        // A read attempt consumes its admitted byte allocation, even if the
        // file turns out invalid; failures cannot expand the aggregate budget.
        allocatedBytes += size;
        let rawBytes: ArrayBuffer | undefined;
        try {
          const result = await guarded(() => file.arrayBuffer(), signal);
          if (result instanceof ArrayBuffer && result.byteLength === size) rawBytes = result;
          else reject('read_failed');
        } catch (error) {
          if (error === aborted || signal?.aborted) return cancelled;
          reject('read_failed');
        }
        if (rawBytes) {
          const bytes = rawBytes.slice(0);
          try {
              const digest = await guarded(() => crypto.subtle.digest('SHA-256',bytes), signal);
              const sha256 = Array.from(new Uint8Array(digest), byte=>byte.toString(16).padStart(2,'0')).join('');
              const sourceVersion = 'pdfjs-study-text-v1:' + sha256;
              const sourceId = 'pdf-sha256-' + sha256 + '-' + fileNumber; // original selection slot, even for identical bytes
              slot = {...slot,content:Object.freeze({version:sourceVersion,sha256})};
              if (!looksLikePdf(bytes)) reject('invalid_pdf');
              else {
                opened = pdf.getDocument({data:new Uint8Array(bytes), isEvalSupported:false, enableXfa:false,
                  stopAtErrors:true,useSystemFonts:false,disableFontFace:true}) as LoadingTask;
                const doc = await guarded(() => opened!.promise, signal);
                const count = doc.numPages;
                if (!Number.isSafeInteger(count) || count < 1) reject('invalid_pdf');
                else {
                  // No need to enumerate a rejected long doc to disclose its known total.
                  slot = {...slot,expectedPages: count <= 100_000 ? count : undefined};
                  if (count > limits.maxPagesPerFile) reject('file_page_limit');
                  else if (allocatedPages + count > limits.maxTotalPages) reject('total_page_limit');
                  else if (requested?.some(page=>page > count)) reject('invalid_page_selection');
                  else {
                    allocatedPages += count;
                    let labels: string[] | null = null;
                    try {labels = await guarded(()=>doc.getPageLabels(),signal);}
                    catch (error) { if (error === aborted || signal?.aborted) return cancelled; }
                    const selected = requested === undefined ? undefined : new Set(requested);
                    const pages: PdfStudyPageInput[] = [];
                    const fidelityPages: number[] = [];
                    for (let pageNumber=1; pageNumber<=count; pageNumber++) {
                      checkSignal(signal);
                      const printedLabel = anchoredLabel(labels?.[pageNumber-1]);
                      const anchor = {pageNumber,...(printedLabel ? {printedLabel} : {})};
                      if (textBudgetHit || (selected && !selected.has(pageNumber))) {
                        pages.push(Object.freeze(anchor));
                        continue;
                      }
                      let page: PdfPage | undefined;
                      let extracted: PageExtraction;
                      try {
                        page = await guarded(()=>doc.getPage(pageNumber),signal);
                        extracted = await inspectPage(page,imageOps,pdf.OPS.showText,signal);
                      } catch (error) {
                        if (error === aborted || signal?.aborted) return cancelled;
                        extracted = {textState:'unreadable'};
                      } finally {
                        try {page?.cleanup();} catch { /* teardown releases page resources */ }
                      }
                      const size = extracted.text ? encoder.encode(extracted.text).byteLength : 0;
                      if (textBytes+size > limits.maxExtractedTextBytes) {
                        textBudgetHit = true;
                        slot = {...slot,cappedFrom:pageNumber,unavailable:'extracted_text_limit'};
                        issues.push(issue('extracted_text_limit',fileNumber,pageNumber));
                        pages.push(Object.freeze(anchor));
                        continue;
                      }
                      textBytes += size;
                      if (extracted.issue) {fidelityPages.push(pageNumber);issues.push(issue(extracted.issue,fileNumber,pageNumber));}
                      else if (extracted.textState==='scan') issues.push(issue('scan_needs_ocr',fileNumber,pageNumber));
                      else if (extracted.textState==='unreadable') issues.push(issue('page_unreadable',fileNumber,pageNumber));
                      pages.push(Object.freeze({...anchor,textState:extracted.textState,
                        ...(extracted.text === undefined ? {} : {text:extracted.text})}));
                    }
                    slot = {...slot,source:Object.freeze({id:sourceId,version:sourceVersion,sha256}),
                      fidelityPages:Object.freeze(fidelityPages)};
                    sources.push(Object.freeze({sourceId,sourceVersion,contentSha256:sha256,fileName:name,pageCount:count,
                      pages:Object.freeze(pages), ...(requested === undefined ? {} : {selectedPages:requested})}));
                  }
                }
              }
          } catch (error) {
            if (error === aborted || signal?.aborted) return cancelled;
            reject(parseProblem(error));
          } finally {
            await guarded(close,signal);
          }
        }
      }
      slots.push(Object.freeze(slot));
      if (options.onCheckpoint && sources.length) options.onCheckpoint(assembled());
    }
    checkSignal(signal);
    return assembled();
  } catch (error) {
    return error === aborted || signal?.aborted ? cancelled : {status:'blocked', issue:issue('parser_failed')};
  } finally {
    signal?.removeEventListener('abort',stopWorker);
    void close();
  }
}
