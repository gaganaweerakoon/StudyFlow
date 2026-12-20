import type { WorkspaceSnapshot } from '../context/AppContext';
import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import type { StoredSnapshot } from '../desktop/storage';
import type { NoteItem, Subject } from '../types/studyflow';

export interface NotebookWorkspaceBinding {
  /** Opaque, local workspace identity. Never put account data in this string. */
  readonly workspaceId: string;
  /** Same lineage over ordinary reopen, changed on workspace replacement/wipe. */
  readonly generation: string;
}

export interface NotebookImportDestination {
  readonly subjectId: string;
  readonly unitId: string;
  readonly chapterId: string;
}

export interface NotebookImportDraft {
  readonly title: string;
  readonly content: string;
  readonly destination: NotebookImportDestination;
}

export interface NotebookImportAttempt {
  readonly version: 1;
  readonly operationId: string;
  readonly binding: NotebookWorkspaceBinding;
  readonly expectedRevision: number;
  readonly baselineHash: string;
  readonly noteHash: string;
  readonly destination: NotebookImportDestination;
}

/**
 * Workspace-owned fence: not a modal ref, and not the lifetime of one queued call.
 * On restart, reconstruct it from the attempt journal BEFORE enabling ordinary writes.
 * Never pass a recovered attempt to a different workspace/writer.
 */
export class NotebookSaveFence {
  private pending?: { readonly attempt: NotebookImportAttempt; readonly key: string };
  private journalRead = false;

  constructor(recoveredAttempt?: NotebookImportAttempt) {
    if (recoveredAttempt) this.arm(recoveredAttempt);
  }

  allowsOrdinaryWrite(): boolean {
    return this.journalRead && this.pending === undefined;
  }

  requireJournalCheck(): void {
    this.journalRead = false;
  }

  recordJournalCheck(): void {
    this.journalRead = true;
  }

  holds(attempt: NotebookImportAttempt): boolean {
    return this.pending?.key === canonicalJsonSha256(attempt);
  }

  arm(attempt: NotebookImportAttempt): boolean {
    if (this.pending) return this.holds(attempt);
    const copy = Object.freeze({
      ...attempt,
      binding: Object.freeze({ ...attempt.binding }),
      destination: Object.freeze({ ...attempt.destination }),
    });
    this.pending = { attempt: copy, key: canonicalJsonSha256(copy) };
    return true;
  }

  current(): NotebookImportAttempt | undefined {
    return this.pending?.attempt;
  }

  /** Caller must first prove verified merge OR unchanged baseline and clear the journal. */
  releaseAfterProof(attempt: NotebookImportAttempt): boolean {
    if (!this.holds(attempt)) return false;
    this.pending = undefined;
    return true;
  }
}

/**
 * Non-content journal separate from the Notes snapshot. Every method is keyed by
 * opaque workspace identity, and writes must compare the full pending token.
 * A missing marker is returned as null; errors/corruption MUST NOT look absent.
 * exclusive serializes journal and exact storage mutations across all adapters for
 * this workspace, including restart. The host must not release it while native
 * CAS can still execute (for example a timed-out IPC reply is not quiescence).
 * If the host cannot guarantee that boundary, it must not wire this adapter.
 */
export interface NotebookImportJournal {
  exclusive<T>(workspaceId: string, work: () => Promise<T>): Promise<T>;
  read(workspaceId: string): Promise<unknown | null>;
  /** Insert when absent or acknowledge the exact token already present. */
  putIfAbsentOrEqual(attempt: NotebookImportAttempt): Promise<boolean>;
  /** Clear only the exact token, or acknowledge that its slot is empty. */
  clearIfEqualOrAbsent(attempt: NotebookImportAttempt): Promise<boolean>;
  /**
   * Atomically tombstone this exact operation and clear its matching pending
   * token (or an empty slot). A foreign pending token must not be changed.
   * Reject future put attempts for the tombstoned operation ID.
   */
  abandonIfEqualOrAbsent(attempt: NotebookImportAttempt): Promise<boolean>;
  /** True only for the exact tombstone. A conflicting operation ID is an error. */
  wasAbandoned(attempt: NotebookImportAttempt): Promise<boolean>;
}

