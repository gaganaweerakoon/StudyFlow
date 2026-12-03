// Exact local review only. These are physical text lines, not a classifier.
// No source file, layout, provider text or inferred semantic meaning lives here.
export const PDF_STUDY_BLOCK_MAX = 80;
export const PDF_STUDY_BLOCK_PAGE_LIMIT = 32_000;
export const PDF_STUDY_BLOCK_TEXT_LIMIT = 4_000;

export type PdfStudyPageAnchor = Readonly<{sourceId: string; sourceVersion: string; pageNumber: number}>;
export type PdfStudyTextBlock = Readonly<{start: number; end: number; number: number; text: string}>;
export type PdfStudyBlockChoice = 'include' | 'exclude' | 'unclear';
export type PdfStudyBlockReview = Readonly<{
  runId: string;
  anchor: PdfStudyPageAnchor;
  decisions: readonly Readonly<{block: PdfStudyTextBlock; choice: PdfStudyBlockChoice}>[];
}>;

const sameAnchor = (a: PdfStudyPageAnchor,b: PdfStudyPageAnchor) =>
  a.sourceId===b.sourceId && a.sourceVersion===b.sourceVersion && a.pageNumber===b.pageNumber;

/** Use only real line boundaries. Never clip within a grapheme, normalize source bytes or label a block. */
export function listPdfStudyTextBlocks(text: string) {
  const blocks: PdfStudyTextBlock[] = [];
  let incomplete = false, number = 0;
  for (const match of text.matchAll(/[^\r\n]+/gu)) {
    const source = match[0], start = match.index;
    const end = start + source.length;
    if (end > PDF_STUDY_BLOCK_PAGE_LIMIT || blocks.length >= PDF_STUDY_BLOCK_MAX) {
      incomplete = true;
      break;
    }
    if (!source.trim()) continue;
    number++;
    if (source.length > PDF_STUDY_BLOCK_TEXT_LIMIT) {incomplete = true; continue;}
    blocks.push(Object.freeze({start,end,number,text:source}));
  }
  return Object.freeze({blocks:Object.freeze(blocks),incomplete});
}

export function beginPdfStudyBlockReview(runId: string, anchor: PdfStudyPageAnchor): PdfStudyBlockReview {
  return Object.freeze({runId,anchor:Object.freeze({...anchor}),decisions:Object.freeze([])});
}

const sameBlock = (a: PdfStudyTextBlock,b: PdfStudyTextBlock) =>
  a.start===b.start && a.end===b.end && a.number===b.number && a.text===b.text;

function validChoice(choice: unknown): choice is PdfStudyBlockChoice {
  return choice==='include' || choice==='exclude' || choice==='unclear';
}

/** Re-derive bounded source spans, rejecting any stale, shifted, forged, or reordered selection. */
export function verifiedPdfStudyBlockReview(review: PdfStudyBlockReview, runId: string,
  anchor: PdfStudyPageAnchor, text: string) {
  if (review.runId!==runId || !sameAnchor(review.anchor,anchor) || review.decisions.length>PDF_STUDY_BLOCK_MAX) return;
  const inventory = listPdfStudyTextBlocks(text);
  const available = new Map(inventory.blocks.map(block=>[block.number,block]));
  const approved: PdfStudyTextBlock[] = [];
  let lastEnd = -1, excluded = 0, unclear = 0;
  for (const {block,choice} of review.decisions) {
    const exact = available.get(block.number);
    if (!exact || block.start<lastEnd || !sameBlock(exact,block) || !validChoice(choice)) return;
    lastEnd = exact.end;
    if (choice==='include') approved.push(exact);
    if (choice==='exclude') excluded++;
    if (choice==='unclear') unclear++;
  }
  return Object.freeze({approved:Object.freeze(approved),excluded,unclear,
    unreviewed:inventory.blocks.length-review.decisions.length,incomplete:inventory.incomplete});
}

export function updatePdfStudyBlockChoice(review: PdfStudyBlockReview, runId: string,
  anchor: PdfStudyPageAnchor, source: string, block: PdfStudyTextBlock, choice: PdfStudyBlockChoice): PdfStudyBlockReview | undefined {
  if (!verifiedPdfStudyBlockReview(review,runId,anchor,source) || !validChoice(choice)) return;
  const exact = listPdfStudyTextBlocks(source).blocks.find(candidate=>sameBlock(candidate,block));
  if (!exact) return;
  const row = Object.freeze({block:exact,choice});
  return Object.freeze({...review,decisions:Object.freeze([
    ...review.decisions.filter(previous=>previous.block.number!==block.number),row,
  ].sort((a,b)=>a.block.start-b.block.start))});
}
