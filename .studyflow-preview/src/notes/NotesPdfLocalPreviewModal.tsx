import { useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { FileText, X } from 'lucide-react';
import { createPdfStudyNotePlan, type PdfStudyPlan } from './pdfStudyNoteCoverage';
import type { LocalPdfReviewReady, PdfStudyPreviewIssue, PdfStudyPreviewPreparation } from './pdfStudyNotePreviewAdapter';
import {
  buildReviewedPdfStudyExcerpt, createPdfStudyPackCatalog, pdfStudyPackPageKey,
  type PdfStudyPackDisposition, type PdfStudyPackMode,
} from './pdfStudyPackExcerpt';
import { beginPdfStudyBlockReview, listPdfStudyTextBlocks, updatePdfStudyBlockChoice,
  type PdfStudyBlockChoice, type PdfStudyBlockReview, type PdfStudyTextBlock } from './pdfStudyTextBlocks';
import ReviewedPdfNoteDraft from './ReviewedPdfNoteDraftEditor';
import type { PdfStudyNoteDestinationPath, PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import { canOpenReviewedPdfNoteDraft, REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT,
  type ReviewedPdfNoteDraftSeed } from './reviewedPdfNoteDraft';
import type { ReviewedNoteFixtureOutcome, ReviewedNoteFixtureRequest } from './reviewedNoteFixtureSave';
import type { PdfStudyRunInput, PdfStudyRunPreview, PdfStudyRunProvider } from './pdfStudyNoteRun';
import { LocalPdfStructuredFixtureView, type StructuredPdfFixtureDraft } from './LocalPdfStructuredFixtureView';
import type { StructuredPdfStudyFixturePort } from './localPdfStructuredFixture';
import { LocalPdfStudyOutlineGroups } from './LocalPdfStudyOutlineGroups';
import { buildLocalPdfStudyOutline, type PdfStudyOutlineGroup } from './localPdfStudyOutline';
import { LocalPdfLedgerView } from './LocalPdfLedgerView';
import {
  buildLocalPdfDraftEvidence, buildLocalPdfReviewLedger, summarizeLocalPdfReview,
  LOCAL_PDF_REVIEW_SLOTS, LOCAL_VIEWER_RANGE_INPUT_MAX, parseLocalViewerRanges, type LocalPdfReviewLedger,
} from './localPdfReviewLedger';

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
  readonly ledger?: LocalPdfReviewLedger;
};

type LocalSelection = {
  readonly files: readonly File[];
  readonly total: number;
  readonly ranges: readonly string[];
};

function formatIssue(problem: PdfStudyPreviewIssue): string {
  const details = problem.fileNumber === undefined ? '' : 'PDF ' + problem.fileNumber +
    (problem.viewerPage === undefined ? '' : ', viewer page ' + problem.viewerPage) + ': ';
  return details + issueText[problem.reason];
}

export default function NotesPdfLocalPreviewModal({
  workspaceId, subjectId, subjects, notesChapter, onClose, provider, structuredFixture, selectedViewerPages, saveReviewedNoteFixture,
}: {
  readonly workspaceId: string;
  readonly subjectId?: string;
  readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
  readonly notesChapter?: PdfStudyNoteDestinationPath;
  readonly onClose: () => void;
  /** Explicit test-only injection, never read from app settings, globals, or a model registry. */
  readonly provider?: PdfStudyRunProvider;
  readonly structuredFixture?: StructuredPdfStudyFixturePort;
  readonly selectedViewerPages?: readonly (readonly number[] | undefined)[];
  readonly saveReviewedNoteFixture?: (request: ReviewedNoteFixtureRequest) => Promise<ReviewedNoteFixtureOutcome>;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const exactReviewTextId = useId();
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
  const [initialRanges, setInitialRanges] = useState('');
  const [localSelection, setLocalSelection] = useState<LocalSelection>();
  const [appliedRanges, setAppliedRanges] = useState<readonly string[]>();
  const checkpoint = useRef<{run:AbortController; prepared:LocalPdfReviewReady} | undefined>(undefined);
  const rangesDirty = Boolean(localSelection && localSelection.ranges !== appliedRanges);
  const [reviewPageKey, setReviewPageKey] = useState('');
  const [mode, setMode] = useState<PdfStudyPackMode>('study');
  const [decisions, setDecisions] = useState<ReadonlyMap<string, PdfStudyPackDisposition>>(new Map());
  const [blockReviews, setBlockReviews] = useState<ReadonlyMap<string,PdfStudyBlockReview>>(new Map());
  const [reviewFormat,setReviewFormat] = useState<'exact'|'outline'>();
  const [outlineGroups,setOutlineGroups] = useState<ReadonlyMap<string,PdfStudyOutlineGroup>>(new Map());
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
    setBlockReviews(new Map());
    setReviewFormat(undefined);
    setOutlineGroups(new Map());
    setCopyStatus('');
  }

  function cancelInspection() {
    const done = checkpoint.current?.run === current.current ? checkpoint.current?.prepared : undefined;
    checkpoint.current = undefined;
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
    if (done) {
      // Explicit Stop keeps completed slots, but a new controller makes any
      // late result from the old work unable to publish into this preview.
      const preview = new AbortController();
      current.current = preview;
      publishLocal(done,preview);
    }
  }

  function publishLocal(prepared: LocalPdfReviewReady, request: AbortController) {
    if (!isCurrent(request)) return;
    const {input,issues,manifest} = prepared;
    const inventory = createPdfStudyNotePlan(input.scope.runId,input.sources);
    const ledger = buildLocalPdfReviewLedger(manifest,inventory);
    liveInput.current = input;
    setReady({input,inventory,issues,request,ledger});
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const all = event.currentTarget.files;
    const total = all?.length ?? 0;
    // Only the bounded prefix is retained locally; the ledger still reports
    // unlisted original slots beyond that metadata cap.
    const files = provider ? Array.from(all ?? []) :
      Array.from({length:Math.min(total,LOCAL_PDF_REVIEW_SLOTS)},(_,i)=>all!.item(i)!);
    event.currentTarget.value = '';
    if (!files.length) return;
    setMode('study');
    if (provider) await inspect(files,0,true);
    else {
      const selection = {files,total,ranges:files.map(()=>initialRanges)};
      setLocalSelection(selection);
      await inspect(files,0,false,selection);
    }
  }

  async function inspect(files: readonly File[], skipped: number, useTestSelections = false, local?: LocalSelection) {
    liveInput.current = undefined;
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    checkpoint.current = undefined;
    clearReview();
    setSkippedFiles(skipped);
    setFailed(undefined);
    setReady(undefined);
    setError('');
    setTestAnalysis(undefined);
    setAnalyzing(false);
    setIsReading(true);
    try {
      const adapter = await import('./pdfStudyNotePreviewAdapter');
      if (!isCurrent(request)) return;
      const scope = {workspaceId,runId:crypto.randomUUID(),subjectId};
      if (local) {
        const choices = local.ranges.map(parseLocalViewerRanges);
        if (choices.some(choice=>!choice.ok)) {
          setError('Use viewer pages such as 1, 5–8, 69; leave blank for all or enter none.');
          return;
        }
        setAppliedRanges(local.ranges);
        const prepared = await adapter.prepareLocalPdfReview({
          scope, outputLanguage:'und', files:files.map((file,index)=>{
            const choice = choices[index];
            return {file, ...(choice?.ok && choice.pages !== undefined ? {selectedPages:choice.pages} : {})};
          }),
        }, {
          signal:request.signal,selectionCount:local.total,
          onCheckpoint:completed=>{if (isCurrent(request)) checkpoint.current = {run:request,prepared:completed};},
        });
        if (!isCurrent(request)) return;
        checkpoint.current = undefined;
        if (prepared.status === 'blocked') setError(formatIssue(prepared.issue));
        if (prepared.status === 'ready') publishLocal(prepared,request);
        return;
      }
      const prepared: PdfStudyPreviewPreparation = await adapter.preparePdfStudyNotePreview({
        scope,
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

  const catalog = useMemo(() => ready ? createPdfStudyPackCatalog(ready.input.sources, ready.inventory, ready.ledger) : undefined, [ready]);
  const localCoverage = useMemo(() => ready?.ledger ? summarizeLocalPdfReview(ready.ledger) : undefined,[ready]);
  const pagesByKey = useMemo(() => new Map(catalog?.reviewable.map(page => [page.key, page])), [catalog]);
  const reviewedPage = pagesByKey.get(reviewPageKey);
  const excerpt = useMemo(() => catalog ? buildReviewedPdfStudyExcerpt(catalog, mode, decisions, blockReviews) : undefined,
    [catalog, mode, decisions, blockReviews]);
  const canOutline = !!ready?.ledger && !provider && !saveReviewedNoteFixture && mode==='study';
  const outline = useMemo(() => canOutline && reviewFormat==='outline' && excerpt && ready
    ? buildLocalPdfStudyOutline(excerpt,ready.input.scope.runId,outlineGroups) : undefined,
  [canOutline,reviewFormat,excerpt,ready,outlineGroups]);
  const reviewText = reviewFormat==='outline' ? outline?.text : reviewFormat==='exact' ? excerpt?.text : undefined;
  const knownSelectedPages = ready?.ledger?.rows.reduce((count,row)=>count+(row.selectionPages??0),0) ?? 0;
  const unknownSelectedFiles = (ready?.ledger?.rows.filter(row=>row.selectionPages===undefined).length ?? 0) + (ready?.ledger?.omittedSlots??0);
  const activeBlockReview = mode==='study' && reviewedPage ? blockReviews.get(reviewedPage.key) : undefined;
  const blocks = useMemo(() => activeBlockReview && reviewedPage ? listPdfStudyTextBlocks(reviewedPage.text) : undefined,
    [activeBlockReview,reviewedPage]);
  const failedFileNumber = failed?.issue.fileNumber;
  // Combined limits are fixed by narrowing the selection, not by guessing that one PDF is to blame.
  const canRetryWithoutFile = failed && failed.files.length > 1 && failedFileNumber !== undefined &&
    ['read_failed', 'invalid_pdf', 'encrypted_pdf', 'parser_failed', 'file_size_limit', 'file_page_limit'].includes(failed.issue.reason);

  function markPage(disposition: PdfStudyPackDisposition) {
    if (rangesDirty || !ready || !reviewedPage || !isCurrent(ready.request) ||
        (mode === 'study' && (reviewedPage.questionList || blockReviews.has(reviewedPage.key)))) return;
    reviewVersion.current++;
    setReviewFormat(undefined);
    setOutlineGroups(new Map());
    setCopyStatus('');
    setDecisions(previous => new Map(previous).set(reviewedPage.key, disposition));
  }

  function toggleBlockReview() {
    if (!ready?.ledger || !reviewedPage || rangesDirty || mode!=='study' || !isCurrent(ready.request)) return;
    const key = reviewedPage.key;
    const selection = beginPdfStudyBlockReview(ready.input.scope.runId,reviewedPage.anchor);
    reviewVersion.current++;
    setReviewFormat(undefined);
    setOutlineGroups(new Map());
    setCopyStatus('');
    // Entering or leaving a block review never revives whole-page approval.
    setDecisions(previous=>{const next=new Map(previous);next.delete(key);return next;});
    setBlockReviews(previous=>{
      const next=new Map(previous);
      if (next.has(key)) next.delete(key);
      else next.set(key,selection);
      return next;
    });
  }

  function markBlock(block: PdfStudyTextBlock, choice: PdfStudyBlockChoice) {
    if (!ready?.ledger || !reviewedPage || !activeBlockReview || rangesDirty || mode!=='study' || !isCurrent(ready.request)) return;
    const {key,anchor,text} = reviewedPage;
    const runId = ready.input.scope.runId;
    reviewVersion.current++;
    setReviewFormat(undefined);
    setOutlineGroups(new Map());
    setCopyStatus('');
    setBlockReviews(previous=>{
      const existing=previous.get(key);
      const next=existing && updatePdfStudyBlockChoice(existing,runId,anchor,text,block,choice);
      return next ? new Map(previous).set(key,next) : previous;
    });
  }

  function chooseReviewFormat(format:'exact'|'outline') {
    if (!ready || rangesDirty || !excerpt?.included.length || !isCurrent(ready.request) ||
        (format==='outline' && !canOutline)) return;
    if (reviewFormat!==format) {
      reviewVersion.current++;
      setCopyStatus('');
      setReviewFormat(format);
    }
  }

  function chooseOutlineGroup(key:string,group:PdfStudyOutlineGroup) {
    if (!ready || rangesDirty || !outline || !isCurrent(ready.request) || !outline.items.some(item=>item.key===key)) return;
    reviewVersion.current++;
    setCopyStatus('');
    setOutlineGroups(previous=>new Map(previous).set(key,group));
  }

  async function copyReviewedExcerpt() {
    if (rangesDirty || !ready || !isCurrent(ready.request) || !reviewText || !excerpt?.included.length || copyPending.current) return;
    const {request} = ready;
    const revision = reviewVersion.current;
    copyPending.current = true;
    try {
      // An explicitly clicked OS clipboard write cannot be cancelled or undone
      // here. A later source/scope change only suppresses its stale receipt.
      await navigator.clipboard.writeText(reviewText);
      if (isCurrent(request) && revision === reviewVersion.current) setCopyStatus('Copied to the clipboard. Nothing was saved in StudyFlow.');
    } catch {
      if (isCurrent(request) && revision === reviewVersion.current) setCopyStatus('Clipboard access failed. Select and copy the text in the preview manually.');
    } finally {
      copyPending.current = false;
    }
  }

  function openDraft() {
    if (rangesDirty || !ready || !isCurrent(ready.request) || !reviewText || !excerpt?.included.length || !catalog ||
        !canOpenReviewedPdfNoteDraft(reviewText) || openedDraft.current) return;
    const localEvidence = ready.ledger && buildLocalPdfDraftEvidence(ready.ledger,ready.input.scope.runId,
      excerpt.included.map(page=>({...page.anchor,approvedBlocks:page.approvedBlocks})));
    if (ready.ledger && !localEvidence) return;
    openedDraft.current = true;
    // Only verified review text and bounded coverage cross into the unsaved editor, never the source
    // File, extraction input, source list, provider, or workspace actions.
    setDraft(Object.freeze({
      scope: ready.input.scope, text: reviewText, mode,
      ...(outline && {outlineCoverage:Object.freeze({
        approvedPieces:outline.approvedPieces,usedPieces:outline.usedPieces,knownSelectedPages,unknownSelectedFiles,
      })}),
      includedPages: excerpt.included.length,
      inspectedSelectionPages: localEvidence?.coverage.inspected ?? catalog.total,
      unavailablePages: localEvidence?.coverage.unavailable ?? (catalog.unavailable + catalog.uninspected),
      excludedFiles: skippedFiles + (ready.ledger?.rows.filter(row=>!row.source).length ?? 0) +
        (ready.ledger?.omittedSlots ?? 0),
      partial: excerpt.partial || skippedFiles > 0,
      ...(localEvidence && {localEvidence}),
      ...(notesChapter && !saveReviewedNoteFixture && {suggestedNotesChapter:notesChapter}),
    }));
    // An already-clicked clipboard write cannot be revoked, but its receipt
    // no longer describes the visible page.
    reviewVersion.current++;
    setCopyStatus('');
  }

  function openSyntheticDraft(result:StructuredPdfFixtureDraft) {
    if (!structuredFixture || !canOutline || !ready?.ledger || rangesDirty || !isCurrent(ready.request) ||
        !canOpenReviewedPdfNoteDraft(result.markdown) || openedDraft.current) return;
    const evidence=buildLocalPdfDraftEvidence(ready.ledger,ready.input.scope.runId,result.anchors);
    if (!evidence) return;
    openedDraft.current=true;
    setDraft(Object.freeze({
      scope:ready.input.scope,text:result.markdown,mode:'study',
      includedPages:result.anchors.length,inspectedSelectionPages:evidence.coverage.inspected,
      unavailablePages:evidence.coverage.unavailable,
      excludedFiles:ready.ledger.rows.filter(row=>!row.source).length+ready.ledger.omittedSlots,
      partial:result.partial,localEvidence:evidence,
      syntheticCoverage:Object.freeze({used:result.used,approved:result.approved}),
      ...(notesChapter && {suggestedNotesChapter:notesChapter}),
    }));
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

  const fixtureRevision=reviewVersion.current;
  const isFixtureReviewCurrent=() => !!ready && isCurrent(ready.request) && reviewVersion.current===fixtureRevision;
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
      {!provider && !localSelection && <label className="block text-xs text-[var(--text-secondary)]">
        Initial viewer pages (optional)
        <input type="text" value={initialRanges} maxLength={LOCAL_VIEWER_RANGE_INPUT_MAX}
          onChange={event=>setInitialRanges(event.currentTarget.value)}
          className="mt-1 block w-full min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5"
          placeholder="All pages" />
      </label>}
      {!provider && !localSelection && <p className="text-xs text-[var(--text-secondary)]">Use viewer positions, such as 1, 5–8, 69. You can refine each PDF after choosing files.</p>}
      {localSelection && <details className="rounded-xl border border-[var(--border-subtle)] p-3">
        <summary className="cursor-pointer text-sm font-medium">Refine viewer pages by PDF</summary>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">Use viewer positions, not printed labels. Blank means all; none skips text inspection for that file.</p>
        {localSelection.files.map((file,index)=><label key={index} className="mt-2 block break-words text-xs">
          {'Viewer pages for PDF ' + (index+1) + ': ' + file.name}
          <input type="text" value={localSelection.ranges[index]} maxLength={LOCAL_VIEWER_RANGE_INPUT_MAX}
            onChange={event=>{
              const ranges = localSelection.ranges.slice();
              ranges[index] = event.target.value;
              setLocalSelection({...localSelection,ranges});
              clearReview();
            }}
            className="mt-1 block w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5" />
        </label>)}
        <button type="button" className="mt-2 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs"
          disabled={isReading} onClick={()=>void inspect(localSelection.files,0,false,localSelection)}>Inspect selected ranges</button>
        {rangesDirty && <p role="status" className="mt-1 text-xs">Updated ranges have not been inspected yet.</p>}
      </details>}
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
        {localCoverage ? <p className="text-sm">
          {localCoverage.readable} readable of {localCoverage.knownViewerPages}{ready.ledger?.unknownPageTotals ? ' known' : ''} viewer pages · {localCoverage.blank} blank · {localCoverage.unavailable} unavailable · {localCoverage.notSelected} not selected · {localCoverage.notInspected} not inspected · {localCoverage.capped} capped
        </p> : <p className="text-sm">
          {catalog.reviewable.length} readable of {catalog.total} viewer pages · {catalog.blank} blank · {catalog.unavailable} unavailable · {catalog.uninspected} not inspected
        </p>}
        {(ready.ledger?.partial || catalog.unavailable > 0 || catalog.uninspected > 0 || skippedFiles > 0) &&
          <p className="text-sm text-[var(--text-secondary)]">Partial source coverage. To recover pages, use a readable or locally OCR-processed copy and select it again.</p>}
        {ready.issues.length > 0 && <ul aria-label="PDF inspection warnings"
          className="list-disc space-y-1 rounded-xl border border-[var(--border-subtle)] py-3 pl-8 pr-4 text-sm">
          {ready.issues.map(problem => <li key={problem.fileNumber + ':' + problem.viewerPage + ':' + problem.reason}>
            {formatIssue(problem)}
          </li>)}
        </ul>}
        {ready.ledger ? <LocalPdfLedgerView ledger={ready.ledger} reviewable={catalog.reviewable}
          onReview={key=>{if (!rangesDirty) setReviewPageKey(key);}} /> :
          ready.input.sources.map((source, index) => <details key={source.sourceId}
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
      {ready && catalog && excerpt && !provider && !rangesDirty && catalog.reviewable.length > 0 && <section aria-label="Local study pack" className="space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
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
          ? 'If a page mixes teaching and exercises, review it by text block. Include only teaching, formulas or worked answers you have checked. StudyFlow does not classify the blocks for you.'
          : 'Preserves the selected extracted text, including questions, without summarizing it. PDF layouts, images, and unreadable text are not reproduced.'}</p>
        <p className="text-sm">{excerpt.included.length} included · {excerpt.excluded} excluded by you · {excerpt.questionLists} apparent question lists withheld · {excerpt.unreviewed} not reviewed</p>
        {excerpt.partialPages > 0 && <p className="text-xs">{excerpt.partialPages} partially included by text block.</p>}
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
          {mode==='study' && ready.ledger && <button type="button" aria-expanded={!!activeBlockReview}
            className="text-sm underline" onClick={toggleBlockReview}>
            {activeBlockReview ? 'Stop reviewing text blocks' : 'Review teaching by text block'}
          </button>}
          {activeBlockReview && blocks ? <section aria-label="Exact teaching blocks" className="space-y-2">
            <p className="text-xs">Review each block yourself. Only “Include teaching” adds text. Leave a mixed or unclear block out if you cannot safely separate it.</p>
            {blocks.incomplete && <p role="status" className="text-xs">Some text exceeds the block review limits. Only the listed blocks can be included.</p>}
            {blocks.blocks.length===0 && <p className="text-xs">There are no eligible text blocks on this page.</p>}
            <ol className="space-y-2">
              {blocks.blocks.map(block=>{
                const choice=activeBlockReview.decisions.find(row=>row.block.number===block.number)?.choice;
                return <li key={block.number} className="min-w-0 rounded border border-[var(--border-subtle)] p-2">
                  <div role="group" aria-label={'Text block '+block.number}>
                    <p className="text-xs font-medium">Text block {block.number}</p>
                    <pre className="my-1 max-h-36 overflow-auto whitespace-pre-wrap break-words text-xs">{block.text}</pre>
                    <div className="flex flex-wrap gap-2 text-xs">
                      {([['include','Include teaching'],['exclude','Exclude exercise'],['unclear','Unclear']] as const)
                        .map(([action,label])=><button type="button" key={action} aria-pressed={choice===action}
                          className={'rounded border border-[var(--border-subtle)] px-2 py-1 ' +
                            (choice===action ? 'bg-[var(--accent-soft)] font-semibold' : '')}
                          onClick={()=>markBlock(block,action)}>{label}</button>)}
                    </div>
                  </div>
                </li>;
              })}
            </ol>
          </section> : mode === 'study' && reviewedPage.questionList
            ? <p className="text-sm">This apparent question list is withheld in study mode. Use transcription to review and include its extracted text.</p>
            : <div className="flex flex-wrap items-center gap-3 text-sm">
              <button type="button" className="underline" onClick={() => markPage('include')} aria-pressed={decisions.get(reviewedPage.key) === 'include'}>
                {mode === 'study' ? 'Include as teaching material' : 'Include extracted page'}
              </button>
              <button type="button" className="underline" onClick={() => markPage('exclude')} aria-pressed={decisions.get(reviewedPage.key) === 'exclude'}>Exclude this page</button>
            </div>}
        </div>}
        <button type="button" disabled={!excerpt.included.length} className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm disabled:opacity-50"
          onClick={() => chooseReviewFormat('exact')}>Review exact excerpt</button>
        {canOutline && <button type="button" disabled={!excerpt.included.length}
          className="ml-2 rounded-lg border border-[var(--border-subtle)] p-2 text-sm disabled:opacity-50"
          onClick={() => chooseReviewFormat('outline')}>Review structured outline</button>}
        {outline && <section aria-label="Structured study outline" className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
          <h4 className="text-sm font-semibold">Structured study outline</h4>
          <p className="text-xs">{outline.usedPieces} of {outline.approvedPieces} approved pieces used · {outline.usedPages} of {knownSelectedPages} known selected viewer pages used.</p>
          {unknownSelectedFiles>0 && <p className="text-xs">Selected viewer totals unknown for {unknownSelectedFiles} PDF {unknownSelectedFiles===1 ? 'slot' : 'slots'}.</p>}
          <LocalPdfStudyOutlineGroups items={outline.items} onChoose={chooseOutlineGroup} />
        </section>}
        {reviewText && <div className="space-y-2">
          {(excerpt.partial || skippedFiles > 0) && <p className="text-sm font-medium">{outline ? 'Partial source, not the entire PDF selection.' : 'Partial excerpt, not the entire PDF selection.'}</p>}
          <div>
            <label htmlFor={exactReviewTextId} className="block text-sm">{outline ? 'Exact outline text' : 'Exact text to copy'}</label>
            <textarea id={exactReviewTextId} readOnly dir="auto" value={reviewText}
              className="mt-1 block h-40 w-full rounded bg-[var(--bg-surface)] p-2 font-mono text-xs" />
          </div>
          <button type="button" className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm"
            onClick={() => void copyReviewedExcerpt()}>{outline ? 'Copy reviewed outline' : 'Copy reviewed excerpt'}</button>
          <p className="text-sm text-[var(--text-secondary)]">Paste into a new or existing note when ready. In Practice Tests or Flashcards, select that note and confirm the excerpt you want to use. This step creates nothing and does not assign a syllabus destination.</p>
          <button ref={openDraftButton} type="button" disabled={!canOpenReviewedPdfNoteDraft(reviewText)}
            onClick={openDraft} className="rounded-lg border border-[var(--border-subtle)] p-2 text-sm disabled:opacity-50">
            Open as note draft
          </button>
          {!canOpenReviewedPdfNoteDraft(reviewText) &&
            <p className="text-sm">Draft editor limit: {REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT.toLocaleString('en-US')} characters. Select fewer pages, or copy this exact {outline ? 'outline' : 'excerpt'} instead.</p>}
          {copyStatus && <p role="status" className="text-sm">{copyStatus}</p>}
        </div>}
        {structuredFixture && canOutline && <LocalPdfStructuredFixtureView
          key={ready.input.scope.runId+':'+fixtureRevision} review={excerpt} runId={ready.input.scope.runId}
          groups={outlineGroups} port={structuredFixture} knownSelectedPages={knownSelectedPages}
          unknownSelectedFiles={unknownSelectedFiles} isReviewCurrent={isFixtureReviewCurrent}
          onOpen={result=>{if (isFixtureReviewCurrent()) openSyntheticDraft(result);}} />}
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