type NotebookSnapshot = Pick<WorkspaceSnapshot, 'subjects' | 'notes'>;
type VerifiedNote<T> = { readonly note: NoteItem; readonly snapshot: T; readonly revision: number };

interface NotebookImportWriter<T> {
  readonly exactDurableCas: true;
  getRevision(): number;
  inspect(): Promise<StoredSnapshot<T> | null>;
  saveExact(snapshot: T): Promise<number>;
  adoptCommittedRevision(expected: number, received: number): boolean;
  hasPending(): boolean;
  isBusy(): boolean;
}

/**
 * Adapter contract only; the ordinary Studio preview cannot implement this port.
 *
 * Hold the SAME exclusive lane as storage replacement/backup/Pip exact writes.
 * Every snapshot-overwriting path (including ordinary autosave, manual save, and
 * close-time flush) must consult this workspace-owned fence BEFORE queuing a write.
 * Keep new edits dirty in memory while fenced; do not discard them or enqueue an
 * old whole-workspace snapshot. Preparing never flushes or overwrites dirty state;
 * flush it through its ordinary path before entering this lane.
 * On startup call reconcilePendingNotebookImport with the trusted current binding
 * BEFORE enabling the ordinary lane. The fence defaults closed until a successful
 * journal check. Keep a retained fence across return and modal unmount; after
 * restart the pending marker re-installs it. Reconcile, or explicitly abandon a
 * proven unchanged baseline under both leases. Never clear based on a timer or
 * ordinary write. All adapters use the same lock order: host lane, then journal.
 * The authority callback must reject detachment, writer changes, and a replacement
 * even if a writer instance is reused. Generation is persisted by the eventual
 * host, not inferred from an account name or from a revision number.
 * applyVerified must synchronously merge verified data WITHOUT replacing unrelated
 * live edits and return true only when the exact note is now in the snapshot that
 * will feed future ordinary saves. No placeholder note may be published before a
 * verified read. The journal writes and reads back the small token before CAS and
 * never receives the raw draft. The production adapter must implement storage,
 * locking and AppContext integration; no migration is provided by this module.
 * Caller should generate a cryptographically random operation ID
 * per explicit Confirm and reuse it for retries of this exact draft.
 */
export interface NotebookImportPort<T extends NotebookSnapshot> {
  readonly writer: NotebookImportWriter<T>;
  readonly saveFence: NotebookSaveFence;
  readonly journal: NotebookImportJournal;
  exclusive<TOut>(operation: () => Promise<TOut>): Promise<TOut>;
  isCurrent(binding: NotebookWorkspaceBinding): boolean;
  ordinaryIsDirty(): boolean;
  applyVerified(result: VerifiedNote<T>): boolean;
}

type FailureReason =
  | 'invalid_input'
  | 'stale_workspace'
  | 'invalid_destination'
  | 'ordinary_save_pending'
  | 'save_reconciliation_pending'
  | 'workspace_missing'
  | 'journal_unavailable'
  | 'journal_conflict'
  | 'stale_recovery_attempt'
  | 'attempt_abandoned'
  | 'conflict'
  | 'save_unverified';

type Failure = { readonly ok: false; readonly reason: FailureReason; readonly ordinaryWritesBlocked?: true };
type Prepared = { readonly ok: true; readonly attempt: NotebookImportAttempt };
type Committed = {
  readonly ok: true;
  readonly noteId: string;
  readonly revision: number;
  readonly recovered: boolean;
};
export type NotebookReconcileResult =
  | Failure
  | (Committed & { readonly status: 'verified' })
  | { readonly ok: true; readonly status: 'idle' | 'abandoned' };
type JournalRead = { readonly ok: true; readonly pending?: NotebookImportAttempt } | Failure;
export type NotebookCommitResult = Failure | Committed;

