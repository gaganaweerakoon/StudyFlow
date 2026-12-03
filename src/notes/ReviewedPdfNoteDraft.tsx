import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { revalidatePdfStudyNoteDestination, type PdfStudyNoteSyllabusSubject } from './pdfStudyNoteDestination';
import {
  listReviewedPdfNoteDestinations, verifyExplicitReviewedPdfNoteDestination,
  REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT, REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT, type ReviewedPdfNoteDraftSeed,
} from './reviewedPdfNoteDraft';

const editorClass = 'mt-1 block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2';
const smallButton = 'rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-sm disabled:opacity-50';

export default function ReviewedPdfNoteDraft({
  seed, subjects, discardRequested, onRequestDiscard, onKeepEditing, onDiscard,
}: {
  readonly seed: ReviewedPdfNoteDraftSeed;
  readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
  readonly discardRequested: boolean;
  readonly onRequestDiscard: () => void;
  readonly onKeepEditing: () => void;
  readonly onDiscard: () => void;
}) {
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
  const unitOptions = catalogue.find(subject => subject.id === subjectId)?.units ?? [];
  const chapterOptions = unitOptions.find(unit => unit.id === unitId)?.chapters ?? [];
  const currentPath = {subjectId, unitId, chapterId};

  const rechecked = confirmed && chapterOptions.some(chapter => chapter.id === chapterId)
    ? revalidatePdfStudyNoteDestination(subjects, seed.scope, currentPath, confirmed.binding) : undefined;
  const liveConfirmation = rechecked?.status === 'ready' ? rechecked : undefined;

  useLayoutEffect(() => {titleInput.current?.focus();}, []);
  useLayoutEffect(() => {
    if (discardRequested) keepEditing.current?.focus();
    else if (previouslyConfirming.current) discardTrigger.current?.focus();
    previouslyConfirming.current = discardRequested;
  }, [discardRequested]);

  return <section aria-label="Unsaved PDF note draft editor" className="space-y-4 p-5">
    <p className="rounded-lg border border-[var(--border-subtle)] p-3 text-sm">
      Unsaved draft. Edits are kept only while this editor is open; changing workspace, account or Notes context discards them.
      Saving and assigning this draft are not available here.
    </p>
    <p aria-label="Draft source coverage" className="text-sm">
      {seed.mode === 'study' ? 'Study excerpt' : 'Extracted-text transcription'} · {seed.includedPages} included of {seed.inspectedSelectionPages} viewer pages
      {seed.unavailablePages ? ` · ${seed.unavailablePages} unavailable` : ''}
      {seed.excludedFiles ? ` · ${seed.excludedFiles} PDF files excluded` : ''}
      {seed.partial ? ' · Partial source' : ' · Extracted text only'}
    </p>
    {discardRequested ? <div role="group" aria-label="Confirm discarding unsaved draft" className="rounded-lg border border-[var(--border-subtle)] p-3">
      <p className="mb-3 text-sm">Discard this draft and return to the PDF review? Unsaved edits and the draft destination will be lost.</p>
      <div className="flex flex-wrap gap-2">
        <button ref={keepEditing} type="button" onClick={onKeepEditing} className={smallButton}>Keep editing</button>
        <button type="button" onClick={onDiscard} className={smallButton}>Discard and return to PDF review</button>
      </div>
    </div> : <>
      <label className="block text-sm">Draft title
        <input ref={titleInput} value={title} maxLength={REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT}
          onChange={event => setTitle(event.currentTarget.value)} className={editorClass} />
      </label>
      <label className="block text-sm">Draft body
        <textarea value={body} maxLength={REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT}
          onChange={event => setBody(event.currentTarget.value)} className={editorClass + ' h-52 font-mono'} />
      </label>
      <fieldset className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-sm font-medium">Optional syllabus destination for this draft</legend>
        <p className="text-sm">Choose an existing subject, unit and chapter, then confirm. Nothing is assigned or created in StudyFlow.</p>
        {catalogue.length === 0 && <p className="text-sm">No unambiguous active chapter destination is available in this scope.</p>}
        <label className="block text-sm">Draft subject
          <select value={subjectId} onChange={event => {
            setSubject(event.target.value); setUnit(''); setChapter(''); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a subject</option>
            {catalogue.map(subject => <option value={subject.id} key={subject.id}>{subject.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Draft unit
          <select value={unitId} disabled={!subjectId} onChange={event => {
            setUnit(event.target.value); setChapter(''); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a unit</option>
            {unitOptions.map(unit => <option value={unit.id} key={unit.id}>{unit.label}</option>)}
          </select>
        </label>
        <label className="block text-sm">Draft chapter
          <select value={chapterId} disabled={!unitId} onChange={event => {
            setChapter(event.target.value); setConfirmed(undefined);
          }} className={editorClass}>
            <option value="">Choose a chapter</option>
            {chapterOptions.map(chapter => <option value={chapter.id} key={chapter.id}>{chapter.label}</option>)}
          </select>
        </label>
        <button type="button" className={smallButton} disabled={!chapterId} onClick={() => {
          setConfirmed(verifyExplicitReviewedPdfNoteDestination(subjects, seed.scope, currentPath));
        }}>Confirm draft destination</button>
        <p role="status" className="text-sm">{liveConfirmation
          ? 'Draft destination: ' + [liveConfirmation.display.subject, liveConfirmation.display.unit, liveConfirmation.display.chapter].join(' → ')
          : 'No destination selected for this draft.'}</p>
      </fieldset>
      <button ref={discardTrigger} type="button" onClick={onRequestDiscard} className={smallButton}>Discard draft</button>
    </>}
  </section>;
}
