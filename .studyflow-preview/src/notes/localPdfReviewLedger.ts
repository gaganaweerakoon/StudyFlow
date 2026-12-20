// Bounded, in-memory evidence for one local PDF selection. No files, text,
// workspace routing, clipboard, network or provider pass through the ledger.
import type { PdfStudyPlan } from './pdfStudyNoteCoverage';
import { PDF_STUDY_BLOCK_MAX, PDF_STUDY_BLOCK_PAGE_LIMIT, PDF_STUDY_BLOCK_TEXT_LIMIT,
  type PdfStudyPageAnchor, type PdfStudyTextBlock } from './pdfStudyTextBlocks';

export const LOCAL_PDF_REVIEW_SLOTS = 16; // inert evidence only; worker file cap remains four by default
export const LOCAL_VIEWER_PAGE_MAX = 500;
export const LOCAL_VIEWER_RANGE_INPUT_MAX = 1_600;
export type ViewerRange = readonly [first: number, last: number];
export type LocalPageCoverage = 'readable' | 'blank' | 'scan' | 'fidelity' | 'unreadable' |
  'oversized' | 'not-selected' | 'not-inspected' | 'capped';

export type LocalPdfSlot = Readonly<{
  fileNumber: number;
  name: string;
  expectedPages?: number;
  /** Undefined is all; an explicit empty selection means none. */
  requested?: readonly number[];
  /** Verified raw bytes, even if parsing later fails; not a readable source. */
  content?: Readonly<{version: string; sha256: string}>;
  source?: Readonly<{id: string; version: string; sha256: string}>;
  unavailable?: 'invalid_input' | 'file_count_limit' | 'file_size_limit' | 'total_byte_limit' |
    'file_page_limit' | 'total_page_limit' | 'extracted_text_limit' | 'read_failed' | 'invalid_pdf' |
    'encrypted_pdf' | 'parser_failed' | 'invalid_page_selection' | 'not-inspected';
  /** Only after a parsed, bounded source has been truncated at the extracted-text budget. */
  cappedFrom?: number;
  fidelityPages?: readonly number[];
}>;

export interface LocalPdfReviewManifest {
  readonly runId: string;
  readonly selectionCount: number;
  readonly slots: readonly LocalPdfSlot[];
}

export type LocalPdfLedgerRow = LocalPdfSlot & Readonly<{
  selectionPages?: number;
  coverage: Readonly<Record<LocalPageCoverage, readonly ViewerRange[]>>;
  inspected: number;
  isPartial: boolean;
}>;

export interface LocalPdfReviewLedger {
  readonly runId: string;
  readonly rows: readonly LocalPdfLedgerRow[];
  readonly selectionCount: number;
  readonly omittedSlots: number;
  readonly knownViewerPages: number;
  readonly unknownPageTotals: number;
  readonly inspected: number;
  readonly partial: boolean;
}

/** ASCII digits describe physical viewer positions, never printed labels. */
export function parseLocalViewerRanges(input: string):
  {readonly ok: true; readonly pages?: readonly number[]} | {readonly ok: false} {
  if (input.length > LOCAL_VIEWER_RANGE_INPUT_MAX) return {ok:false};
  const value = input.trim();
  if (!value) return {ok:true};
  if (value.toLowerCase() === 'none') return {ok:true, pages:[]};
  const included = new Set<number>();
  for (const segment of value.split(',')) {
    const matched = /^([1-9][0-9]{0,2})(?:[ \t]*[-–][ \t]*([1-9][0-9]{0,2}))?$/u.exec(segment.trim());
    if (!matched) return {ok:false};
    const first = Number(matched[1]);
    const last = Number(matched[2] ?? matched[1]);
    if (first > last || last > LOCAL_VIEWER_PAGE_MAX) return {ok:false};
    for (let page = first; page <= last; page++) included.add(page);
  }
  return {ok:true, pages:Object.freeze([...included].sort((a,b)=>a-b))};
}

export function viewerRanges(pages: readonly number[]): readonly ViewerRange[] {
  const ranges: [number, number][] = [];
  for (const page of [...new Set(pages)].sort((a,b)=>a-b)) {
    const end = ranges[ranges.length - 1];
    if (end && end[1] + 1 === page) end[1] = page;
    else ranges.push([page,page]);
  }
  return Object.freeze(ranges.map(range=>Object.freeze(range)));
}

function complement(ranges: readonly ViewerRange[], total: number): readonly ViewerRange[] {
  const result: ViewerRange[] = [];
  let next = 1;
  for (const [first,last] of ranges) {
    if (next < first) result.push(Object.freeze([next,first-1] as const));
    next = last+1;
  }
  if (next <= total) result.push(Object.freeze([next,total] as const));
  return Object.freeze(result);
}

