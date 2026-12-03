import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from '../../../src/context/AppContext';
import { NotesView } from '../../../src/components/views/NotesView';
import type { NoteItem } from '../../../src/types/studyflow';
import type { NotesPdfPreviewTestPorts } from '../../../src/notes/NotesPdfLocalPreviewEntry';
import { SyntheticPreviewAuth } from '../../../tests/notes/pdfNotesRouteTestPorts';
import './mounted.css';
import { createMountedNotesBridge, type MountedInvoke } from './bridge';
import { createNativeScenario, TASK } from './native-scenario';

const ports: NotesPdfPreviewTestPorts = Object.freeze({reviewedNoteSave: true});
const auth = {authReady: true, user: {uid: 'synthetic-mounted-notes-fixture'}} as const;
export const UNRELATED_TASK = TASK;
type NativeScenario = ReturnType<typeof createNativeScenario>;
type Bridge = Awaited<ReturnType<typeof createMountedNotesBridge>>;

declare global {
  interface Window {
    /** Loopback browser acceptance only, never a fallback for native boot. */
    __STUDYFLOW_MOUNTED_NOTES_TEST_INVOKE__?: MountedInvoke;
  }
}

function selectInvoke(): {invoke: MountedInvoke; native: boolean} {
  const tauri = (window as typeof window & {__TAURI__?: {core?: {invoke?: MountedInvoke}}}).__TAURI__;
  if (typeof tauri?.core?.invoke === 'function') {
    return {invoke:(command, args) => tauri.core!.invoke!(command, args), native:true};
  }
  const loopback = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  if (loopback && new URLSearchParams(location.search).get('synthetic-ipc') === '1' &&
      typeof window.__STUDYFLOW_MOUNTED_NOTES_TEST_INVOKE__ === 'function') {
    return {invoke:window.__STUDYFLOW_MOUNTED_NOTES_TEST_INVOKE__, native:false};
  }
  throw new Error('Mounted fixture host required');
}

