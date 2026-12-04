// Only this harness injects synthetic auth and a synthetic Notes preview provider.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { AppProvider, useApp, type WorkspacePersistence } from '../../src/context/AppContext';
import { NotesView } from '../../src/components/views/NotesView';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import { computeWorkspaceBackupFingerprint, sanitizeWorkspaceForBackup } from '../../src/integrations/googleDrive/serializer';
import type { StructuredPdfStudyFixturePort } from '../../src/notes/localPdfStructuredFixture';
import type { PdfStudyRunProvider,PdfStudyRunProviderRequest } from '../../src/notes/pdfStudyNoteRun';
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
    __pdfNotesReviewedApprove?: (request:PdfStudyRunProviderRequest)=>Promise<{ticket:string;csrf:string}>;
    __pdfNotesReviewedRevoke?: (ticket:string)=>Promise<void>;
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

function RouteFixture({structuredFixture=false,reviewedSendFixture=false}: {
  readonly structuredFixture?:boolean;readonly reviewedSendFixture?:boolean;
}) {
  const app = useApp();
  const consent = useSyntheticConsent();
  const [session, setSession] = useState<{authReady: boolean; user: {uid: string} | null}>({
    authReady: true, user: {uid: 'fixture-auth-account-a'},
  });
  const [providerGeneration, setProviderGeneration] = useState(0);
  const trace = useRef<unknown[]>([]);
  const aborted = useRef<number[]>([]);
  const held = useRef(new Map<number, () => void>());
  const workedCalls=useRef(0);
  const syntheticPort=useMemo<StructuredPdfStudyFixturePort>(()=>({
    generate(request,signal) {
      const number=trace.current.push(request);
      signal.addEventListener('abort',()=>aborted.current.push(number),{once:true});
      const {chunkId,text}=request.chunks[0];
      const ready=text.includes('STRUCTURED_WORK_SETUP') ? {
        kind:'worked_example',heading:'Hidden injected heading',chunkIds:[chunkId],
        setup:'Given 2 W over 80 s. STRUCTURED_WORK_SETUP',
        steps:['Multiply power by time. STRUCTURED_WORK_STEP'],
        conclusion:++workedCalls.current===1 ? 'Alternate 160 J WRONG_OTHER_CONCLUSION' : 'Energy is 160 J. STRUCTURED_WORK_CONCLUSION',
      } : {kind:'concept',heading:'Hidden injected heading',chunkIds:[chunkId],paragraphs:[text]};
      const result={finishReason:'STOP',response:{batchId:request.batchId,chunks:[{chunkId,disposition:'noted'}],sections:[ready]}};
      if (!text.includes('SYNTH_STALE_HOLD')) return Promise.resolve(result);
      return new Promise(resolve=>held.current.set(number,()=>{held.current.delete(number);resolve(result);}));
    },
  }),[]);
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
  const reviewedSendPort=useMemo<StructuredPdfStudyFixturePort>(()=>({
    reviewBeforeSend:true,
    async generate(request,signal) {
      signal.throwIfAborted();
      const issued=await window.__pdfNotesReviewedApprove?.(request);
      if (!issued) throw Error('No fixture approval');
      try {
        signal.throwIfAborted();
        const response=await fetch('/api/notes/pdf-study-batch',{
          method:'POST',credentials:'same-origin',signal,
          headers:{'Content-Type':'application/json','Authorization':'PdfFixture '+issued.ticket,'X-Pdf-Fixture-Csrf':issued.csrf},
          body:JSON.stringify(request),
        });
        if (!response.ok) throw Error('Synthetic host refused send');
        const settled=await response.json();
        signal.throwIfAborted();
        return settled;
      } finally {
        await window.__pdfNotesReviewedRevoke?.(issued.ticket);
      }
    },
  }),[]);
  const mode = new URLSearchParams(location.search).get('provider');
  const ports = useMemo(() => reviewedSendFixture ? {structuredFixture:reviewedSendPort} : structuredFixture ? {structuredFixture:syntheticPort} : mode === 'test' ? {provider} : mode === 'consent'
    ? {provider: consent.provider, selectedViewerPages: consentTestSelection} : undefined,
  [mode,provider,consent.provider,structuredFixture,syntheticPort,reviewedSendFixture,reviewedSendPort]);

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

const target=document.getElementById('root')!;
const structuredFixture=target.hasAttribute('data-structured-fixture');
const reviewedSendFixture=target.hasAttribute('data-reviewed-send-fixture');
const root = createRoot(target);
if (browserRestore) {
  const uid = 'fixture-auth-account-a';
  void openBrowserWorkspace(uid).then(opened => {
    root.render(<AppProvider workspace={opened} browserUserId={uid}><RouteFixture structuredFixture={structuredFixture} reviewedSendFixture={reviewedSendFixture} /></AppProvider>);
  });
} else {
  root.render(<AppProvider workspace={workspace}><RouteFixture structuredFixture={structuredFixture} reviewedSendFixture={reviewedSendFixture} /></AppProvider>);
}
