import { useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { FileText, X } from 'lucide-react';
import { createPdfStudyNotePlan, type PdfStudyPlan } from './pdfStudyNoteCoverage';
import type { PdfStudyPreviewIssue, PdfStudyPreviewPreparation } from './pdfStudyNotePreviewAdapter';
import {
  buildReviewedPdfStudyExcerpt, createPdfStudyPackCatalog, pdfStudyPackPageKey,
  type PdfStudyPackDisposition, type PdfStudyPackMode,
} from './pdfStudyPackExcerpt';
import ReviewedPdfNoteDraft from './ReviewedPdfNoteDraftEditor';
import type { PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import { canOpenReviewedPdfNoteDraft, REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT,
  type ReviewedPdfNoteDraftSeed } from './reviewedPdfNoteDraft';
import type { ReviewedNoteFixtureOutcome, ReviewedNoteFixtureRequest } from './reviewedNoteFixtureSave';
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
  workspaceId, subjectId, subjects, onClose, provider, selectedViewerPages, saveReviewedNoteFixture,
}: {
  readonly workspaceId: string;
  readonly subjectId?: string;
  readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
  readonly onClose: () => void;
  /** Explicit test-only injection, never read from app settings, globals, or a model registry. */
  readonly provider?: PdfStudyRunProvider;
  readonly selectedViewerPages?: readonly (readonly number[] | undefined)[];
  readonly saveReviewedNoteFixture?: (request: ReviewedNoteFixtureRequest) => Promise<ReviewedNoteFixtureOutcome>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const openedDraft = useRef(false);
  const openDraftButton = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<ReviewedPdfNoteDraftSeed>();
  const [discardRequested, setDiscardRequested] = useState<'review' | 'notes'>();
  const guardedDraft = useRef(false);
  const [closeGuarded, setCloseGuarded] = useState(false);
  const guardDraft = (guarded: boolean) => {
    guardedDraft.current = guarded;
    setCloseGuarded(guarded);
  };
  const current = useRef<AbortController | undefined>(undefined);
  const liveInput = useRef<PdfStudyRunInput | undefined>(undefined);
  const startedAnalysis = useRef<AbortController | undefined>(undefined);
  const [skippedFiles, setSkippedFiles] = useState(0);
  const [failed, setFailed] = useState<{files: readonly File[]; issue: PdfStudyPreviewIssue; skipped: number}>();
  const [reviewPageKey, setReviewPageKey] = useState('');
  const [mode, setMode] = useState<PdfStudyPackMode>('study');
  const [decisions, setDecisions] = useState<ReadonlyMap<string, PdfStudyPackDisposition>>(new Map());
  const [showExcerpt, setShowExcerpt] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const reviewVersion = useRef(0);
  const copyPending = useRef(false);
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

  function clearReview() {
    openedDraft.current = false;
    setDraft(undefined);
    setDiscardRequested(undefined);
    reviewVersion.current++;
    setReviewPageKey('');
    setDecisions(new Map());
    setShowExcerpt(false);
    setCopyStatus('');
  }

  function cancelInspection() {
    liveInput.current = undefined;
    current.current?.abort();
    current.current = undefined;
    clearReview();
    setIsReading(false);
    setAnalyzing(false);
    setTestAnalysis(undefined);
    setReady(undefined);
    setFailed(undefined);
    setError('');
    setSkippedFiles(0);
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    setMode('study');
    await inspect(files, 0, true);
  }

  async function inspect(files: readonly File[], skipped: number, useTestSelections = false) {
    liveInput.current = undefined;
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    clearReview();
    setSkippedFiles(skipped);
    setFailed(undefined);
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
          file, ...(useTestSelections && provider && selectedViewerPages?.[index] !== undefined ? {selectedPages: selectedViewerPages[index]} : {}),
        })),
      }, {signal: request.signal});
      if (!isCurrent(request)) return;
      if (prepared.status === 'blocked') {
        setError(formatIssue(prepared.issue));
        setFailed({files, issue: prepared.issue, skipped});
      }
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

  const catalog = useMemo(() => ready ? createPdfStudyPackCatalog(ready.input.sources, ready.inventory) : undefined, [ready]);
  const pagesByKey = useMemo(() => new Map(catalog?.reviewable.map(page => [page.key, page])), [catalog]);
  const reviewedPage = pagesByKey.get(reviewPageKey);
  const excerpt = useMemo(() => catalog ? buildReviewedPdfStudyExcerpt(catalog, mode, decisions) : undefined,
    [catalog, mode, decisions]);
  const failedFileNumber = failed?.issue.fileNumber;
  // Combined limits are fixed by narrowing the selection, not by guessing that one PDF is to blame.
  const canRetryWithoutFile = failed && failed.files.length > 1 && failedFileNumber !== undefined &&
    ['read_failed', 'invalid_pdf', 'encrypted_pdf', 'parser_failed', 'file_size_limit', 'file_page_limit'].includes(failed.issue.reason);

  function markPage(disposition: PdfStudyPackDisposition) {
    if (!ready || !reviewedPage || !isCurrent(ready.request) ||
        (mode === 'study' && reviewedPage.questionList)) return;
    reviewVersion.current++;
    setShowExcerpt(false);
    setCopyStatus('');
    setDecisions(previous => new Map(previous).set(reviewedPage.key, disposition));
  }

  async function copyReviewedExcerpt() {
    if (!ready || !isCurrent(ready.request) || !showExcerpt || !excerpt?.included.length || copyPending.current) return;
    const {request} = ready;
    const revision = reviewVersion.current;
    copyPending.current = true;
    try {
      // An explicitly clicked OS clipboard write cannot be cancelled or undone
      // here. A later source/scope change only suppresses its stale receipt.
      await navigator.clipboard.writeText(excerpt.text);
      if (isCurrent(request) && revision === reviewVersion.current) setCopyStatus('Copied to the clipboard. Nothing was saved in StudyFlow.');
    } catch {
      if (isCurrent(request) && revision === reviewVersion.current) setCopyStatus('Clipboard access failed. Select and copy the text in the preview manually.');
    } finally {
      copyPending.current = false;
    }
  }

  function openDraft() {
    if (!ready || !isCurrent(ready.request) || !showExcerpt || !excerpt?.included.length || !catalog ||
        !canOpenReviewedPdfNoteDraft(excerpt.text) || openedDraft.current) return;
    openedDraft.current = true;
    // Only review text and counters cross into the unsaved editor, never the source
    // File, extraction input, source list, provider, or workspace actions.
    setDraft(Object.freeze({
      scope: ready.input.scope, text: excerpt.text, mode,
      includedPages: excerpt.included.length, inspectedSelectionPages: catalog.total,
      unavailablePages: catalog.unavailable + catalog.uninspected,
      excludedFiles: skippedFiles, partial: excerpt.partial || skippedFiles > 0,
    }));
    // An already-clicked clipboard write cannot be revoked, but its receipt
    // no longer describes the visible page.
    reviewVersion.current++;
    setCopyStatus('');
  }

  function discardDraft() {
    if (discardRequested === 'notes') {onClose(); return;}
    setDraft(undefined);
    setDiscardRequested(undefined);
    openedDraft.current = false;
    requestAnimationFrame(() => openDraftButton.current?.focus());
  }

  function dismiss() {
    if (guardedDraft.current) return;
    if (!draft) onClose();
    else if (discardRequested) setDiscardRequested(undefined);
    else setDiscardRequested('review');
  }

  return <dialog
    ref={dialog}
    aria-labelledby={titleId}
    aria-describedby={descriptionId}
    className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xl backdrop:bg-black/55"
    onCancel={event => {event.preventDefault(); dismiss();}}
  >
    <header className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
      <div>
        <h2 id={titleId} className="font-display text-base font-semibold">{draft ? 'Unsaved PDF note draft' : 'Inspect local PDFs'}</h2>
        <p id={descriptionId} className="mt-1 text-sm text-[var(--text-secondary)]">
          {draft ? 'Edit reviewed text without changing your workspace.' : 'Extracted text only. Images and scans may contain material this inspection cannot read.'}
        </p>
      </div>
      <button type="button" aria-label={draft ? 'Close note draft' : 'Close PDF inspection'} disabled={closeGuarded} className="rounded-lg p-2 hover:bg-[var(--bg-surface-hover)]" onClick={dismiss}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </header>
    {draft ? <ReviewedPdfNoteDraft seed={draft} subjects={subjects} discardRequested={Boolean(discardRequested)} returnToNotes={discardRequested === 'notes'}
      onRequestDiscard={() => setDiscardRequested('review')} onRequestReturnToNotes={() => setDiscardRequested('notes')} onKeepEditing={() => setDiscardRequested(undefined)}
      onDiscard={discardDraft}
      fixtureSave={saveReviewedNoteFixture}
      onFixtureGuardChange={guardDraft}
      onReturnAfterVerifiedSave={onClose} /> : <div className="space-y-4 p-5">
      <p className="text-sm text-[var(--text-secondary)]">
        {provider ? 'Isolated test analysis only.' : 'AI analysis is unavailable in this preview.'} No files are uploaded or saved.
      </p>
      <label className="block text-sm font-medium">
        Choose local PDF files
        <input ref={fileInput} type="file" className="mt-2 block w-full text-sm" multiple
          accept="application/pdf,.pdf" onChange={event => void choose(event)} />
      </label>
      {isReading && <div className="flex items-center justify-between gap-2">
        <p role="status" className="text-sm">Inspecting the selected PDFs on this device…</p>
        <button type="button" onClick={cancelInspection} className="text-sm underline">Cancel inspection</button>
      </div>}
      {error && <p role="alert" className="rounded-lg border border-rose-400/50 p-3 text-sm">{error}</p>}
      {canRetryWithoutFile && <button type="button" className="text-sm underline"
        onClick={() => void inspect(failed.files.filter((_, index) => index + 1 !== failedFileNumber), failed.skipped + 1)}>
        Retry without failed PDF {failedFileNumber}
      </button>}
      {skippedFiles > 0 && <p className="text-sm">Files excluded after a failed inspection: {skippedFiles}. PDF numbers below refer to the new selection.</p>}
      {ready && catalog && <section aria-label="PDF page inventory" className="space-y-3">
        <p className="text-sm">
          {catalog.reviewable.length} readable of {catalog.total} viewer pages · {catalog.blank} blank · {catalog.unavailable} unavailable · {catalog.uninspected} not inspected
        </p>
        {(catalog.unavailable > 0 || catalog.uninspected > 0 || skippedFiles > 0) &&
          <p className="text-sm text-[var(--text-secondary)]">Partial source coverage. To recover pages, use a readable or locally OCR-processed copy and select it again.</p>}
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
              <li key={ref.pageNumber}>
                <span>Viewer page {ref.pageNumber}{ref.printedLabel ? ' (printed ' + ref.printedLabel + ')' : ''}: {pageStatus[status]}</span>
                {!provider && pagesByKey.has(pdfStudyPackPageKey(ref.sourceId, ref.pageNumber)) && <>
                  {' · '}<button type="button" className="underline"
                    aria-label={`Review PDF ${ref.sourceNumber}, viewer page ${ref.pageNumber}`}
                    onClick={() => setReviewPageKey(pdfStudyPackPageKey(ref.sourceId, ref.pageNumber))}>Review text</button>
                </>}
              </li>)}
          </ol>
        </details>)}
      </section>}
      {ready && catalog && excerpt && !provider && catalog.reviewable.length > 0 && <section aria-label="Local study pack" className="space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
        <h3 className="text-sm font-semibold">Build a local study excerpt</h3>
        <label className="block text-sm">Excerpt mode
          <select value={mode} onChange={event => {
            clearReview();
            setMode(event.target.value === 'transcription' ? 'transcription' : 'study');
          }} className="mt-1 block rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5">
            <option value="study">Study material only</option>
            <option value="transcription">Extracted-text transcription</option>
          </select>
        </label>
        <p className="text-sm text-[var(--text-secondary)]">{mode === 'study'
          ? 'Review page text and include only teaching material, formulas, or worked examples. Omit pages with unanswered exercises mixed into teaching; this mode cannot separate or reliably detect all questions.'
          : 'Preserves the selected extracted text, including questions, without summarizing it. PDF layouts, images, and unreadable text are not reproduced.'}</p>
        <p className="text-sm">{excerpt.included.length} included · {excerpt.excluded} excluded by you · {excerpt.questionLists} apparent question lists withheld · {excerpt.unreviewed} not reviewed</p>
        <label className="block text-sm">Choose a readable viewer page to review
          <select value={reviewPageKey} onChange={event => setReviewPageKey(event.target.value)}
            className="mt-1 block max-w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5">
            <option value="">Choose a page</option>
            {catalog.reviewable.map(page => <option value={page.key} key={page.key}>
              {page.label}{mode === 'study' && page.questionList ? ' (apparent question list)' : decisions.get(page.key) ? ' (' + decisions.get(page.key) + 'd)' : ''}
            </option>)}
          </select>
        </label>
        {reviewedPage && <div className="space-y-2" aria-label="Exact viewer-page review">
          <h4 className="text-sm font-semibold">{reviewedPage.label}</h4>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--bg-surface)] p-2 text-xs">{reviewedPage.text}</pre>
          {mode === 'study' && reviewedPage.questionList
            ? <p className="text-sm">This apparent question list is withheld in study mode. Use transcription to review and include its extracted text.</p>
            : <div className="flex flex-wrap items-center gap-3 text-sm">
              <button type="button" className="underline" onClick={() => markPage('include')} aria-pressed={decisions.get(reviewedPage.key) === 'include'}>
                {mode === 'study' ? 'Include as teaching material' : 'Include extracted page'}
              </button>
              <button type="button" className="underline" onClick={() => markPage('exclude')} aria-pressed={decisions.get(reviewedPage.key) === 'exclude'}>Exclude this page</button>
            </div>}
        </div>}
        <button type="button" disabled={!excerpt.included.length} className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm disabled:opacity-50"
          onClick={() => setShowExcerpt(true)}>Review exact excerpt</button>
        {showExcerpt && <div className="space-y-2">
          {(excerpt.partial || skippedFiles > 0) && <p className="text-sm font-medium">Partial excerpt, not the entire PDF selection.</p>}
          <label className="block text-sm">Exact text to copy
            <textarea readOnly value={excerpt.text} className="mt-1 block h-40 w-full rounded bg-[var(--bg-surface)] p-2 font-mono text-xs" />
          </label>
          <button type="button" className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm"
            onClick={() => void copyReviewedExcerpt()}>Copy reviewed excerpt</button>
          <p className="text-sm text-[var(--text-secondary)]">Paste into a new or existing note when ready. In Practice Tests or Flashcards, select that note and confirm the excerpt you want to use. This step creates nothing and does not assign a syllabus destination.</p>
          <button ref={openDraftButton} type="button" disabled={!canOpenReviewedPdfNoteDraft(excerpt.text)}
            onClick={openDraft} className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm disabled:opacity-50">
            Open as note draft
          </button>
          {!canOpenReviewedPdfNoteDraft(excerpt.text) &&
            <p className="text-sm">Draft editor limit: {REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT.toLocaleString('en-US')} characters. Select fewer pages, or copy this exact excerpt instead.</p>}
          {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
        </div>}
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
    </div>}
  </dialog>;
}
