import { canonicalJsonSha256 } from '../../../src/assistant/pdfNoteContinuation';
import type { WorkspacePersistence, WorkspaceSnapshot } from '../../../src/context/AppContext';
import {
  fixtureReviewedNote, sameReviewedNoteBinding,
  type ReviewedNoteFixtureBinding, type ReviewedNoteFixtureIntent, type ReviewedNoteFixtureProof,
} from '../../../src/notes/reviewedNoteFixtureSave';
import {
  decodeFixtureWireHead, preparePinnedFixtureWireOrdinary,
} from '../../../src/notes/reviewedNoteNativeWire';
import type { NoteItem } from '../../../src/types/studyflow';

export type MountedInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export const MOUNTED_COMMANDS = {
  boot: 'mounted_notes_boot',
  head: 'mounted_notes_read_head',
  ordinary: 'mounted_notes_save_ordinary',
  submit: 'mounted_notes_submit_reviewed',
  inspect: 'mounted_notes_inspect_reviewed',
  acknowledge: 'mounted_notes_acknowledge_reviewed',
} as const;
type NativeHead = ReturnType<typeof decodeFixtureWireHead>;
type Scope = ReviewedNoteFixtureBinding;
export type MountedPhase = 'run' | 'reopen' | 'interrupt' | 'recover';
interface MountedNotesBridge {
  readonly phase: MountedPhase;
  readonly persistence: WorkspacePersistence;
  readonly coldRecovery?: {
    readonly reference: Reference;
    verifySnapshot(): Promise<WorkspacePersistence>;
    acknowledgeMounted(): Promise<void>;
  };
  verifyClose(saveWorkspace: () => Promise<void>): Promise<{
    binding: Scope;
    revision: number;
    snapshotHash: string;
  }>;
}
type Reference = Pick<ReviewedNoteFixtureIntent, 'binding' | 'revision' | 'operationId'>;
type Attempt = {
  readonly reference: Reference;
  readonly expected: NoteItem;
  readonly snapshotHash: string;
  ackStarted: boolean;
  ackSettled: boolean;
  ackInvalid: boolean;
  adopted: boolean;
};
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const keys = (v: unknown, expect: readonly string[]): v is Record<string, unknown> =>
  record(v) && Object.keys(v).length === expect.length && expect.every(key => Object.hasOwn(v, key));
const id = /^[0-9a-f]{32}(?![\s\S])/u;
const operation = /^[A-Za-z0-9-]{16,96}(?![\s\S])/u;
const identity = (v: unknown): v is Scope => keys(v, ['workspaceId', 'generation'])
  && typeof v.workspaceId === 'string' && id.test(v.workspaceId)
  && typeof v.generation === 'number' && Number.isSafeInteger(v.generation) && v.generation > 0;
const same = (a: unknown, b: Scope) => identity(a) && sameReviewedNoteBinding(a, b);
const validOperation = (v: unknown): v is string => typeof v === 'string' && operation.test(v);

function failure(): never { throw new Error('Mounted fixture wire verification failed'); }

function strictHead(raw: unknown, expected?: Scope): NativeHead {
  const head = decodeFixtureWireHead(raw);
  if (!identity(head.binding) || (expected && !same(head.binding, expected))
      || (head.pendingOperationId !== undefined && !validOperation(head.pendingOperationId))) return failure();
  return head;
}

function checkedRevisionAck(raw: unknown, scope: Scope, revision: number) {
  if (!keys(raw, ['version', 'binding', 'revision']) || raw.version !== 1 ||
      !same(raw.binding, scope) || raw.revision !== revision) return failure();
}

function checkedReference(raw: unknown, expected: Reference, revision: number, proof = false): Record<string, unknown> {
  if (!keys(raw, proof ? ['version', 'binding', 'revision', 'operationId', 'note']
      : ['version', 'binding', 'revision', 'operationId']) ||
      raw.version !== 1 || !same(raw.binding, expected.binding) ||
      raw.revision !== revision || raw.operationId !== expected.operationId) return failure();
  return raw;
}

