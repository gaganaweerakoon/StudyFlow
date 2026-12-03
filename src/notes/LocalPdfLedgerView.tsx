import { FileText } from 'lucide-react';
import {
  formatViewerRanges, type LocalPageCoverage, type LocalPdfReviewLedger,
} from './localPdfReviewLedger';
import { pdfStudyPackPageKey, type PdfStudyPackPage } from './pdfStudyPackExcerpt';

const labels: Record<LocalPageCoverage,string> = {
  readable:'Readable', blank:'Blank', scan:'Scan: needs OCR', fidelity:'Text fidelity withheld',
  unreadable:'Unreadable', oversized:'Text limit', 'not-selected':'Not selected', 'not-inspected':'Not inspected', capped:'Capped',
};

export function LocalPdfLedgerView({ledger,reviewable,onReview}: {
  readonly ledger: LocalPdfReviewLedger;
  readonly reviewable: readonly PdfStudyPackPage[];
  readonly onReview: (key: string) => void;
}) {
  const readable = new Map(reviewable.map(page=>[page.key,page]));
  return <>
    <p className="text-sm">{ledger.inspected} viewer pages inspected · {ledger.selectionCount} PDF slots</p>
    {ledger.unknownPageTotals > 0 && <p className="text-xs">
      Viewer totals unknown for {ledger.unknownPageTotals} PDF {ledger.unknownPageTotals === 1 ? 'slot' : 'slots'}.
      {ledger.omittedSlots > 0 && <> {ledger.omittedSlots} additional slots were not inspected or listed.</>}
    </p>}
    {ledger.rows.map(row=><details key={row.fileNumber} className="rounded-xl border border-[var(--border-subtle)] p-3">
      <summary className="break-words cursor-pointer text-sm font-medium">
        <FileText className="mr-1 inline h-4 w-4" aria-hidden="true" />
        {'PDF ' + row.fileNumber + ': ' + row.name + ' (' +
          (row.expectedPages === undefined ? 'viewer total unknown' : row.expectedPages + ' viewer pages') + ')'}
      </summary>
      <p className="mt-2 text-xs">{row.selectionPages === undefined ? 'Selection total not verified' : row.selectionPages + ' selected'}
        {' · ' + row.inspected + ' inspected'}</p>
      {row.content && <dl className="mt-2 space-y-1 text-xs text-[var(--text-secondary)]">
        <dt>SHA-256</dt><dd className="break-all font-mono">{row.content.sha256}</dd>
        <dt>Source version</dt><dd className="break-all font-mono">{row.content.version}</dd>
      </dl>}
      <ul aria-label={'Viewer page coverage for PDF ' + row.fileNumber} className="mt-2 space-y-1 text-xs">
        {Object.entries(labels).map(([status,label])=> {
          const ranges = row.coverage[status as LocalPageCoverage];
          return ranges.length > 0 && <li key={status} className="break-words">{label}: viewer pages {formatViewerRanges(ranges)}</li>;
        })}
      </ul>
      {row.source && <ol aria-label={'Viewer pages for PDF ' + row.fileNumber} className="mt-2 space-y-1 text-xs">
        {row.coverage.readable.flatMap(([first,last])=>Array.from({length:last-first+1},(_,offset)=>{
          const page = first+offset;
          const key = pdfStudyPackPageKey(row.source!.id,page);
          const review = readable.get(key);
          if (!review) return null;
          return <li key={page}>
            <span>Viewer page {page}{review.printedLabel ? ' (printed ' + review.printedLabel + ')' : ''}: Text extracted</span>{' · '}
            <button type="button" className="underline" aria-label={'Review PDF ' + row.fileNumber + ', viewer page ' + page}
              onClick={()=>onReview(key)}>Review text</button>
          </li>;
        }))}
      </ol>}
    </details>)}
  </>;
}