const fail = (reason: FailureReason, fence: NotebookSaveFence): Failure =>
  fence.allowsOrdinaryWrite() ? { ok: false, reason } : { ok: false, reason, ordinaryWritesBlocked: true };
const operationPattern = /^[a-zA-Z0-9-]{16,96}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const byteCap = 512 * 1024;

function sameBinding(a: NotebookWorkspaceBinding, b: NotebookWorkspaceBinding): boolean {
  return a.workspaceId === b.workspaceId && a.generation === b.generation;
}

// Strict allow-list: malformed/corrupt rows, or any extra potentially sensitive
// content accidentally persisted by an adapter, cannot turn into a usable intent.
function parseJournalAttempt(input: unknown): NotebookImportAttempt | undefined {
  if (!input || typeof input !== 'object') return;
  const candidate = input as Partial<NotebookImportAttempt>;
  const b = candidate.binding;
  const d = candidate.destination;
  const rev = candidate.expectedRevision;
  const validId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 256;
  if (Object.keys(candidate).length !== 7 || candidate.version !== 1 ||
      typeof candidate.operationId !== 'string' || !operationPattern.test(candidate.operationId) ||
      !b || typeof b !== 'object' || Object.keys(b).length !== 2 ||
      !validId(b.workspaceId) || !validId(b.generation) ||
      !d || typeof d !== 'object' || Object.keys(d).length !== 3 ||
      !validId(d.subjectId) || !validId(d.unitId) || !validId(d.chapterId) ||
      typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 1 || rev >= Number.MAX_SAFE_INTEGER ||
      typeof candidate.baselineHash !== 'string' || !hashPattern.test(candidate.baselineHash) ||
      typeof candidate.noteHash !== 'string' || !hashPattern.test(candidate.noteHash)) return;
  return {
    version: 1,
    operationId: candidate.operationId,
    binding: { workspaceId: b.workspaceId, generation: b.generation },
    destination: { subjectId: d.subjectId, unitId: d.unitId, chapterId: d.chapterId },
    expectedRevision: rev,
    baselineHash: candidate.baselineHash,
    noteHash: candidate.noteHash,
  };
}

function sameAttempt(a: NotebookImportAttempt, b: NotebookImportAttempt): boolean {
  return canonicalJsonSha256(a) === canonicalJsonSha256(b);
}

function sameDestination(a: NotebookImportDestination, b: NotebookImportDestination): boolean {
  return a.subjectId === b.subjectId && a.unitId === b.unitId && a.chapterId === b.chapterId;
}

function destinationExists(subjects: Subject[], destination: NotebookImportDestination): boolean {
  if (!destination.subjectId || !destination.unitId || !destination.chapterId) return false;
  const matches = subjects.filter(({ id }) => id === destination.subjectId);
  if (matches.length !== 1 || matches[0].archived) return false;
  const subject = matches[0];
  const units = subject.units?.filter(({ id }) => id === destination.unitId) ?? [];
  const chapters = subject.chapters.filter(({ id }) => id === destination.chapterId);
  return units.length === 1 && !units[0].archived &&
    chapters.length === 1 && !chapters[0].archived && chapters[0].unitId === destination.unitId;
}

const noteIdFor = (operationId: string) => `notebook-import-${operationId}`;

function makeNote(operationId: string, draft: NotebookImportDraft): NoteItem | undefined {
  if (!operationPattern.test(operationId) || !draft.title.trim() || draft.title.trim().length > 240 ||
    !draft.content.trim() || draft.content.includes('\0') || new TextEncoder().encode(draft.content).byteLength > byteCap) return;
  return {
    id: noteIdFor(operationId),
    folderId: 'notes',
    subjectId: draft.destination.subjectId,
    syllabusLinks: { chapterIds: [draft.destination.chapterId], unitIds: [] },
    title: draft.title.trim(),
    updatedAt: 'Just now',
    pinned: false,
    content: draft.content,
    tags: [],
    linkedResources: [],
    attachments: [],
    pdfHighlights: [],
  };
}

