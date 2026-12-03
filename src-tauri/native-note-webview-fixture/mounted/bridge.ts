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
type MountedPhase = 'run' | 'reopen';
interface MountedNotesBridge {
  readonly phase: MountedPhase;
  readonly persistence: WorkspacePersistence;
  verifyClose(saveWorkspace: () => Promise<void>): Promise<{
    binding: Scope;
    revision: number;
    snapshotHash: string;
  }>;
}
type Reference = Pick<ReviewedNoteFixtureIntent, 'binding' | 'revision' | 'operationId'>;
type Attempt = {
  readonly intent: ReviewedNoteFixtureIntent;
  readonly expected: NoteItem;
  readonly snapshotHash: string;
  ackStarted: boolean;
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

/** Compose the fixture's actual AppProvider, scoped native ports and C1 JSON codec. */
export async function createMountedNotesBridge(
  invoke: MountedInvoke,
  liveNotes: () => readonly NoteItem[] | undefined,
): Promise<MountedNotesBridge> {
  const boot = await invoke(MOUNTED_COMMANDS.boot);
  if (!keys(boot, ['version', 'phase', 'head']) || boot.version !== 1) return failure();
  const phase = boot.phase;
  if (phase !== 'run' && phase !== 'reopen') return failure();
  const initialHead = strictHead(boot.head);
  // No transparent restart recovery in this slice. A pending restart is not
  // mounted as a clean writable app and cannot be acknowledged anew.
  if (initialHead.pendingOperationId) return failure();
  const scope = initialHead.binding;
  let cursor = initialHead;
  let active: Attempt | undefined;
  let writing: Promise<void> | undefined;
  let closing = false;

  const read = async () => strictHead(await invoke(MOUNTED_COMMANDS.head, {binding: scope}), scope);
  const merged = (note: NoteItem) => {
    const matching = liveNotes()?.filter(candidate => candidate.id === note.id);
    return matching?.length === 1 && canonicalJsonSha256(matching[0]) === canonicalJsonSha256(note);
  };
  const exactHead = (head: NativeHead, attempt: Attempt) =>
    head.revision === attempt.intent.revision + 1 && head.snapshotHash === attempt.snapshotHash;
  function requireAttempt(reference: Reference): Attempt {
    if (!active || !same(reference.binding, scope) || !validOperation(reference.operationId) ||
        active.intent.operationId !== reference.operationId || active.intent.revision !== reference.revision) return failure();
    return active;
  }
  function adoptChecked(head: NativeHead) {
    if (active && !active.adopted && active.ackStarted && !head.pendingOperationId && exactHead(head, active) && merged(active.expected)) {
      active.adopted = true;
      cursor = head;
    }
  }

  const persistence: WorkspacePersistence = {
    // AppProvider already defaults absent fields for the narrow synthetic seed.
    // The ordinary fixture edits below still send the actual complete snapshot.
    initial: initialHead.snapshot as unknown as WorkspaceSnapshot,
    reviewedNoteFixtureTransport: {
      async readHead() {
        const head = await read();
        adoptChecked(head);
        return head;
      },
      async submit(intent) {
        if (phase !== 'run' || closing || writing || (active && !active.adopted) ||
            !same(intent.binding, scope) || cursor.pendingOperationId || intent.revision !== cursor.revision ||
            !validOperation(intent.operationId) || cursor.revision >= Number.MAX_SAFE_INTEGER) return failure();
        const expected = fixtureReviewedNote(intent);
        const state = {intent: structuredClone(intent), expected, ackStarted: false, adopted: false,
          snapshotHash: canonicalJsonSha256({...cursor.snapshot, notes: [expected, ...cursor.snapshot.notes]})};
        active = state; // Fenced even if submit response disappears after SQLite CAS.
        checkedReference(await invoke(MOUNTED_COMMANDS.submit, {intent: state.intent}), state.intent, intent.revision + 1);
      },
      async inspect(reference): Promise<ReviewedNoteFixtureProof> {
        const state = requireAttempt(reference);
        const checked = checkedReference(
          await invoke(MOUNTED_COMMANDS.inspect, {intent: reference}), state.intent, reference.revision + 1, true,
        );
        if (canonicalJsonSha256(checked.note) !== canonicalJsonSha256(state.expected)) return failure();
        return {binding: scope, operationId: reference.operationId, revision: reference.revision + 1,
          note: structuredClone(checked.note) as NoteItem};
      },
      async acknowledge(proof) {
        const state = requireAttempt({...proof, revision: proof.revision - 1});
        if (!merged(state.expected) || canonicalJsonSha256(proof.note) !== canonicalJsonSha256(state.expected)) return failure();
        const persisted = await read();
        if (active !== state || !exactHead(persisted, state) || persisted.pendingOperationId !== proof.operationId ||
            !merged(state.expected)) return failure();
        state.ackStarted = true; // Lost ACK may be recovered only after this exact local merge.
        const receipt = {binding: scope, revision: proof.revision, operationId: proof.operationId};
        checkedReference(await invoke(MOUNTED_COMMANDS.acknowledge, {receipt}), state.intent, proof.revision);
        // AppProvider requires its own fresh readHead after this ACK. Updating
        // the ordinary writer's cursor is permitted only by that verified read.
      },
    },
    writer: {
      async flush() { await writing; },
      async save(snapshot) {
        if (phase !== 'run' || writing || (active && !active.adopted)) return failure();
        // Capture the bound revision when this owner dispatches its serialized
        // edit. Unknown/stale head reads do not update this cursor.
        const base = cursor;
        const write = preparePinnedFixtureWireOrdinary({
          readHead: () => invoke(MOUNTED_COMMANDS.head, {binding: scope}),
          async saveOrdinary(request) {
            const ack = await invoke(MOUNTED_COMMANDS.ordinary, {request});
            checkedRevisionAck(ack, scope, request.revision + 1);
          },
        }, base, JSON.stringify(snapshot));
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

  return {
    phase, persistence,
    async verifyClose(saveWorkspace: () => Promise<void>) {
      if (closing) return failure();
      closing = true; // Do not admit a new reviewed note during close flush.
      try {
        if (active && !active.adopted) return failure();
        if (phase === 'run') await saveWorkspace();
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