function coldNote(raw: unknown, noteId: string): NoteItem {
  if (!keys(raw, ['id','folderId','subjectId','syllabusLinks','title','content','updatedAt','pinned',
      'tags','linkedResources','attachments','pdfHighlights']) ||
      raw.id !== noteId || raw.folderId !== 'notes' || typeof raw.subjectId !== 'string' ||
      typeof raw.title !== 'string' || typeof raw.content !== 'string' || raw.updatedAt !== 'Just now' || raw.pinned !== false ||
      !keys(raw.syllabusLinks, ['chapterIds','unitIds']) || !Array.isArray(raw.syllabusLinks.chapterIds) ||
      raw.syllabusLinks.chapterIds.length !== 1 || typeof raw.syllabusLinks.chapterIds[0] !== 'string' ||
      [raw.syllabusLinks.unitIds, raw.tags, raw.linkedResources, raw.attachments, raw.pdfHighlights]
        .some(list => !Array.isArray(list) || list.length !== 0)) return failure();
  return structuredClone(raw) as unknown as NoteItem;
}

function coldOrdinary(snapshot: WorkspaceSnapshot, cursor: NativeHead): string {
  const {focusClock: liveClock, ...live} = snapshot;
  const {focusClock: storedClock, ...stored} = cursor.snapshot;
  if (canonicalJsonSha256(live) !== canonicalJsonSha256({...stored, tasks:snapshot.tasks})) return failure();
  if (canonicalJsonSha256(liveClock) !== canonicalJsonSha256(storedClock)) {
    // AppProvider re-stamps the idle clock when adopting persisted data.
    // Retain the pinned timestamp, but never discard an actual timer edit.
    if (!keys(liveClock,['at','timer']) || !keys(storedClock,['at','timer']) ||
        !record(liveClock.timer) || !record(storedClock.timer) ||
        liveClock.timer.running !== false || storedClock.timer.running !== false ||
        typeof liveClock.at !== 'number' || typeof storedClock.at !== 'number' ||
        !Number.isSafeInteger(liveClock.at) || !Number.isSafeInteger(storedClock.at) ||
        canonicalJsonSha256(liveClock.timer) !== canonicalJsonSha256(storedClock.timer)) return failure();
  }
  return JSON.stringify({...cursor.snapshot,tasks:snapshot.tasks});
}

