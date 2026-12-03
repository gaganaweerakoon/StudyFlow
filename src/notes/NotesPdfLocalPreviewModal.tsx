import { useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { FileText, X } from 'lucide-react';
import { createPdfStudyNotePlan, type PdfStudyPlan } from './pdfStudyNoteCoverage';
import type { PdfStudyPreviewIssue, PdfStudyPreviewPreparation } from './pdfStudyNotePreviewAdapter';
import type { PdfStudyRunInput, PdfStudyRunPreview, PdfStudyRunProvider } from './pdfStudyNoteRun';

const issueText: Record<PdfStudyPreviewIssue['reason'], string> = {
  no_files: 'Choose one or more local PDF files.',
  invalid_input: 'This selection could not be inspected.',
  invalid_limits: 'PDF inspection is not configured correctly.',
  file_count_limit: 'Too many PDFs were selected. Select fewer files.',
  file_size_limit: 'This PDF exceeds the per-file limit.',
  total_byte_limit: 'The selected PDFs exceed the combined file-size limit.',
  file_page_limit: 'This PDF exceeds the per-file page limit.',
  total_page_limit: 'The selected PDFs exceed the combined page limit.',
  extracted_text_limit: 'Extracted text exceeded the inspection limit. Select fewer or shorter PDFs.',
  read_failed: 'These local file bytes could not be read.',
  invalid_pdf: 'This file could not be read as a valid PDF.',
  encrypted_pdf: 'This PDF requires a password and was not inspected.',
  parser_failed: 'The local PDF reader could not inspect this file.',
  invalid_page_selection: 'The selected viewer pages are not available.',
  scan_needs_ocr: 'Image-only page. Text recognition (OCR) is unavailable here.',
  page_unreadable: 'No reliable selectable text could be extracted.',
  source_text_fidelity_loss: 'Text fidelity warning: the PDF reader appears to have lost joining characters. This page was withheld.',
};

const pageStatus: Record<PdfStudyPlan['pages'][number]['status'], string> = {
  ready: 'Text extracted',
  not_selected: 'Not selected',
  blank: 'Blank',
  missing: 'Not read',
  scan_needs_ocr: 'Scan: needs OCR',
  unreadable: 'Unreadable / withheld',
  oversized: 'Text exceeds per-page inspection limit',
};

type LocalReady = {
  readonly input: PdfStudyRunInput;
  readonly inventory: PdfStudyPlan;
  readonly issues: readonly PdfStudyPreviewIssue[];
  readonly request: AbortController;
};

function formatIssue(problem: PdfStudyPreviewIssue): string {
  const details = problem.fileNumber === undefined ? '' : 'PDF ' + problem.fileNumber +
    (problem.viewerPage === undefined ? '' : ', viewer page ' + problem.viewerPage) + ': ';
  return details + issueText[problem.reason];
}

export default function NotesPdfLocalPreviewModal({
  workspaceId, subjectId, onClose, provider, selectedViewerPages,
}: {
  readonly workspaceId: string;
  readonly subjectId?: string;
  readonly onClose: () => void;
  /** Explicit test-only injection, never read from app settings, globals, or a model registry. */
  readonly provider?: PdfStudyRunProvider;
  readonly selectedViewerPages?: readonly (readonly number[] | undefined)[];
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | undefined>(undefined);
  const liveInput = useRef<PdfStudyRunInput | undefined>(undefined);
  const startedAnalysis = useRef<AbortController | undefined>(undefined);
  const [isReading, setIsReading] = useState(false);
  const [ready, setReady] = useState<LocalReady>();
  const [error, setError] = useState('');
  const [testAnalysis, setTestAnalysis] = useState<PdfStudyRunPreview>();
  const [analyzing, setAnalyzing] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    fileInput.current?.focus();
    return () => {
      liveInput.current = undefined;
      current.current?.abort();
      current.current = undefined;
      element?.close();
    };
  }, []);

  const isCurrent = (request: AbortController) => current.current === request && !request.signal.aborted;

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    liveInput.current = undefined;
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    setReady(undefined);
    setError('');
    setTestAnalysis(undefined);
    setAnalyzing(false);
    setIsReading(true);
    try {
      const {preparePdfStudyNotePreview} = await import('./pdfStudyNotePreviewAdapter');
      if (!isCurrent(request)) return;
      const prepared: PdfStudyPreviewPreparation = await preparePdfStudyNotePreview({
        scope: {workspaceId, runId: crypto.randomUUID(), subjectId},
        outputLanguage: 'und',
        files: files.map((file, index) => ({
          file, ...(provider && selectedViewerPages?.[index] !== undefined ? {selectedPages: selectedViewerPages[index]} : {}),
        })),
      }, {signal: request.signal});
      if (!isCurrent(request)) return;
      if (prepared.status === 'blocked') setError(formatIssue(prepared.issue));
      if (prepared.status === 'ready') {
        const {input, issues} = prepared;
        const inventory = createPdfStudyNotePlan(input.scope.runId, input.sources, input.limits);
        liveInput.current = input;
        setReady({input, inventory, issues, request});
      }
    } catch {
      if (isCurrent(request)) setError('The local PDF inspection could not finish.');
    } finally {
      if (isCurrent(request)) setIsReading(false);
    }
  }

  async function inspectWithTestProvider() {
    if (!provider || !ready || !isCurrent(ready.request) || startedAnalysis.current === ready.request) return;
    const {request, input} = ready;
    startedAnalysis.current = request;
    setAnalyzing(true);
    setTestAnalysis(undefined);
    setError('');
    try {
      const {createPdfStudyRunController} = await import('./pdfStudyNoteRun');
      if (!isCurrent(request) || liveInput.current !== input) return;
      const controller = createPdfStudyRunController(input, {
        provider, signal: request.signal, readLiveIdentity: () => liveInput.current,
      });
      const result = await controller.runPending();
      if (isCurrent(request) && liveInput.current === input) setTestAnalysis(result);
    } catch {
      if (isCurrent(request)) setError('The injected analysis could not finish.');
    } finally {
      if (isCurrent(request)) setAnalyzing(false);
    }
  }

  return <dialog
    ref={dialog}
    aria-labelledby={titleId}
    aria-describedby={descriptionId}
    className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xl backdrop:bg-black/55"
    onCancel={event => {event.preventDefault(); onClose();}}
  >
    <header className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
      <div>
        <h2 id={titleId} className="font-display text-base font-semibold">Inspect local PDFs</h2>
        <p id={descriptionId} className="mt-1 text-sm text-[var(--text-secondary)]">
          Extracted text only. Images and scans may contain material this inspection cannot read.
        </p>
      </div>
      <button type="button" aria-label="Close PDF inspection" className="rounded-lg p-2 hover:bg-[var(--bg-surface-hover)]" onClick={onClose}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </header>
    <div className="space-y-4 p-5">
      <p className="text-sm text-[var(--text-secondary)]">
        {provider ? 'Isolated test analysis only.' : 'AI analysis is unavailable in this preview.'} No files are uploaded or saved.
      </p>
      <label className="block text-sm font-medium">
        Choose local PDF files
        <input ref={fileInput} type="file" className="mt-2 block w-full text-sm" multiple
          accept="application/pdf,.pdf" onChange={event => void choose(event)} />
      </label>
      {isReading && <p role="status" className="text-sm">Inspecting the selected PDFs on this device…</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-400/50 p-3 text-sm">{error}</p>}
      {ready && <section aria-label="PDF page inventory" className="space-y-3">
        {ready.issues.length > 0 && <ul aria-label="PDF inspection warnings"
          className="list-disc space-y-1 rounded-xl border border-[var(--border-subtle)] py-3 pl-8 pr-4 text-sm">
          {ready.issues.map(problem => <li key={problem.fileNumber + ':' + problem.viewerPage + ':' + problem.reason}>
            {formatIssue(problem)}
          </li>)}
        </ul>}
        {ready.input.sources.map((source, index) => <details key={source.sourceId}
          className="rounded-xl border border-[var(--border-subtle)] p-3">
          <summary className="cursor-pointer text-sm font-medium">
            <FileText className="mr-1 inline h-4 w-4" aria-hidden="true" />
            PDF {index + 1}: {source.fileName} ({source.pageCount} viewer pages)
          </summary>
          <dl className="mt-2 space-y-1 text-xs text-[var(--text-secondary)]">
            <dt>SHA-256</dt><dd className="break-all font-mono">{source.contentSha256}</dd>
            <dt>Source version</dt><dd className="break-all font-mono">{source.sourceVersion}</dd>
          </dl>
          <ol aria-label={'Viewer pages for PDF ' + (index + 1)} className="mt-2 space-y-1 text-xs">
            {ready.inventory.pages.filter(page => page.ref.sourceId === source.sourceId).map(({ref, status}) =>
              <li key={ref.pageNumber}>Viewer page {ref.pageNumber}{ref.printedLabel ? ' (printed ' + ref.printedLabel + ')' : ''}: {pageStatus[status]}</li>)}
          </ol>
        </details>)}
      </section>}
      {provider && ready && <button type="button" disabled={analyzing || startedAnalysis.current === ready.request} onClick={() => void inspectWithTestProvider()}
        className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm">Run injected analysis</button>}
      {analyzing && <p role="status" className="text-sm">Injected analysis in progress…</p>}
      {testAnalysis?.status === 'active' && <section aria-label="Injected analysis preview" className="space-y-2">
        <p>{testAnalysis.draft.accountedPageCount} / {testAnalysis.draft.selectedPageCount} viewer pages accounted for</p>
        {testAnalysis.draft.sections.map((section, index) => <div key={index}>
          <h3>{section.heading}</h3>
          <p>{section.kind === 'worked_example' ? section.conclusion : section.paragraphs.join(' ')}</p>
          <ul aria-label="Verified local viewer-page citations">
            {section.sources.map(source => <li key={source.sourceId + ':' + source.pageNumber}>
              PDF {source.sourceNumber}, viewer page {source.pageNumber}
            </li>)}
          </ul>
        </div>)}
      </section>}
    </div>
  </dialog>;
}