function writerBusy<T extends NotebookSnapshot>(port: NotebookImportPort<T>): boolean {
  return port.writer.hasPending() || port.writer.isBusy();
}

function busy<T extends NotebookSnapshot>(port: NotebookImportPort<T>): boolean {
  return port.ordinaryIsDirty() || writerBusy(port);
}

function canReconcile<T extends NotebookSnapshot>(port: NotebookImportPort<T>, attempt: NotebookImportAttempt): boolean {
  // Local user edits may accumulate while the fence is held. They must not block
  // read-back/merge of an existing write, but they still prohibit a fresh dispatch.
  return !writerBusy(port) && (!port.ordinaryIsDirty() || port.saveFence.holds(attempt));
}

function inWorkspaceJournal<T extends NotebookSnapshot, R>(
  port: NotebookImportPort<T>,
  binding: NotebookWorkspaceBinding,
  run: () => Promise<R>,
): Promise<R | Failure> {
  return port.exclusive(async () => {
    try {
      return await port.journal.exclusive(binding.workspaceId, run);
    } catch {
      port.saveFence.requireJournalCheck();
      return fail('journal_unavailable', port.saveFence);
    }
  });
}

async function readJournal<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  binding: NotebookWorkspaceBinding,
): Promise<JournalRead> {
  const { saveFence } = port;
  saveFence.requireJournalCheck();
  if (!port.isCurrent(binding)) return fail('stale_workspace', saveFence);
  let raw: unknown;
  try {
    raw = await port.journal.read(binding.workspaceId);
  } catch {
    return fail('journal_unavailable', saveFence);
  }
  if (!port.isCurrent(binding)) return fail('stale_workspace', saveFence);
  if (raw !== null) {
    const pending = parseJournalAttempt(raw);
    if (!pending || !sameBinding(pending.binding, binding) || !saveFence.arm(pending)) {
      return fail('journal_conflict', saveFence);
    }
  }
  // An absent durable marker does not erase an uncertain in-memory attempt (for
  // example put or clear may have failed with a misleading acknowledgement).
  const pending = saveFence.current();
  if (pending && !sameBinding(pending.binding, binding)) return fail('journal_conflict', saveFence);
  saveFence.recordJournalCheck();
  return { ok: true, pending };
}

async function persistPending<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  attempt: NotebookImportAttempt,
): Promise<Failure | undefined> {
  const { saveFence, journal } = port;
  if (!saveFence.arm(attempt)) return fail('save_reconciliation_pending', saveFence);
  try {
    if (!await journal.putIfAbsentOrEqual(attempt)) return fail('journal_conflict', saveFence);
    if (!port.isCurrent(attempt.binding)) return fail('stale_workspace', saveFence);
    const verified = parseJournalAttempt(await journal.read(attempt.binding.workspaceId));
    if (!verified || !sameAttempt(verified, attempt)) return fail('journal_conflict', saveFence);
  } catch {
    return fail('journal_unavailable', saveFence);
  }
  if (!port.isCurrent(attempt.binding)) return fail('stale_workspace', saveFence);
}

/** Clearing the marker is also read back; a fulfilled no-op is not clearing. */
async function clearAfterProof<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  attempt: NotebookImportAttempt,
  proof: 'merged' | 'abandoned',
): Promise<Failure | undefined> {
  const { saveFence, journal } = port;
  if (!port.isCurrent(attempt.binding) || !saveFence.holds(attempt)) return fail('stale_workspace', saveFence);
  if (writerBusy(port)) return fail('ordinary_save_pending', saveFence);
  try {
    const cleared = proof === 'abandoned'
      ? await journal.abandonIfEqualOrAbsent(attempt)
      : await journal.clearIfEqualOrAbsent(attempt);
    if (!cleared) return fail('journal_conflict', saveFence);
    if (!port.isCurrent(attempt.binding)) return fail('stale_workspace', saveFence);
    if (await journal.read(attempt.binding.workspaceId) !== null ||
        (proof === 'abandoned' && !await journal.wasAbandoned(attempt))) return fail('journal_conflict', saveFence);
  } catch {
    return fail('journal_unavailable', saveFence);
  }
  if (!port.isCurrent(attempt.binding)) return fail('stale_workspace', saveFence);
  if (writerBusy(port)) return fail('ordinary_save_pending', saveFence);
  if (!saveFence.releaseAfterProof(attempt)) return fail('save_unverified', saveFence);
}

