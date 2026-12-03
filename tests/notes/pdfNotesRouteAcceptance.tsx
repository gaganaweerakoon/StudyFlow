// Only this harness injects synthetic auth and a synthetic Notes preview provider.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { AppProvider, useApp, type WorkspacePersistence } from '../../src/context/AppContext';
import { NotesView } from '../../src/components/views/NotesView';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import { computeWorkspaceBackupFingerprint, sanitizeWorkspaceForBackup } from '../../src/integrations/googleDrive/serializer';
import type { PdfStudyRunProvider } from '../../src/notes/pdfStudyNoteRun';
import { SyntheticPreviewAuth } from './pdfNotesRouteTestPorts';
import { consentTestSelection, useSyntheticConsent } from './pdfNotesConsentFixture';

const subject = {
  ...INITIAL_SUBJECTS[0], id: 'synthetic-subject-id', name: 'Test subject',
  units: [{id: 'synthetic-unit-id', title: 'Unit'}],
  chapters: [
    {id: 'private-chapter-one', unitId: 'synthetic-unit-id', title: 'Same chapter title', topics: []},
    {id: 'private-chapter-two', unitId: 'synthetic-unit-id', title: 'Same chapter title', topics: []},
    {id: 'draft-active', unitId: 'synthetic-unit-id', title: 'Distinct verified chapter', topics: []},
    {id: 'draft-archived', unitId: 'synthetic-unit-id', title: 'Archived draft chapter', topics: [], archived: true},
  ],
};
const scope = (chapterId: string) => ({subjectId: subject.id, unitId: subject.units[0].id, chapterId});
const browserRestore = new URLSearchParams(location.search).get('restore') === 'browser';
let workspaceWrites = 0;
const workspace: WorkspacePersistence = {
  initial: {subjects: [subject], notes: [], folders: []} as unknown as WorkspacePersistence['initial'],
  writer: {flush: async () => {}, save: async () => {workspaceWrites++;}},
};

declare global {
  interface Window {
    __PDF_NOTES_ROUTE_FIXTURE__?: {
      setChapter: (chapterId: string) => void;
      setAccount: (uid: string | null, authReady: boolean) => void;
      leaveNotes: () => void;
      returnToNotes: () => void;
      release: (call: number) => void;
      swapProvider: () => void;
      restoreSameIds: () => Promise<{before: number; after: number; sameIds: boolean; payloadChanged: boolean}>;
      initializeBrowserWorkspace: () => Promise<void>;
      trace: () => readonly unknown[];
      aborted: () => readonly number[];
      writes: () => number;
      noteCount: () => number;
    };
  }
}

