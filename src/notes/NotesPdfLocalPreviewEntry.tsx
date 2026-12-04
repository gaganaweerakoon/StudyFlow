import { FileSearch } from 'lucide-react';
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../firebase/AuthContext';
import type { PdfStudyNoteDestinationPath } from './pdfStudyNoteDestination';
import type { StructuredPdfStudyFixturePort } from './localPdfStructuredFixture';
import type { PdfStudyRunProvider } from './pdfStudyNoteRun';

const LocalPreviewModal = lazy(() => import('./NotesPdfLocalPreviewModal'));

type OpenScope = {
  readonly key: string;
  readonly workspaceId: string;
  readonly subjects: ReturnType<typeof useApp>['subjects'];
  readonly subjectId?: string;
  readonly notesChapter?: PdfStudyNoteDestinationPath;
  readonly testPorts?: NotesPdfPreviewTestPorts;
};

// The actual app supplies no provider. Only isolated test mounts should inject one.
export type NotesPdfPreviewTestPorts = {
  readonly provider?: PdfStudyRunProvider;
  readonly structuredFixture?: StructuredPdfStudyFixturePort;
  /** Also requires an explicit disposable AppProvider transport. */
  readonly reviewedNoteSave?: true;
  /** Test fixture page choices indexed by selected file. Never used without the injected provider. */
  readonly selectedViewerPages?: readonly (readonly number[] | undefined)[];
};

export function NotesPdfLocalPreviewEntry({ testPorts }: { readonly testPorts?: NotesPdfPreviewTestPorts }) {
  const { route, subjects, notesSyllabusScope, selectedNoteId, demo, durableWorkspace, preferences, saveReviewedNoteFixture } = useApp();
  const { user, authReady } = useAuth();
  const [opened, setOpened] = useState<OpenScope>();
  const trigger = useRef<HTMLButtonElement>(null);
  const { subjectId, unitId, chapterId } = notesSyllabusScope;

  const subjectMatches = subjectId ? subjects.filter(candidate => candidate.id === subjectId) : [];
  const subject = subjectMatches.length === 1 && !subjectMatches[0].archived ? subjectMatches[0] : undefined;
  const chapterMatches = chapterId ? subject?.chapters.filter(candidate => candidate.id === chapterId) ?? [] : [];
  const chapter = chapterMatches.length === 1 && !chapterMatches[0].archived ? chapterMatches[0] : undefined;
  // The existing chapter filter can omit unitId. Require that the live parent
  // exists; never infer from a title or silently prefer a different selected unit.
  const expectedUnitId = unitId || chapter?.unitId;
  const unitMatches = expectedUnitId ? subject?.units?.filter(candidate => candidate.id === expectedUnitId) ?? [] : [];
  const unit = unitMatches.length === 1 && !unitMatches[0].archived ? unitMatches[0] : undefined;
  const validPlacement = (!subjectId || !!subject) && (!unitId || !!unit) &&
    (!chapterId || !!chapter && !!unit && chapter.unitId === unit.id);
  const desktopAccount = durableWorkspace ? preferences.googleAccount?.id : undefined;
  const canOpen = route === 'notes' && authReady && (demo || !!user?.uid || !!desktopAccount) && validPlacement;
  // IDs, not labels, establish scope. Subjects reference changes also invalidate a preview
  // after a live catalogue replacement, including a same-ID workspace restore.
  const key = JSON.stringify([route, authReady, demo, durableWorkspace, user?.uid, desktopAccount,
    subjectId, unitId, chapterId, selectedNoteId]);
  const active = canOpen && opened && opened.key === key && opened.subjects === subjects && opened.testPorts === testPorts ? opened : undefined;

  useLayoutEffect(() => {
    if (opened && !active) setOpened(undefined);
  }, [opened, active]);

  if (!canOpen) return null;
  const close = () => {
    setOpened(undefined);
    window.requestAnimationFrame(() => trigger.current?.focus());
  };
  return <>
    <button
      ref={trigger}
      type="button"
      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
      onClick={() => setOpened({ key, workspaceId: crypto.randomUUID(), subjects, subjectId: subject?.id, testPorts,
        ...(!testPorts?.provider && subject && unit && chapter && {
          notesChapter:Object.freeze({subjectId:subject.id,unitId:unit.id,chapterId:chapter.id}),
        }),
      })}
    >
      <FileSearch className="h-3.5 w-3.5" aria-hidden="true" /> Inspect PDFs
    </button>
    {active && <Suspense fallback={<p role="status" className="text-xs text-[var(--text-muted)]">Opening PDF inspection…</p>}>
      <LocalPreviewModal
        key={active.workspaceId}
        workspaceId={active.workspaceId}
        subjectId={active.subjectId}
        subjects={active.subjects}
        notesChapter={active.notesChapter}
        onClose={close}
        provider={active.testPorts?.provider}
        structuredFixture={active.testPorts?.structuredFixture}
        saveReviewedNoteFixture={active.testPorts?.reviewedNoteSave === true ? saveReviewedNoteFixture : undefined}
        selectedViewerPages={active.testPorts?.selectedViewerPages}
      />
    </Suspense>}
  </>;
}