async function confirmReadBack<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  prepared: NotebookImportAttempt,
  stored: StoredSnapshot<T>,
  recovered: boolean,
): Promise<NotebookCommitResult> {
  const { writer, saveFence } = port;
  if (!port.isCurrent(prepared.binding)) return fail('stale_workspace', saveFence);
  if (writerBusy(port)) return fail('ordinary_save_pending', saveFence);
  const baselineRevision = prepared.expectedRevision;
  const targetRevision = baselineRevision + 1;
  if (stored.revision !== targetRevision) return fail('conflict', saveFence);
  const { notes, subjects } = stored.data;
  const target = prepared.destination;
  if (!destinationExists(subjects, target)) return fail('invalid_destination', saveFence);
  const noteId = noteIdFor(prepared.operationId);
  const matches = notes.filter(({ id }) => id === noteId);
  if (matches.length === 0) return fail('conflict', saveFence);
  const found = matches[0];
  if (matches.length !== 1 || found.subjectId !== target.subjectId ||
      found.syllabusLinks?.chapterIds?.length !== 1 || found.syllabusLinks.chapterIds[0] !== target.chapterId ||
      canonicalJsonSha256(found) !== prepared.noteHash) return fail('save_unverified', saveFence);
  // Recover from a verified exact addition, not a similar note from a divergent snapshot.
  const previous = { ...stored.data, notes: notes.filter(({ id }) => id !== noteId) };
  if (canonicalJsonSha256(previous) !== prepared.baselineHash) return fail('conflict', saveFence);
  if (!saveFence.arm(prepared)) return fail('save_reconciliation_pending', saveFence);
  const local = writer.getRevision();
  if (local !== targetRevision &&
      (local !== baselineRevision || !writer.adoptCommittedRevision(baselineRevision, targetRevision))) {
    return fail('conflict', saveFence);
  }
  try {
    // Ordinary edits may have accumulated in memory during the fence. Only the
    // host may merge them, synchronously, into its future ordinary-save snapshot.
    if (!port.applyVerified({ note: found, revision: targetRevision, snapshot: stored.data })) {
      return fail('save_unverified', saveFence);
    }
  } catch {
    return fail('save_unverified', saveFence);
  }
  const clearFailure = await clearAfterProof(port, prepared, 'merged');
  return clearFailure ?? { ok: true, noteId, revision: targetRevision, recovered };
}

function matchesCleanBaseline<T extends NotebookSnapshot>(
  writer: NotebookImportWriter<T>,
  prepared: NotebookImportAttempt,
  stored: StoredSnapshot<T>,
): boolean {
  return stored.revision === prepared.expectedRevision && writer.getRevision() === prepared.expectedRevision &&
    !stored.data.notes.some(({ id }) => id === noteIdFor(prepared.operationId)) &&
    canonicalJsonSha256(stored.data) === prepared.baselineHash;
}