function FixtureNotes({bridge, nativeScenario, recoveryVerified, publishNotes}: {
  bridge: Bridge; nativeScenario?: NativeScenario; recoveryVerified: boolean;
  publishNotes(value: readonly NoteItem[] | undefined): void;
}) {
  const app = useApp();
  const [closeState, setCloseState] = useState('Not requested');
  const scopeSet = useRef(false);
  const editable = bridge.phase === 'run' || (bridge.phase === 'recover' && recoveryVerified);
  const firstSubject = app.subjects[0];
  const firstUnit = firstSubject?.units?.[0];
  const firstChapter = firstSubject?.chapters.find(chapter => chapter.unitId === firstUnit?.id);
  useLayoutEffect(() => {
    app.setRoute('notes');
    // The native seed may be sparse. Hydrate real AppProvider defaults
    // through the normal, guarded ordinary lane before the reviewed save.
    if (bridge.phase === 'run' || bridge.phase === 'interrupt') app.setTheme(app.theme === 'dark' ? 'light' : 'dark');
  }, []);
  useLayoutEffect(() => {
    if (app.route !== 'notes' || scopeSet.current || !firstSubject || !firstUnit || !firstChapter) return;
    scopeSet.current = true;
    app.setNotesSyllabusScope({subjectId:firstSubject.id, unitId:firstUnit.id, chapterId:firstChapter.id});
  }, [app.route, firstSubject, firstUnit, firstChapter]);
  useLayoutEffect(() => {
    publishNotes(app.notes);
    return () => publishNotes(undefined);
  }, [app.notes, publishNotes]);

  useLayoutEffect(() => nativeScenario?.registerClose(() => bridge.verifyClose(app.saveWorkspace)),
    [app.saveWorkspace, bridge, nativeScenario]);

  function editUnrelatedTask() {
    if (!editable || app.tasks.some(task => task.title === UNRELATED_TASK)) return;
    app.addTask({
      title: UNRELATED_TASK, subjectId: firstSubject?.id ?? '', estimatedMinutes: 2, status: 'todo', priority: 'low',
      dueDate: '', dueLabel: '', description: 'Synthetic unrelated ordinary edit', subtasks: [],
    });
  }
  async function verifyClose() {
    setCloseState('Checking the serialized workspace lane');
    try {
      const verified = await bridge.verifyClose(app.saveWorkspace);
      setCloseState('Close state verified at revision ' + verified.revision);
    } catch { setCloseState('Close blocked: verification incomplete'); }
  }

  return <SyntheticPreviewAuth value={auth}>
    <main style={{height: '100vh', display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)'}}>
      <section aria-label="Synthetic fixture controls">
        <p role="status" data-testid="mounted-notes-phase">{bridge.phase}</p>
        {editable && <button type="button" onClick={editUnrelatedTask}>Add unrelated fixture task</button>}
        {bridge.phase === 'recover' && <p role="status" data-testid="mounted-notes-recovery">{recoveryVerified
          ? 'Cold recovery verified and unlocked.' : 'Cold recovery pending; no save receipt.'}</p>}
        {!nativeScenario && <button type="button" onClick={() => void verifyClose()}>Verify fixture close</button>}
        <p data-testid="mounted-notes-close">{closeState}</p>
        <p data-testid="mounted-notes-task">{app.tasks.find(task => task.title === UNRELATED_TASK)?.title ?? ''}</p>
        <p data-testid="mounted-notes-count">{app.notes.length}</p>
      </section>
      <div style={{minHeight: 0}} inert={bridge.phase === 'recover' && !recoveryVerified}>
        {app.route === 'notes' ? <NotesView pdfPreviewTestPorts={
          bridge.phase === 'run' || bridge.phase === 'interrupt' ? ports : undefined
        } /> : <p>Opening actual Notes…</p>}
      </div>
    </main>
  </SyntheticPreviewAuth>;
}

function FixtureRoot({bridge, nativeScenario, readNotes, publishNotes}: {
  bridge: Bridge; nativeScenario?: NativeScenario;
  readNotes(): readonly NoteItem[] | undefined;
  publishNotes(value: readonly NoteItem[] | undefined): void;
}) {
  const [mount, setMount] = useState({key:'startup', persistence:bridge.persistence});
  const [recoveryVerified, setRecoveryVerified] = useState(false);
  useEffect(() => {
    if (!nativeScenario) return;
    const recovery = bridge.coldRecovery;
    void nativeScenario.run(bridge.phase, readNotes, recovery ? {
      reference: recovery.reference,
      async hydrate() {
        const verified = await recovery.verifySnapshot();
        setMount({key:'verified-native-snapshot', persistence:verified});
      },
      async acknowledge() {
        await recovery.acknowledgeMounted();
        setRecoveryVerified(true);
      },
    } : undefined);
  }, [bridge, nativeScenario, readNotes]);
  return <AppProvider key={mount.key} workspace={mount.persistence}>
    <FixtureNotes bridge={bridge} nativeScenario={nativeScenario} recoveryVerified={recoveryVerified}
      publishNotes={publishNotes} />
  </AppProvider>;
}

async function main() {
  let latestNotes: readonly NoteItem[] | undefined;
  const publishNotes = (value: readonly NoteItem[] | undefined) => {latestNotes = value;};
  const selected = selectInvoke();
  const nativeScenario = selected.native ? createNativeScenario(selected.invoke) : undefined;
  try {
    const bridge = await createMountedNotesBridge(nativeScenario?.invoke ?? selected.invoke, () => latestNotes);
    const root = document.getElementById('root');
    if (!root) throw new Error('Missing fixture root');
    createRoot(root).render(<FixtureRoot bridge={bridge} nativeScenario={nativeScenario}
      publishNotes={publishNotes} readNotes={() => latestNotes} />);
  } catch (error) {
    if (nativeScenario) await nativeScenario.fail(error);
    throw error;
  }
}
void main().catch(() => {
  const root = document.getElementById('root');
  if (root) root.textContent = 'Mounted fixture unavailable: isolated host verification failed.';
});
