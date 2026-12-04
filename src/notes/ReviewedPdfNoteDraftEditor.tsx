import { formatViewerRanges } from './localPdfReviewLedger';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { revalidatePdfStudyNoteDestination, type PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import {
  listReviewedPdfNoteDestinations, prepareReviewedPdfNoteMarkdown, suggestCurrentReviewedPdfNoteChapter, verifyExplicitReviewedPdfNoteDestination,
  REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT, REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT, type ReviewedPdfNoteDraftSeed, type ReviewedPdfNoteMarkdown,
} from './reviewedPdfNoteDraft';

import type { ReviewedNoteFixtureOutcome, ReviewedNoteFixtureRequest } from './reviewedNoteFixtureSave';

const editorClass = 'mt-1 block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2';
const smallButton = 'rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-sm disabled:opacity-50';

export default function ReviewedPdfNoteDraft({
  seed, subjects, discardRequested, returnToNotes, onRequestDiscard, onRequestReturnToNotes, onKeepEditing, onDiscard,
  fixtureSave, onFixtureGuardChange, onReturnAfterVerifiedSave,
}: {
  readonly seed: ReviewedPdfNoteDraftSeed;
  readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
  readonly discardRequested: boolean;
  readonly returnToNotes: boolean;
  readonly onRequestDiscard: () => void;
  readonly onRequestReturnToNotes: () => void;
  readonly onKeepEditing: () => void;
  readonly onDiscard: () => void;
  readonly fixtureSave?: (request: ReviewedNoteFixtureRequest) => Promise<ReviewedNoteFixtureOutcome>;
  readonly onFixtureGuardChange: (locked: boolean) => void;
  readonly onReturnAfterVerifiedSave: () => void;
}) {
  const mounted = useRef(false);
  const saveBusy = useRef(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'pending' | 'blocked' | 'saved'>('idle');
  const locked = saveState === 'saving' || saveState === 'pending' || saveState === 'saved';
  const portableText = useRef<HTMLTextAreaElement>(null);
  const exportVersion = useRef(0);
  const clipboardBusy = useRef(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const [reviewedExport, setReviewedExport] = useState<Extract<ReviewedPdfNoteMarkdown, {status: 'ready'}>>();
  const [copyResult, setCopyResult] = useState<'copied' | 'failed'>();
  const liveExport = useRef<typeof reviewedExport>(undefined);
  const titleInput = useRef<HTMLInputElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const discardTrigger = useRef<HTMLButtonElement>(null);
  const previouslyConfirming = useRef(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState(seed.text);
  const [subjectId, setSubject] = useState('');
  const [unitId, setUnit] = useState('');
  const [chapterId, setChapter] = useState('');
  const [confirmed, setConfirmed] = useState<ReturnType<typeof verifyExplicitReviewedPdfNoteDestination>>();
  const catalogue = useMemo(() => listReviewedPdfNoteDestinations(subjects, seed.scope), [subjects, seed.scope]);
  const suggestion = useMemo(() => suggestCurrentReviewedPdfNoteChapter(subjects,seed.scope,seed.suggestedNotesChapter), [subjects,seed]);
  const unitOptions = catalogue.find(subject => subject.id === subjectId)?.units ?? [];
  const chapterOptions = unitOptions.find(unit => unit.id === unitId)?.chapters ?? [];
  const currentPath = {subjectId, unitId, chapterId};

  const rechecked = confirmed && chapterOptions.some(chapter => chapter.id === chapterId)
    ? revalidatePdfStudyNoteDestination(subjects, seed.scope, currentPath, confirmed.binding) : undefined;
  const liveConfirmation = rechecked?.status === 'ready' ? rechecked : undefined;

  const currentExport = useMemo(() => prepareReviewedPdfNoteMarkdown({
    seed, title, body, subjects, selection: {subjectId, unitId, chapterId}, confirmed,
  }), [seed, title, body, subjects, subjectId, unitId, chapterId, confirmed]);
  const reviewed = currentExport === reviewedExport ? reviewedExport : undefined;
  const exportBlocked = {
    blank_title: 'Enter a title before reviewing the Markdown.',
    blank_body: 'Enter note text before reviewing the Markdown.',
    over_limit: 'The edited draft exceeds the editor limit.',
    destination_unconfirmed: 'Confirm the selected syllabus destination, or clear the subject to export without a destination.',
  };
  useLayoutEffect(() => {
    liveExport.current = discardRequested ? undefined : reviewed;
    exportVersion.current++;
    return () => {liveExport.current = undefined; exportVersion.current++;};
  }, [reviewed, discardRequested]);
  useLayoutEffect(() => {
    if (reviewed && !discardRequested) portableText.current?.focus();
  }, [reviewed, discardRequested]);

  function selectSuggestedNotesChapter() {
    if (locked || discardRequested) return;
    const present = suggestCurrentReviewedPdfNoteChapter(subjects,seed.scope,seed.suggestedNotesChapter);
    if (!present) return;
    invalidateExport();
    setConfirmed(undefined);
    setSubject(present.path.subjectId);
    setUnit(present.path.unitId);
    setChapter(present.path.chapterId);
  }

  function invalidateExport() {
    exportVersion.current++;
    liveExport.current = undefined;
    setReviewedExport(undefined);
    setCopyResult(undefined);
  }

  async function saveFixtureDraft(resume: boolean) {
    if (!fixtureSave || !reviewed?.hasDestination || !liveConfirmation || saveBusy.current ||
        discardRequested || saveState === 'saved') return;
    saveBusy.current = true;
    onFixtureGuardChange(true);
    setSaveState('saving');
    const version = exportVersion.current;
    const isCurrent = () => mounted.current && liveExport.current === reviewed && exportVersion.current === version;
    try {
      const saved = await fixtureSave({
        resume, scope: seed.scope, isCurrent,
        draft: {title, content: body, destination: {...currentPath}},
      });
      if (isCurrent()) {
        setSaveState(saved.status);
        onFixtureGuardChange(saved.status === 'pending');
      } else if (mounted.current) {
        setSaveState('pending');
      }
    } catch {
      if (mounted.current) setSaveState('pending');
    } finally { saveBusy.current = false; }
  }

  async function copyEditedDraft() {
    if (!reviewed || liveExport.current !== reviewed || clipboardBusy.current) return;
    const version = exportVersion.current;
    clipboardBusy.current = true;
    setCopyBusy(true);
    setCopyResult(undefined);
    const stillCurrent = () => liveExport.current === reviewed && exportVersion.current === version;
    try {
      // An explicit clipboard write cannot be cancelled after dispatch. A later
      // edit, discard or context change only suppresses the stale receipt.
      await navigator.clipboard.writeText(reviewed.text);
      if (stillCurrent()) setCopyResult('copied');
    } catch {
      if (stillCurrent()) {
        setCopyResult('failed');
        portableText.current?.focus();
        portableText.current?.select();
      }
    } finally {
      clipboardBusy.current = false;
      if (mounted.current) setCopyBusy(false);
    }
  }

  useLayoutEffect(() => {
    mounted.current = true;
    titleInput.current?.focus();
    return () => {mounted.current = false;};
  }, []);
  useLayoutEffect(() => {
    if (discardRequested) keepEditing.current?.focus();
    else if (previouslyConfirming.current) discardTrigger.current?.focus();
    previouslyConfirming.current = discardRequested;
  }, [discardRequested]);

  return <section aria-label="Unsaved PDF note draft editor" className="space-y-4 p-5">
    <p className="rounded-lg border border-[var(--border-subtle)] p-3 text-sm">
      {fixtureSave ? 'Disposable fixture: only an explicitly reviewed draft can be tested against the isolated save transport.'
        : 'Unsaved draft. Edits are kept only while this editor is open; changing workspace, account or Notes context discards them. Saving and assigning this draft are not available here.'}
    </p>
    <p aria-label="Draft source coverage" className="text-sm">
      {seed.syntheticCoverage ? 'Synthetic structured draft' : seed.outlineCoverage ? 'Structured study outline' : seed.mode === 'study' ? 'Study excerpt' : 'Extracted-text transcription'} · {seed.localEvidence
        ? seed.includedPages + ' approved · Attempted ' + seed.localEvidence.coverage.inspected + ' of ' +
          seed.localEvidence.coverage.knownViewerPages + ' known viewer pages'
        : seed.includedPages + ' included of ' + seed.inspectedSelectionPages + ' viewer pages'}
      {seed.unavailablePages ? ` · ${seed.unavailablePages} unavailable` : ''}
      {seed.localEvidence?.coverage.capped ? ` · ${seed.localEvidence.coverage.capped} capped` : ''}
      {seed.localEvidence?.coverage.notSelected ? ` · ${seed.localEvidence.coverage.notSelected} not selected` : ''}
      {seed.localEvidence?.coverage.notInspected ? ` · ${seed.localEvidence.coverage.notInspected} not inspected` : ''}
      {seed.excludedFiles ? ` · ${seed.excludedFiles} PDF files excluded` : ''}
      {seed.partial ? ' · Partial source' : ' · Extracted text only'}
    </p>
    {seed.syntheticCoverage && <p className="text-xs">Synthetic coverage: {seed.syntheticCoverage.used} of {seed.syntheticCoverage.approved} approved pieces verified. No live model was used.</p>}
    {seed.outlineCoverage && <p className="text-xs">
      Original outline: {seed.outlineCoverage.usedPieces} of {seed.outlineCoverage.approvedPieces} approved pieces used across {seed.includedPages} of {seed.outlineCoverage.knownSelectedPages} known selected viewer pages.
      {seed.outlineCoverage.unknownSelectedFiles>0 && <> Selected viewer totals unknown for {seed.outlineCoverage.unknownSelectedFiles} PDF {seed.outlineCoverage.unknownSelectedFiles===1 ? 'slot' : 'slots'}.</>}
    </p>}
    {seed.localEvidence && <details aria-label="Reviewed PDF sources" className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
      <summary className="cursor-pointer font-medium">Reviewed PDF sources</summary>
      {seed.localEvidence.unknownPageTotals > 0 && <p>Viewer totals unknown for {seed.localEvidence.unknownPageTotals} PDF slots.</p>}
      <ul className="mt-2 space-y-1">
        {seed.localEvidence.rows.map(row => <li key={row.fileNumber} className="break-words">
          PDF {row.fileNumber}: {row.name} · {row.approved.length
            ? 'Viewer pages ' + formatViewerRanges(row.approved) + ' approved'
            : 'No complete viewer pages approved'}
          {!!row.partialApproved?.length && <ul className="mt-1 list-disc pl-4">
            {row.partialApproved.map(part=> <li key={part.viewerPage}>
              Viewer page {part.viewerPage}: text blocks {part.blocks.map(block=>block.number).join(', ')} approved (partial page)
            </li>)}
          </ul>}
        </li>)}
      </ul>
      <p className="mt-2 text-[var(--text-secondary)]">These ranges describe the original review, not later edits to your draft.</p>
    </details>}
    {discardRequested ? <div role="group" aria-label="Confirm discarding unsaved draft" className="rounded-lg border border-[var(--border-subtle)] p-3">
      <p className="mb-3 text-sm">Discard this draft and return to {returnToNotes ? 'Notes' : 'the PDF review'}? Unsaved edits and the draft destination will be lost.</p>
      <div className="flex flex-wrap gap-2">
        <button ref={keepEditing} type="button" onClick={onKeepEditing} className={smallButton}>Keep editing</button>
        <button type="button" onClick={onDiscard} className={smallButton}>{returnToNotes ? 'Discard draft and return to Notes' : 'Discard and return to PDF review'}</button>
      </div>
    </div> : <>
      <label className="block text-sm">Draft title
        <input ref={titleInput} value={title} readOnly={locked} maxLength={REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT}
          onChange={event => {invalidateExport(); setTitle(event.currentTarget.value);}} className={editorClass} />
      </label>
      <label className="block text-sm">Draft body
        <textarea value={body} readOnly={locked} maxLength={REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT}
          onChange={event => {invalidateExport(); setBody(event.currentTarget.value);}} className={editorClass + ' h-52 font-mono'} />
      </label>
      <fieldset disabled={locked} className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-sm font-medium">Optional syllabus destination for this draft</legend>
        <p className="text-sm">Choose an existing subject, unit and chapter, then confirm. Nothing is assigned or created in StudyFlow.</p>
        {catalogue.length === 0 && <p className="text-sm">No unambiguous active chapter destination is available in this scope.</p>}
        {suggestion && <div aria-label="Current Notes chapter suggestion" className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
          <p>Current Notes chapter: {suggestion.display.subject} → {suggestion.display.unit} → {suggestion.display.chapter}</p>
          <button type="button" disabled={locked} onClick={selectSuggestedNotesChapter} className="mt-1 underline">Use current Notes chapter</button>
          <p className="mt-1 text-[var(--text-secondary)]">This fills the fields only. Confirm the destination separately.</p>
        </div>}
        <label className="block text-sm">Draft subject
          <select value={subjectId} onChange={event => {
            invalidateExport(); setSubject(event.target.value); setUnit(''); setChapter(''); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a subject</option>
            {catalogue.map(subject => <option value={subject.id} key={subject.id}>{subject.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Draft unit
          <select value={unitId} disabled={!subjectId} onChange={event => {
            invalidateExport(); setUnit(event.target.value); setChapter(''); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a unit</option>
            {unitOptions.map(unit => <option value={unit.id} key={unit.id}>{unit.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Draft chapter
          <select value={chapterId} disabled={!unitId} onChange={event => {
            invalidateExport(); setChapter(event.target.value); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a chapter</option>
            {chapterOptions.map(chapter => <option value={chapter.id} key={chapter.id}>{chapter.label}</option>)}
          </select>
        </label>
        <button type="button" className={smallButton} disabled={!chapterId} onClick={() => {
          invalidateExport();
          setConfirmed(verifyExplicitReviewedPdfNoteDestination(subjects, seed.scope, currentPath));
        }}>Confirm draft destination</button>
        <p role="status" className="text-sm">{liveConfirmation
          ? 'Draft destination: ' + [liveConfirmation.display.subject, liveConfirmation.display.unit, liveConfirmation.display.chapter].join(' → ')
          : 'No destination selected for this draft.'}</p>
      </fieldset>
      <section aria-label="Portable Markdown export" className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <h3 className="text-sm font-semibold">Export edited note as Markdown</h3>
        <p className="text-sm">Review your edited text and syllabus reference before copying. Copying does not create a note or assign a chapter.</p>
        {currentExport.status !== 'ready' && <p className="text-sm">{exportBlocked[currentExport.status]}</p>}
        <button type="button" className={smallButton} disabled={locked || currentExport.status !== 'ready'} onClick={() => {
          if (currentExport.status !== 'ready') return;
          setCopyResult(undefined);
          setReviewedExport(currentExport);
        }}>{currentExport.status === 'ready' && !currentExport.hasDestination ? 'Review unplaced Markdown' : 'Review edited Markdown'}</button>
        {reviewed && <>
          <label className="block text-sm">Exact portable Markdown
            <textarea ref={portableText} readOnly value={reviewed.text} className={editorClass + ' h-40 font-mono'} />
          </label>
          <button type="button" className={smallButton} disabled={locked || copyBusy} onClick={() => void copyEditedDraft()}>
            {copyBusy ? 'Copying…' : 'Copy edited draft'}
          </button>
          {copyResult && <p role="status" className="text-sm">{copyResult === 'copied'
            ? 'Edited Markdown copied to the clipboard. Nothing was saved in StudyFlow.'
            : 'Clipboard access failed. The Markdown is selected above; copy it manually.'}</p>}
          <button type="button" className={smallButton} disabled={locked} onClick={onRequestReturnToNotes}>Return to Notes</button>
          <p className="text-sm">After copying, open Notes and create a note manually. Paste the Markdown and choose the syllabus destination there if needed. In Practice Tests or Flashcards, select that note and explicitly choose an excerpt to generate from.</p>
        </>}
      </section>
      {fixtureSave && <section aria-label="Disposable fixture save" className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <p className="text-sm">Test save stores the edited title and body, not the portable export wrapper.</p>
        {(saveState === 'idle' || saveState === 'blocked') && <button type="button" className={smallButton}
          disabled={!reviewed?.hasDestination || !liveConfirmation || copyBusy}
          onClick={() => void saveFixtureDraft(false)}>Save reviewed note in fixture</button>}
        {saveState === 'saving' && <p role="status">Checking the isolated save. No receipt yet.</p>}
        {saveState === 'blocked' && <p role="status">The isolated save could not start. Your draft remains editable.</p>}
        {saveState === 'pending' && <>
          <p role="status">Save verification pending. The draft is held; this is not a save receipt.</p>
          <button type="button" className={smallButton} onClick={() => void saveFixtureDraft(true)}>Check pending fixture save</button>
        </>}
        {saveState === 'saved' && <>
          <p role="status">Verified and saved in the disposable workspace.</p>
          <button type="button" className={smallButton} onClick={onReturnAfterVerifiedSave}>Return to Notes after verified save</button>
        </>}
      </section>}
      <button ref={discardTrigger} type="button" disabled={locked} onClick={onRequestDiscard} className={smallButton}>Discard draft</button>
    </>}
  </section>;
}