export const countViewerRanges = (ranges: readonly ViewerRange[]) =>
  ranges.reduce((count,[first,last])=>count+last-first+1,0);
export const formatViewerRanges = (ranges: readonly ViewerRange[]) =>
  ranges.map(([first,last])=>first===last ? String(first) : first+'–'+last).join(', ');

const categories: readonly LocalPageCoverage[] = [
  'readable','blank','scan','fidelity','unreadable','oversized','not-selected','not-inspected','capped',
];
function emptyCoverageBuckets<T>(): Record<LocalPageCoverage, T[]> {
  return {readable:[], blank:[], scan:[], fidelity:[], unreadable:[], oversized:[],
    'not-selected':[], 'not-inspected':[], capped:[]};
}

const budgetIssues: readonly LocalPdfSlot['unavailable'][] = [
  'file_count_limit','file_size_limit','total_byte_limit','file_page_limit','total_page_limit','extracted_text_limit',
];

/** Match only physical positions under the exact source version and same run. */
export function buildLocalPdfReviewLedger(manifest: LocalPdfReviewManifest, inventory: PdfStudyPlan): LocalPdfReviewLedger {
  if (inventory.runId !== manifest.runId || manifest.slots.length > LOCAL_PDF_REVIEW_SLOTS ||
      !Number.isSafeInteger(manifest.selectionCount) || manifest.selectionCount < manifest.slots.length) {
    throw new Error('PDF inspection evidence belongs to another selection');
  }
  const bySlot = new Map(manifest.slots.flatMap(slot => slot.source ? [[slot.source.id,slot] as const] : []));
  const known = new Map<number, Map<number, PdfStudyPlan['pages'][number]['status']>>();
  for (const {ref,status} of inventory.pages) {
    const slot = bySlot.get(ref.sourceId);
    if (!slot?.source || slot.source.version !== ref.sourceVersion || ref.pageNumber > (slot.expectedPages ?? 0))
      throw new Error('Unbound PDF inventory page');
    const pages = known.get(slot.fileNumber) ?? new Map();
    if (pages.has(ref.pageNumber)) throw new Error('Repeated PDF inventory page');
    pages.set(ref.pageNumber,status);
    known.set(slot.fileNumber,pages);
  }
  const rows = manifest.slots.map((slot,index): LocalPdfLedgerRow => {
    if (slot.fileNumber !== index+1 || (slot.source && bySlot.get(slot.source.id) !== slot))
      throw new Error('Invalid PDF selection slots');
    const expected = slot.expectedPages;
    // An invalid physical range is rejected as a whole; don't imply valid
    // pages from that range were inspected or shorten it silently.
    const requestValid = expected !== undefined && slot.requested?.every(page=>page <= expected) !== false;
    const requested = expected && requestValid
      ? (slot.requested === undefined ? Object.freeze([[1,expected] as const]) : viewerRanges(slot.requested))
      : [];
    const selected = expected && requestValid ? countViewerRanges(requested) : undefined;
    const coverage: Record<LocalPageCoverage, readonly ViewerRange[]> = emptyCoverageBuckets<ViewerRange>();
    let inspected = 0;
    if (expected && !slot.source) {
      if (requestValid) {
        coverage['not-selected'] = complement(requested,expected);
        coverage[budgetIssues.includes(slot.unavailable) ? 'capped' : 'not-inspected'] = requested;
      } else coverage['not-inspected'] = Object.freeze([[1,expected] as const]);
    } else if (slot.source) {
      const pages = known.get(slot.fileNumber);
      if (!expected || expected > LOCAL_VIEWER_PAGE_MAX || pages?.size !== expected || !requestValid)
        throw new Error('Incomplete PDF inventory');
      const fidelity = new Set(slot.fidelityPages);
      const buckets = emptyCoverageBuckets<number>();
      for (const [page,status] of pages) {
        const category = status === 'not_selected' ? 'not-selected' :
          slot.cappedFrom && page >= slot.cappedFrom ? 'capped' :
          fidelity.has(page) ? 'fidelity' : status === 'ready' ? 'readable' :
          status === 'scan_needs_ocr' ? 'scan' : status === 'missing' ? 'not-inspected' : status;
        buckets[category].push(page);
      }
      for (const category of categories) coverage[category] = viewerRanges(buckets[category]);
      inspected = expected - buckets['not-selected'].length - buckets['not-inspected'].length - buckets.capped.length +
        (slot.cappedFrom === undefined ? 0 : 1); // The triggering page was attempted; its text was not kept.
    }
    const isPartial = Boolean(slot.unavailable || !expected || categories.some(category =>
      category !== 'readable' && category !== 'blank' && coverage[category].length));
    return Object.freeze({...slot, selectionPages:selected, coverage:Object.freeze(coverage), inspected, isPartial});
  });
  const omittedSlots = manifest.selectionCount - rows.length;
  return Object.freeze({runId:manifest.runId, rows:Object.freeze(rows), selectionCount:manifest.selectionCount,
    omittedSlots, knownViewerPages:rows.reduce((sum,row)=>sum+(row.expectedPages ?? 0),0),
    unknownPageTotals:rows.filter(row=>row.expectedPages===undefined).length+omittedSlots,
    inspected:rows.reduce((sum,row)=>sum+row.inspected,0),
    partial:omittedSlots>0 || rows.some(row=>row.isPartial)});
}

