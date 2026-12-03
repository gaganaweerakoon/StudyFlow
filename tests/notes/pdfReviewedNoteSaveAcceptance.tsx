import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspacePersistence, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { NotesView } from '../../src/components/views/NotesView';
import { canonicalJsonSha256 } from '../../src/assistant/pdfNoteContinuation';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { NotesPdfPreviewTestPorts } from '../../src/notes/NotesPdfLocalPreviewEntry';
import {
  fixtureReviewedNote, sameReviewedNoteBinding, type ReviewedNoteFixtureBinding,
  type ReviewedNoteFixtureIntent, type ReviewedNoteFixtureTransport,
} from '../../src/notes/reviewedNoteFixtureSave';
import { SyntheticPreviewAuth } from './pdfNotesRouteTestPorts';

const subject = {
  ...INITIAL_SUBJECTS[0], id: 'fixture-subject', name: 'Acceptance chemistry',
  units: [{id: 'fixture-unit', title: 'Fixture unit'}],
  chapters: [
    {id: 'fixture-chapter', unitId: 'fixture-unit', title: 'Verified fixture chapter', topics: []},
    {id: 'other-chapter', unitId: 'fixture-unit', title: 'Different fixture chapter', topics: []},
  ],
};
const scope = {subjectId: subject.id, unitId: 'fixture-unit', chapterId: 'fixture-chapter'};
const mode = new URLSearchParams(location.search).get('cap');
const phase = new URLSearchParams(location.search).get('case');
const ports: NotesPdfPreviewTestPorts | undefined = mode === 'no-panel' ? undefined : {reviewedNoteSave: true};
const initial = {subjects: [subject], notes: [], folders: [], tasks: []} as unknown as WorkspaceSnapshot;
let disk = structuredClone(initial);
let revision = 7;
let writerRevision = revision;
let binding: ReviewedNoteFixtureBinding = {workspaceId: 'isolated-reviewed-note-workspace',generation: 1};
const writerBinding = {...binding};
let attempt: ReviewedNoteFixtureIntent | undefined;
let active: string | undefined;
let held: (() => void) | undefined;
let heldAck: (() => void) | undefined;
let lostAck = phase === 'lost-ack';
let corrupted = phase === 'corrupt';
let inspectFailures = phase === 'inspect-fails' ? 1 : 0;
const events: {event: string; revision: number; pending?: string}[] = [];
const record = (event: string) => events.push({event, revision, pending: active});
const fixtureSavedTitles = () => disk.notes.map(note => note.title);
const transport: ReviewedNoteFixtureTransport = {
  async readHead() { return {binding: {...binding}, revision, pendingOperationId: active, snapshotHash: canonicalJsonSha256(disk)}; },
  async submit(intent) {
    if (active || attempt || !sameReviewedNoteBinding(intent.binding, binding) || intent.revision !== revision) {
      throw new Error('synthetic CAS conflict');
    }
    attempt = structuredClone(intent);
    disk = {...disk, notes: [fixtureReviewedNote(intent), ...disk.notes]};
    revision++;
    active = intent.operationId;
    record('submit');
    if (phase !== 'lost-ack') await new Promise<void>(resolve => {held = resolve;});
    throw new Error('synthetic submit response lost after commit');
  },
  async inspect(intent) {
    record('inspect');
    if (inspectFailures-- > 0) throw new Error('synthetic readback outage');
    if (!attempt || !sameReviewedNoteBinding(intent.binding, binding) ||
        intent.operationId !== attempt.operationId || revision !== intent.revision + 1) throw new Error('synthetic proof unavailable');
    const note = disk.notes.find(x => x.id === 'notebook-import-' + intent.operationId);
    if (!note) throw new Error('synthetic exact note absent');
    return { binding: {...binding}, revision, operationId: intent.operationId,
      note: structuredClone(corrupted ? {...note, content: 'tampered proof'} : note) };
  },
  async acknowledge(proof) {
    if (proof.operationId !== active || !sameReviewedNoteBinding(binding, proof.binding) ||
        !window.__mountedNoteSaveFixture?.liveNoteIds().includes(proof.note.id)) throw new Error('missing actual AppProvider merge');
    record('ack');
    if (phase === 'held-ack') await new Promise<void>(resolve => {heldAck = resolve;});
    active = undefined;
    writerRevision = proof.revision;
    if (lostAck) {lostAck = false; throw new Error('synthetic ACK response lost');}
  },
};
const workspace: WorkspacePersistence = {
  initial,
  reviewedNoteFixtureTransport: mode === 'no-port' ? undefined : transport,
  writer: {
    flush: async () => { /* test bypass deliberately unused */ },
    save: async data => {
      if (active || writerRevision !== revision || !sameReviewedNoteBinding(binding, writerBinding)) {
        throw new Error('ordinary synthetic writer blocked by pending receipt or stale revision/scope');
      }
      record('ordinary');
      disk = structuredClone(data);
      revision++;
      writerRevision = revision;
    },
  },
};