export function prepareNotebookImport<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  binding: NotebookWorkspaceBinding,
  operationId: string,
  draft: NotebookImportDraft,
): Promise<Prepared | Failure> {
  const target = { ...draft.destination };
  const frozenBinding = { ...binding };
  const note = makeNote(operationId, { ...draft, destination: target });
  if (!note || !frozenBinding.workspaceId || !frozenBinding.generation) {
    return Promise.resolve(fail('invalid_input', port.saveFence));
  }
  return inWorkspaceJournal(port, frozenBinding, async () => {
    const read = await readJournal(port, frozenBinding);
    if (!read.ok) return read;
    if (read.pending) return fail('save_reconciliation_pending', port.saveFence);
    if (busy(port)) return fail('ordinary_save_pending', port.saveFence);
    let baseline: StoredSnapshot<T> | null;
    try {
      baseline = await port.writer.inspect();
    } catch {
      return fail('save_unverified', port.saveFence);
    }
    if (!port.isCurrent(frozenBinding)) return fail('stale_workspace', port.saveFence);
    if (!port.saveFence.allowsOrdinaryWrite()) return fail('save_reconciliation_pending', port.saveFence);
    if (busy(port)) return fail('ordinary_save_pending', port.saveFence);
    if (!baseline || baseline.revision < 1) return fail('workspace_missing', port.saveFence);
    if (!Number.isSafeInteger(baseline.revision) || baseline.revision >= Number.MAX_SAFE_INTEGER ||
        baseline.revision !== port.writer.getRevision()) return fail('conflict', port.saveFence);
    if (baseline.data.notes.some((existing) => existing.id === note.id)) return fail('conflict', port.saveFence);
    if (!destinationExists(baseline.data.subjects, target)) return fail('invalid_destination', port.saveFence);
    const attempt = parseJournalAttempt({
      version: 1,
      operationId,
      binding: frozenBinding,
      expectedRevision: baseline.revision,
      baselineHash: canonicalJsonSha256(baseline.data),
      noteHash: canonicalJsonSha256(note),
      destination: target,
    });
    if (!attempt) return fail('invalid_input', port.saveFence);
    return {
      ok: true,
      attempt: Object.freeze({
        ...attempt, binding: Object.freeze(attempt.binding), destination: Object.freeze(attempt.destination),
      }),
    };
  });
}

/** Idempotency is for the original prepared attempt only, not a second fresh import. */
export function commitNotebookImport<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  attempt: NotebookImportAttempt,
  draft: NotebookImportDraft,
): Promise<NotebookCommitResult> {
  // Copy the narrow intent immediately: a busy queue must not read mutable UI objects.
  const prepared = parseJournalAttempt(attempt);
  const note = prepared && makeNote(prepared.operationId, draft);
  if (!prepared || !note || !sameDestination(prepared.destination, draft.destination) ||
      canonicalJsonSha256(note) !== prepared.noteHash) {
    return Promise.resolve(fail('invalid_input', port.saveFence));
  }

  return inWorkspaceJournal(port, prepared.binding, async () => {
    const { writer, saveFence } = port;
    const current = () => port.isCurrent(prepared.binding);
    const read = await readJournal(port, prepared.binding);
    if (!read.ok) return read;
    if (read.pending && !sameAttempt(read.pending, prepared)) return fail('save_reconciliation_pending', saveFence);
    try {
      // A stale dialog with the same token must not revive an abandoned operation.
      if (await port.journal.wasAbandoned(prepared)) return fail('attempt_abandoned', saveFence);
    } catch {
      saveFence.requireJournalCheck();
      return fail('journal_unavailable', saveFence);
    }
    if (!current()) return fail('stale_workspace', saveFence);
    if (!canReconcile(port, prepared)) return fail('ordinary_save_pending', saveFence);
    const targetRevision = prepared.expectedRevision + 1;

    let baseline: StoredSnapshot<T> | null;
    try {
      baseline = await writer.inspect();
    } catch {
      return fail('save_unverified', saveFence);
    }
    if (!current()) return fail('stale_workspace', saveFence);
    if (!canReconcile(port, prepared)) return fail('ordinary_save_pending', saveFence);
    if (!baseline) return fail('workspace_missing', saveFence);
    if (baseline.revision === targetRevision) return confirmReadBack(port, prepared, baseline, true);
    if (!matchesCleanBaseline(writer, prepared, baseline)) return fail('conflict', saveFence);
    if (!destinationExists(baseline.data.subjects, prepared.destination)) return fail('invalid_destination', saveFence);
    if (busy(port)) return fail('ordinary_save_pending', saveFence);
    // Before dispatch, arm the local fence AND prove the token is durable by
    // reading it back. The journal never sees note content or the workspace itself.
    const journalFailure = await persistPending(port, prepared);
    if (journalFailure) return journalFailure;
    const next: T = { ...baseline.data, notes: [note, ...baseline.data.notes] };
    // Last guard at the actual CAS boundary; no intervening await.
    if (!current()) return fail('stale_workspace', saveFence);
    if (busy(port)) return fail('ordinary_save_pending', saveFence);
    if (writer.getRevision() !== prepared.expectedRevision) return fail('conflict', saveFence);
    let acknowledged = false;
    try {
      acknowledged = await writer.saveExact(next) === targetRevision;
    } catch {
      // A response can be lost after storage commits. Inspect before classifying.
    }
    if (!current()) return fail('stale_workspace', saveFence);
    let stored: StoredSnapshot<T> | null;
    try {
      stored = await writer.inspect();
    } catch {
      return fail('save_unverified', saveFence);
    }
    if (!current()) return fail('stale_workspace', saveFence);
    if (!stored || stored.revision === prepared.expectedRevision) return fail('save_unverified', saveFence);
    return confirmReadBack(port, prepared, stored, !acknowledged);
  });
}