/** Exhaustive counts from all known physical viewer positions, including rejected slots. */
export function summarizeLocalPdfReview(ledger: LocalPdfReviewLedger) {
  const count = (...statuses: LocalPageCoverage[]) => ledger.rows.reduce((sum,row) =>
    sum + statuses.reduce((subtotal,status)=>subtotal+countViewerRanges(row.coverage[status]),0),0);
  return Object.freeze({
    knownViewerPages:ledger.knownViewerPages,
    inspected:ledger.inspected,
    readable:count('readable'),
    blank:count('blank'),
    unavailable:count('scan','fidelity','oversized','unreadable'),
    notSelected:count('not-selected'),
    notInspected:count('not-inspected'),
    capped:count('capped'),
  });
}

export interface LocalPdfDraftEvidence {
  readonly coverage: ReturnType<typeof summarizeLocalPdfReview>;
  readonly selectionCount: number;
  readonly omittedSlots: number;
  readonly unknownPageTotals: number;
  readonly rows: readonly Readonly<{
    fileNumber: number; name: string; version?: string; sha256?: string;
    expectedPages?: number; approved: readonly ViewerRange[];
    partialApproved?: readonly Readonly<{viewerPage: number; blocks: readonly ReviewedBlockOffset[]}>[];
  }>[];
}

type ReviewedBlockOffset = Readonly<Pick<PdfStudyTextBlock,'number'|'start'|'end'>>;
type ReviewAnchor = PdfStudyPageAnchor & Readonly<{approvedBlocks?: readonly ReviewedBlockOffset[]}>;

export function buildLocalPdfDraftEvidence(
  ledger: LocalPdfReviewLedger, runId: string, pages: readonly ReviewAnchor[],
): LocalPdfDraftEvidence | undefined {
  if (ledger.runId !== runId) return undefined;
  const remaining = new Set(pages);
  const rows = ledger.rows.map(row => {
    const approved: number[] = [];
    const partialApproved: {viewerPage:number;blocks:readonly ReviewedBlockOffset[]}[] = [];
    const seen = new Set<number>();
    for (const page of remaining) {
      if (page.sourceId !== row.source?.id || page.sourceVersion !== row.source?.version) continue;
      if (!row.coverage.readable.some(([first,last])=>page.pageNumber>=first && page.pageNumber<=last)) return undefined;
      if (seen.has(page.pageNumber)) return undefined;
      seen.add(page.pageNumber);
      if (page.approvedBlocks !== undefined) {
        if (!page.approvedBlocks.length || page.approvedBlocks.length>PDF_STUDY_BLOCK_MAX) return undefined;
        let last = 0, previous = 0;
        const offsets: ReviewedBlockOffset[] = [];
        for (const {number,start,end} of page.approvedBlocks) {
          if (!Number.isSafeInteger(number) || number <= previous || !Number.isSafeInteger(start) || start < last ||
              !Number.isSafeInteger(end) || end<=start || end>PDF_STUDY_BLOCK_PAGE_LIMIT ||
              end-start>PDF_STUDY_BLOCK_TEXT_LIMIT) return undefined;
          last=end; previous=number;
          offsets.push(Object.freeze({number,start,end}));
        }
        partialApproved.push(Object.freeze({viewerPage:page.pageNumber,blocks:Object.freeze(offsets)}));
      } else approved.push(page.pageNumber);
      remaining.delete(page);
    }
    return Object.freeze({fileNumber:row.fileNumber,name:row.name,version:row.content?.version,sha256:row.content?.sha256,
      expectedPages:row.expectedPages,approved:viewerRanges(approved),
      ...(partialApproved.length > 0 ? {partialApproved:Object.freeze(partialApproved)} : {})});
  });
  if (remaining.size || rows.some(row=>!row)) return undefined;
  return Object.freeze({selectionCount:ledger.selectionCount,omittedSlots:ledger.omittedSlots,
    unknownPageTotals:ledger.unknownPageTotals,coverage:summarizeLocalPdfReview(ledger),
    rows:Object.freeze(rows.filter(row=>row!==undefined))});
}