function RouteFixture() {
  const app = useApp();
  const consent = useSyntheticConsent();
  const [session, setSession] = useState<{authReady: boolean; user: {uid: string} | null}>({
    authReady: true, user: {uid: 'fixture-auth-account-a'},
  });
  const [providerGeneration, setProviderGeneration] = useState(0);
  const trace = useRef<unknown[]>([]);
  const aborted = useRef<number[]>([]);
  const held = useRef(new Map<number, () => void>());
  const provider = useMemo<PdfStudyRunProvider>(() => (request, signal) => {
    const number = trace.current.push(request);
    signal.addEventListener('abort', () => aborted.current.push(number), {once: true});
    const canary = request.chunks.map(chunk => chunk.text).join(' ').includes('REPLACEMENT_ROUTE_CANARY')
      ? 'Fresh REPLACEMENT_ROUTE_CANARY' : 'Old ROUTE_STALE_CANARY';
    return new Promise(resolve => held.current.set(number, () => {
      held.current.delete(number);
      resolve({finishReason: 'STOP', response: {
        batchId: request.batchId,
        chunks: request.chunks.map(({chunkId}) => ({chunkId, disposition: 'noted'})),
        sections: [{kind: 'concept', heading: 'Injected preview', paragraphs: [canary],
          chunkIds: request.chunks.map(({chunkId}) => chunkId)}],
      }});
    }));
  }, [providerGeneration]);
  const mode = new URLSearchParams(location.search).get('provider');
  const ports = useMemo(() => mode === 'test' ? {provider} : mode === 'consent'
    ? {provider: consent.provider, selectedViewerPages: consentTestSelection} : undefined,
  [mode, provider, consent.provider]);

  useEffect(() => {app.setRoute('notes');}, []);
  useEffect(() => {
    if (app.route === 'notes') app.setNotesSyllabusScope(scope('private-chapter-one'));
  }, [app.route]);

  function ids(snapshot: ReturnType<typeof app.getBackupWorkspaceState>['snapshot']) {
    return JSON.stringify(snapshot.subjects.map(item => [item.id, item.units?.map(unit => unit.id),
      item.chapters.map(chapter => [chapter.id, chapter.unitId, chapter.title])]));
  }

  async function restoreSyntheticWorkspace(initializing: boolean) {
    const before = app.getBackupWorkspaceState();
    const source = initializing ? [subject] : before.snapshot.subjects;
    const payload = sanitizeWorkspaceForBackup({...before.snapshot, subjects: source.map(item => ({
      ...item,
      instructor: initializing ? 'fixture version A' : 'fixture version B',
    }))});
    await app.restoreWorkspaceFromBackup(payload, {
      expectedRevision: before.revision, expectedWorkspaceHash: computeWorkspaceBackupFingerprint(before.snapshot),
    }, async () => { /* Synthetic local connection verification only. */ });
    const after = app.getBackupWorkspaceState();
    return {
      before: before.revision, after: after.revision, sameIds: ids(before.snapshot) === ids(after.snapshot),
      payloadChanged: computeWorkspaceBackupFingerprint(before.snapshot) !== computeWorkspaceBackupFingerprint(after.snapshot),
    };
  }

  useEffect(() => {
    window.__PDF_NOTES_ROUTE_FIXTURE__ = {
      setChapter: chapterId => app.setNotesSyllabusScope(scope(chapterId)),
      setAccount: (uid, ready) => setSession({authReady: ready, user: uid ? {uid} : null}),
      leaveNotes: () => app.setRoute('tasks'),
      returnToNotes: () => {app.setRoute('notes'); app.setNotesSyllabusScope(scope('private-chapter-one'));},
      release: call => { const finish = held.current.get(call); if (!finish) throw new Error('Call is not held'); finish(); },
      swapProvider: () => setProviderGeneration(current => current + 1),
      restoreSameIds: () => restoreSyntheticWorkspace(false),
      initializeBrowserWorkspace: async () => {await restoreSyntheticWorkspace(true);},
      trace: () => trace.current,
      aborted: () => aborted.current,
      writes: () => workspaceWrites,
      noteCount: () => app.notes.length,
    };
    return () => { delete window.__PDF_NOTES_ROUTE_FIXTURE__; };
  }, [app]);

  return <SyntheticPreviewAuth value={session}>
    {mode === 'consent' && consent.surface}
    <p data-testid="active-scope">{app.notesSyllabusScope.chapterId ?? 'none'}</p>
    <p data-testid="active-chapter-title">{subject.chapters.find(chapter => chapter.id === app.notesSyllabusScope.chapterId)?.title}</p>
    {app.route === 'notes' ? <NotesView pdfPreviewTestPorts={ports} /> : <h1>Different route</h1>}
  </SyntheticPreviewAuth>;
}

const root = createRoot(document.getElementById('root')!);
if (browserRestore) {
  const uid = 'fixture-auth-account-a';
  void openBrowserWorkspace(uid).then(opened => {
    root.render(<AppProvider workspace={opened} browserUserId={uid}><RouteFixture /></AppProvider>);
  });
} else {
  root.render(<AppProvider workspace={workspace}><RouteFixture /></AppProvider>);
}