/** Compose the fixture's actual AppProvider, scoped native ports and C1 JSON codec. */
export async function createMountedNotesBridge(
  invoke: MountedInvoke,
  liveNotes: () => readonly NoteItem[] | undefined,
): Promise<MountedNotesBridge> {
  const boot = await invoke(MOUNTED_COMMANDS.boot);
  if (!keys(boot, ['version', 'phase', 'head']) || boot.version !== 1) return failure();
  const phase = boot.phase;
  if (phase !== 'run' && phase !== 'reopen' && phase !== 'interrupt' && phase !== 'recover') return failure();
  const initialHead = strictHead(boot.head);
  const pending = initialHead.pendingOperationId;
  // Only the explicit, native-validated recovery phase permits pending boot.
  if ((phase === 'recover') !== Boolean(pending)) return failure();
  const scope = initialHead.binding;
  let cursor = initialHead;
  let active: Attempt | undefined;
  let writing: Promise<void> | undefined;
  let closing = false;
  let initial = initialHead.snapshot;
  let recoveredProof: ReviewedNoteFixtureProof | undefined;

  if (phase === 'recover') {
    if (!pending || initialHead.revision < 2) return failure();
    const noteId = 'notebook-import-' + pending;
    const match = initialHead.snapshot.notes.filter(note => record(note) && note.id === noteId);
    if (match.length !== 1) return failure();
    const reference = Object.freeze({binding: scope, revision: initialHead.revision - 1, operationId: pending});
    active = {reference, expected:coldNote(match[0],noteId), snapshotHash:initialHead.snapshotHash,
      ackStarted:false, ackSettled:false, ackInvalid:false, adopted:false};
    // A provisional mount cannot present the unverified note or write
    // anything. It is replaced by the verified full snapshot after readback.
    initial = {...initial, notes:initial.notes.filter(note => note !== match[0])};
  }

  const read = async () => strictHead(await invoke(MOUNTED_COMMANDS.head, {binding: scope}), scope);
  const merged = (note: NoteItem) => {
    const matching = liveNotes()?.filter(candidate => candidate.id === note.id);
    return matching?.length === 1 && canonicalJsonSha256(matching[0]) === canonicalJsonSha256(note);
  };
  const exactHead = (head: NativeHead, attempt: Attempt) =>
    head.revision === attempt.reference.revision + 1 && head.snapshotHash === attempt.snapshotHash;
  function requireAttempt(reference: Reference): Attempt {
    if (!active || !same(reference.binding, scope) || !validOperation(reference.operationId) ||
        active.reference.operationId !== reference.operationId || active.reference.revision !== reference.revision) return failure();
    return active;
  }
  function adoptChecked(head: NativeHead) {
    if (active && !active.adopted && active.ackStarted && active.ackSettled && !active.ackInvalid && !head.pendingOperationId && exactHead(head, active) && merged(active.expected)) {
      active.adopted = true;
      cursor = head;
    }
  }

  const persistence: WorkspacePersistence = {
    // AppProvider already defaults absent fields for the narrow synthetic seed.
    // The ordinary fixture edits below still send the actual complete snapshot.
    initial: initial as unknown as WorkspaceSnapshot,
    reviewedNoteFixtureTransport: {
      async readHead() {
        if (active && (active.ackInvalid || (active.ackStarted && !active.ackSettled))) return failure();
        const head = await read();
        if (active && (active.ackInvalid || (active.ackStarted && !active.ackSettled))) return failure();
        adoptChecked(head);
        return head;
      },
      async submit(intent) {
        if ((phase !== 'run' && phase !== 'interrupt') || closing || writing || (active && (!active.adopted || active.ackInvalid)) ||
            !same(intent.binding, scope) || cursor.pendingOperationId || intent.revision !== cursor.revision ||
            !validOperation(intent.operationId) || cursor.revision >= Number.MAX_SAFE_INTEGER) return failure();
        const expected = fixtureReviewedNote(intent);
        const frozen = structuredClone(intent);
        const reference = {binding: frozen.binding, revision: frozen.revision, operationId: frozen.operationId};
        const state = {reference, expected, ackStarted: false, ackSettled: false, ackInvalid: false, adopted: false,
          snapshotHash: canonicalJsonSha256({...cursor.snapshot, notes: [expected, ...cursor.snapshot.notes]})};
        active = state; // Fenced even if submit response disappears after SQLite CAS.
        checkedReference(await invoke(MOUNTED_COMMANDS.submit, {intent: frozen}), state.reference, intent.revision + 1);
      },
      async inspect(reference): Promise<ReviewedNoteFixtureProof> {
        const state = requireAttempt(reference);
        const checked = checkedReference(
          await invoke(MOUNTED_COMMANDS.inspect, {intent: reference}), state.reference, reference.revision + 1, true,
        );
        if (canonicalJsonSha256(checked.note) !== canonicalJsonSha256(state.expected)) return failure();
        return {binding: scope, operationId: reference.operationId, revision: reference.revision + 1,
          note: structuredClone(checked.note) as NoteItem};
      },
      async acknowledge(proof) {
        const state = requireAttempt({...proof, revision: proof.revision - 1});
        if (state.ackStarted || state.ackInvalid || !merged(state.expected) || canonicalJsonSha256(proof.note) !== canonicalJsonSha256(state.expected)) return failure();
        const persisted = await read();
        if (active !== state || state.ackStarted || !exactHead(persisted, state) || persisted.pendingOperationId !== proof.operationId ||
            !merged(state.expected)) return failure();
        state.ackStarted = true; // Lost ACK may be recovered only after this exact local merge.
        state.ackSettled = false;
        const receipt = {binding: scope, revision: proof.revision, operationId: proof.operationId};
        try {
          const response = await invoke(MOUNTED_COMMANDS.acknowledge, {receipt});
          try { checkedReference(response, state.reference, proof.revision); }
          catch (error) {
            // A delivered invalid receipt is not a missing transport reply.
            state.ackInvalid = true;
            throw error;
          }
        } finally {
          // A clean raw head while the ACK is unresolved is not evidence of
          // a valid response or transport loss and must not adopt the cursor.
          state.ackSettled = true;
        }
        // AppProvider requires its own fresh readHead after this ACK. Updating
        // the ordinary writer's cursor is permitted only by that verified read.
      },
    },
    writer: {
      async flush() { await writing; },
      async save(snapshot) {
        if (phase === 'reopen' || writing || (active && (!active.adopted || active.ackInvalid))) return failure();
        // Capture the bound revision when this owner dispatches its serialized
        // edit. Unknown/stale head reads do not update this cursor.
        const base = cursor;
        const write = preparePinnedFixtureWireOrdinary({
          readHead: () => invoke(MOUNTED_COMMANDS.head, {binding: scope}),
          async saveOrdinary(request) {
            const ack = await invoke(MOUNTED_COMMANDS.ordinary, {request});
            checkedRevisionAck(ack, scope, request.revision + 1);
          },
        }, base, phase === 'recover' ? coldOrdinary(snapshot, base) : JSON.stringify(snapshot));
        const task = (async () => {
          const verified = await write();
          if (!same(verified.binding, scope) || verified.pendingOperationId || cursor !== base) return failure();
          cursor = verified;
        })();
        writing = task;
        try { await task; }
        finally { if (writing === task) writing = undefined; }
      },
    },
  };

  const transport = persistence.reviewedNoteFixtureTransport!;
  const recovery = phase === 'recover' ? active : undefined;
  const coldRecovery = recovery ? {
    reference: recovery.reference,
    async verifySnapshot(): Promise<WorkspacePersistence> {
      if (active !== recovery || recovery.ackStarted || recoveredProof) return failure();
      const proof = await transport.inspect(recovery.reference);
      const head = await read();
      if (active !== recovery || recovery.ackStarted || recoveredProof || !exactHead(head, recovery) ||
          head.pendingOperationId !== recovery.reference.operationId) return failure();
      recoveredProof = proof;
      // Mount a new AppProvider from the exact verified full snapshot, not
      // from the draft, and require its live note before the ACK below.
      return {...persistence, initial:head.snapshot as unknown as WorkspaceSnapshot};
    },
    async acknowledgeMounted() {
      if (active !== recovery || !recoveredProof || recovery.adopted || recovery.ackInvalid ||
          (recovery.ackStarted && !recovery.ackSettled) || !merged(recovery.expected)) return failure();
      if (!recovery.ackStarted) {
        try { await transport.acknowledge(recoveredProof); }
        catch { if (!recovery.ackStarted || recovery.ackInvalid) return failure(); }
      }
      // If the ACK result was lost, use read-only reconciliation of this
      // already-inspected operation. Never submit nor resend the ACK here.
      const fresh = await transport.readHead();
      if (!recovery.adopted || fresh.pendingOperationId || !merged(recovery.expected)) return failure();
    },
  } : undefined;

  return {
    phase, persistence, coldRecovery,
    async verifyClose(saveWorkspace: () => Promise<void>) {
      if (closing || phase === 'interrupt') return failure();
      closing = true; // Do not admit a new reviewed note during close flush.
      try {
        if (active && (!active.adopted || active.ackInvalid)) return failure();
        if (phase === 'run' || phase === 'recover') await saveWorkspace();
        await writing;
        const pinned = cursor;
        const head = await read();
        if (writing || pinned !== cursor || head.pendingOperationId ||
            head.revision !== pinned.revision || head.snapshotHash !== pinned.snapshotHash ||
            (active && !merged(active.expected))) return failure();
        return {binding: scope, revision: head.revision, snapshotHash: head.snapshotHash};
      } finally { closing = false; }
    },
  };
}