/**
 * Boot/recovery needs no original file. Default behavior never attempts a CAS;
 * opt in explicitly to abandoning an attempt proven absent on the SAME baseline.
 * Pass the exact non-content token captured from saveFence.current() when opening
 * the dialog; do not look up the current token again at the point of confirmation.
 * The caller must hold the no-late-CAS journal lease contract described above.
 */
export function reconcilePendingNotebookImport<T extends NotebookSnapshot>(
  port: NotebookImportPort<T>,
  binding: NotebookWorkspaceBinding,
  options: { readonly abandonUnchanged?: NotebookImportAttempt } = {},
): Promise<NotebookReconcileResult> {
  const scope = { ...binding };
  const requested = options.abandonUnchanged;
  // Copy the dialog token up front so mutation while waiting for the lease
  // cannot retarget a user's confirmation.
  const expected = parseJournalAttempt(requested);
  return inWorkspaceJournal(port, scope, async () => {
    const { writer, saveFence } = port;
    const read = await readJournal(port, scope);
    if (!read.ok) return read;
    const prepared = read.pending;
    // Compare under the same lease as the conditional tombstone/clear. An old
    // dialog must never reconcile or abandon a newer attempt in this workspace.
    if (requested !== undefined && (!expected || !prepared || !sameAttempt(expected, prepared))) {
      return fail('stale_recovery_attempt', saveFence);
    }
    if (!prepared) return { ok: true, status: 'idle' };
    if (writerBusy(port)) return fail('ordinary_save_pending', saveFence);
    let stored: StoredSnapshot<T> | null;
    try {
      stored = await writer.inspect();
    } catch {
      return fail('save_unverified', saveFence);
    }
    if (!port.isCurrent(scope)) return fail('stale_workspace', saveFence);
    if (writerBusy(port)) return fail('ordinary_save_pending', saveFence);
    if (!stored) return fail('workspace_missing', saveFence);
    if (stored.revision === prepared.expectedRevision + 1) {
      const verified = await confirmReadBack(port, prepared, stored, true);
      return verified.ok ? { ...verified, status: 'verified' } : verified;
    }
    if (!matchesCleanBaseline(writer, prepared, stored)) return fail('conflict', saveFence);
    if (!expected) return fail('save_reconciliation_pending', saveFence);
    // Exact baseline + same lineage + quiesced writer: nothing was written.
    // Held ordinary edits remain in memory and are now eligible for their usual save.
    const clearFailure = await clearAfterProof(port, prepared, 'abandoned');
    return clearFailure ?? { ok: true, status: 'abandoned' };
  });
}
