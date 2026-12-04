import { REVIEWED_PDF_EXCERPT_MARKER, type buildReviewedPdfStudyExcerpt } from './pdfStudyPackExcerpt';

export const PDF_STUDY_OUTLINE_GROUPS = [
  ['concept','Concepts'],
  ['formula','Formulas'],
  ['example','Worked examples'],
  ['unsorted','Unsorted'],
] as const;

export type PdfStudyOutlineGroup = typeof PDF_STUDY_OUTLINE_GROUPS[number][0];

export type PdfStudyOutlineItem = Readonly<{
  key:string;
  citation:string;
  /** Display text matches the existing textarea's LF convention, not a rewrite. */
  text:string;
  group:PdfStudyOutlineGroup;
}>;

/** The caller supplies the current guarded review, not raw PDF input or model output. */
export function buildLocalPdfStudyOutline(
  review:ReturnType<typeof buildReviewedPdfStudyExcerpt>,
  currentRunId:string,
  labels:ReadonlyMap<string,PdfStudyOutlineGroup>,
) {
  if (review.mode!=='study' || review.runId!==currentRunId || !review.included.length) return;
  const buckets:Record<PdfStudyOutlineGroup,PdfStudyOutlineItem[]> = {
    concept:[],formula:[],example:[],unsorted:[],
  };
  const items:PdfStudyOutlineItem[] = [];
  const itemKeys=new Set<string>();
  for (const page of review.included) {
    // For a partial page the unapproved fields of page.text never enter
    // the outline; use only the already reverified exact selected lines.
    const spans = page.approvedBlocks ?? [undefined];
    if (!spans.length) return;
    for (const span of spans) {
      const key=JSON.stringify([currentRunId,page.anchor.sourceId,page.anchor.sourceVersion,page.anchor.pageNumber,
        span?.number ?? null,span?.start ?? null,span?.end ?? null]);
      if (itemKeys.has(key)) return; // An ambiguous provenance entry cannot be silently merged or duplicated.
      itemKeys.add(key);
      const label=labels.get(key);
      const group=label==='concept'||label==='formula'||label==='example' ? label : 'unsorted';
      const item=Object.freeze({
        key,group,text:(span?.text ?? page.text).replace(/\r\n?/gu,'\n'),
        citation:span ? `${page.label} · text block ${span.number} (partial page)` : page.label,
      });
      items.push(item);
      buckets[group].push(item);
    }
  }
  const groups=PDF_STUDY_OUTLINE_GROUPS
    .map(([group,heading])=>({group,heading,items:buckets[group]})).filter(section=>section.items.length);
  // App labels are structure only. Source text is never translated, rewritten,
  // inferred or dropped. Within each section it stays in physical source order.
  const text=REVIEWED_PDF_EXCERPT_MARKER+'\n\n'+groups.map(section=>
    '### '+section.heading+'\n\n'+section.items.map(item=>
      '#### '+item.citation+'\n\n'+item.text).join('\n\n')).join('\n\n');
  return {items,text,approvedPieces:items.length,usedPieces:groups.reduce((n,section)=>n+section.items.length,0),
    usedPages:review.included.length};
}