declare global {
  interface Window {
    __mountedNoteSaveFixture?: {
      inspect: () => { events: typeof events; diskTitles: string[]; tasks: string[]; pending?: string; operationId?: string; noteContent?: string; destination?: string; };
      liveNoteIds: () => string[];
      liveNoteContent: () => string | undefined;
      mutateMergedNote: () => void;
      releaseAck: () => void;
      verifyDocumentGuards: () => [boolean, boolean, boolean];
      putTask: () => void;
      resume: () => void;
      makeProofExact: () => void;
      replaceBinding: () => void;
      changeRemoteSnapshot: () => void;
      leave: () => void;
    };
  }
}

function RealNotesFixture() {
  const app = useApp();
  useEffect(() => {
    app.setRoute('notes');
    app.setNotesSyllabusScope(scope);
    // Explicit ordinary fixture edit hydrates a full AppProvider-shaped baseline.
    app.setTheme('dark');
  }, []);
  useEffect(() => {
    window.__mountedNoteSaveFixture = {
      inspect: () => ({
        events: structuredClone(events), diskTitles: fixtureSavedTitles(), tasks: disk.tasks.map(task => task.title),
        pending: active, operationId: attempt?.operationId,
        noteContent: disk.notes[0]?.content, destination: disk.notes[0]?.syllabusLinks?.chapterIds?.[0],
      }),
      liveNoteIds: () => app.notes.map(note => note.id),
      liveNoteContent: () => app.notes[0]?.content,
      mutateMergedNote: () => {
        const noteId = app.notes[0]?.id;
        if (noteId) app.updateNote(noteId, {content:'Unexpected local note mutation'});
      },
      releaseAck: () => {const release = heldAck; heldAck = undefined; release?.();},
      verifyDocumentGuards: () => [!app.importLegacyBackup, !app.wipeData, !app.exactDurablePipNoteReady],
      putTask: () => {app.addTask({
        title:'Held unrelated fixture task', subjectId:subject.id, estimatedMinutes:2,
        status:'todo', priority:'low', dueDate:'', dueLabel:'', description:'synthetic', subtasks:[],
      });},
      resume: () => { const release = held; held = undefined; release?.(); },
      makeProofExact: () => {corrupted = false;},
      replaceBinding: () => {binding = {...binding, generation: binding.generation + 1};},
      changeRemoteSnapshot: () => {disk = {...disk, density: 'comfortable'}; revision++;},
      leave: () => app.setRoute('tasks'),
    };
    return () => { delete window.__mountedNoteSaveFixture; };
  }, [app]);
  return <SyntheticPreviewAuth value={{authReady: true, user: {uid:'synthetic-reviewed-note-account'}}}>
    <p data-testid="fixture-live-task">{app.tasks[0]?.title ?? ''}</p>
    {app.route === 'notes' ? <NotesView pdfPreviewTestPorts={ports} /> : <h1>Fixture left Notes</h1>}
  </SyntheticPreviewAuth>;
}
createRoot(document.getElementById('root')!).render(<AppProvider workspace={workspace}><RealNotesFixture /></AppProvider>);
