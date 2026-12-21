import { canonicalJson, canonicalJsonSha256 as hash } from '../../../domain/canonicalJson';
import type { ExactDesktopWorkspaceWriter } from '../../../domain/persistenceTypes';
import type { WorkspaceSnapshot } from '../../../domain/workspaceTypes';
import type { startTurn } from '../controller';
import { evaluate, type Problem, type Quantity, type Rates } from '../practice';

type Attempt = {
  id: string;
  subject: string;
  parents: string[];
  assisted: boolean;
  problem: Problem;
  submission: Rates;
  places: number | null;
};
type Change =
  | { kind: 'record'; attempt: Attempt; key: Rates | null }
  | { kind: 'challenge' | 'erase'; id: string }
  | { kind: 'correct'; id: string; key: Rates };

export type Operation = { operation: string; profile: string; expectedRevision: number; change: Change };
type Judgment = { key: Rates | null; decision: ReturnType<typeof evaluate> };
type Entry = Attempt & { history: Judgment[]; disputed: boolean };
type Receipt = { operationHash: string; payloadHash: string; revision: number };
type Ledger = { version: 1; profile: string; entries: Entry[]; receipts: Receipt[] };
export type Recovery = Ledger & { fingerprint: string };
type Turn = ReturnType<typeof startTurn>;

function requireValid(value: unknown, reason = 'Invalid practice recovery data.'): asserts value {
  if (!value) throw new Error(reason);
}

function fields(value: object, keys: string) {
  requireValid(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).sort().join(' ') === keys.split(' ').sort().join(' '));
}

function id(value: string) {
  requireValid(typeof value === 'string' && value.length <= 256 && value.trim());
}

function quantity(q: Quantity) {
  fields(q, 'confirmed unit value');
  requireValid(typeof q.confirmed === 'boolean' && typeof q.value === 'string' && q.value.length <= 48 &&
    typeof q.unit === 'string' && q.unit.length <= 32);
}

function rates(pair: Rates) {
  fields(pair, 'disappearance normalized');
  quantity(pair.disappearance);
  quantity(pair.normalized);
}

function judge(attempt: Attempt, key: Rates | null): Judgment {
  if (key !== null) rates(key);
  // Store the JSON representation from the start, including omission of
  // optional precision. It must equal what the SQLite reader returns.
  const decision = evaluate(attempt.problem, attempt.submission, key ?? undefined, attempt.places ?? undefined);
  return { key, decision: JSON.parse(canonicalJson(decision)) };
}

// Treat a backup as untrusted. Verify its entire graph in insertion order, including
// earlier judgments. No persisted counters or cached summaries are authoritative.
export function readRecovery(value?: Recovery): Recovery | undefined {
  if (value === undefined) return;
  const copy: Recovery = structuredClone(value);
  fields(copy, 'version profile entries receipts fingerprint');
  const { fingerprint, ...ledger } = copy;
  requireValid(copy.version === 1 && Array.isArray(copy.entries) && Array.isArray(copy.receipts));
  id(copy.profile);
  requireValid(hash(ledger) === fingerprint);
  const seen = new Map<string, string>();
  for (const entry of copy.entries) {
    fields(entry, 'id subject parents assisted problem submission places history disputed');
    id(entry.id);
    id(entry.subject);
    requireValid(!seen.has(entry.id) && Array.isArray(entry.parents) &&
      new Set(entry.parents).size === entry.parents.length &&
      entry.parents.every(parent => seen.get(parent) === entry.subject));
    seen.set(entry.id, entry.subject);
    requireValid(typeof entry.disputed === 'boolean' && typeof entry.assisted === 'boolean' &&
      (entry.places === null || (Number.isInteger(entry.places) && entry.places >= 0 && entry.places <= 12)));
    fields(entry.problem, 'equation equationConfirmed fixedVolume initial final elapsed');
    requireValid(entry.problem.equation === '2A → 3B' && typeof entry.problem.equationConfirmed === 'boolean'
      && typeof entry.problem.fixedVolume === 'boolean');
    quantity(entry.problem.initial);
    quantity(entry.problem.final);
    quantity(entry.problem.elapsed);
    rates(entry.submission);
    requireValid(Array.isArray(entry.history) && entry.history.length);
    for (const prior of entry.history) {
      requireValid(canonicalJson(prior) === canonicalJson(judge(entry, prior.key)));
    }
  }
  const operations = new Set<string>();
  // Receipts retain their originating revision across SQLite imports.
  for (const row of copy.receipts) {
    fields(row, 'operationHash payloadHash revision');
    requireValid(/^[0-9a-f]{64}$/.test(row.operationHash) && /^[0-9a-f]{64}$/.test(row.payloadHash)
      && !operations.has(row.operationHash) && Number.isSafeInteger(row.revision) && row.revision > 0);
    operations.add(row.operationHash);
  }
  requireValid(copy.receipts.length >= copy.entries.length);
  return copy;
}

export function project(value?: Recovery) {
  const eligible = new Set<string>();
  const progress: { id: string; subject: string; score: number; assisted: boolean }[] = [];
  for (const row of readRecovery(value)?.entries ?? []) {
    const { decision } = row.history[row.history.length - 1];
    if (row.disputed || decision.status !== 'checked' || decision.score === null ||
        !row.parents.every(parent => eligible.has(parent))) continue;
    eligible.add(row.id);
    progress.push({ id: row.id, subject: row.subject, score: decision.score, assisted: row.assisted });
  }
  return progress;
}

export function previewRecovery(value: Recovery | undefined, input: Operation, previous?: Recovery) {
  const op: Operation = structuredClone(input);
  fields(op, 'profile operation expectedRevision change');
  id(op.profile);
  id(op.operation);
  requireValid(Number.isSafeInteger(op.expectedRevision) && op.expectedRevision >= 0);
  const state: Ledger = readRecovery(value) ?? { version: 1, profile: op.profile, entries: [], receipts: [] };
  requireValid(state.profile === op.profile, 'Wrong practice profile.');
  const operationHash = hash(op.operation);
  const payloadHash = hash(op);
  const prior = state.receipts.find(row => row.operationHash === operationHash);
  if (prior) {
    requireValid(prior.payloadHash === payloadHash, 'Operation conflict.');
    return { kind: 'duplicate', receipt: prior } as const;
  }

  const change = op.change;
  const entry = change.kind === 'record' ? change.attempt : state.entries.find(e => e.id === change.id);
  requireValid(entry, 'Attempt unavailable.');
  const affected = new Set([entry.id]);
  for (const row of state.entries) if (row.parents.some(p => affected.has(p))) affected.add(row.id);
  if (change.kind === 'record') {
    fields(change, 'kind attempt key');
    fields(change.attempt, 'id subject parents assisted problem submission places');
    state.entries.push({ ...change.attempt, disputed: false, history: [judge(change.attempt, change.key)] });
  } else {
    const current = state.entries.find(e => e.id === entry.id)!;
    fields(change, change.kind === 'correct' ? 'kind id key' : 'kind id');
    if (change.kind === 'challenge') {
      requireValid(!current.disputed);
      current.disputed = true;
    } else if (change.kind === 'correct') {
      requireValid(change.key && (current.disputed || current.history.at(-1)?.decision.status === 'hold'));
      const next = judge(current, change.key);
      requireValid(next.decision.status === 'checked', 'Correction still needs review.');
      current.history.push(next);
      current.disputed = false;
    } else {
      requireValid(change.kind === 'erase');
      // The approved preview names the entire cascade. Keep only opaque retry receipts.
      state.entries = state.entries.filter(row => !affected.has(row.id));
    }
  }
  const receipt = { operationHash, payloadHash, revision: op.expectedRevision + 1 };
  state.receipts.push(receipt);
  const ledger: Ledger = { version: 1, profile: state.profile, entries: state.entries, receipts: state.receipts };
  const next = readRecovery({ ...ledger, fingerprint: hash(ledger) })!;
  let rollback: Recovery | undefined;
  const removed: string[] = [];
  if (change.kind === 'erase' && previous?.profile === op.profile) {
    const snapshot = readRecovery(previous)!;
    const targets = new Set(affected);
    const entries = snapshot.entries.filter(row => {
      if (row.subject !== entry.subject || (!targets.has(row.id) && !row.parents.some(p => targets.has(p)))) return true;
      targets.add(row.id);
      removed.push(row.id);
      return false;
    });
    if (removed.length) {
      const sanitized = { version: snapshot.version, profile: snapshot.profile, entries, receipts: snapshot.receipts };
      rollback = { ...sanitized, fingerprint: hash(sanitized) };
    }
  }
  const diff = canonicalJson({ op, removedFromRollback: removed, affected: [...affected], before: value?.fingerprint ?? null,
    result: next.entries.find(row => row.id === entry.id)?.history.at(-1) ?? null,
    eligible: project(next).filter(row => affected.has(row.id)) });
  return { kind: 'preview', next, rollback, receipt, subject: entry.subject, target: entry.id, diff } as const;
}

export interface Approval {
  turn: Turn;
  token: ReturnType<Turn['approve']>;
}

// Caller owns the exclusive workspace lane and pauses ordinary saves through
// readback. Verify disk even after a rejected promise. A mismatched readback
// permanently fences this writer rather than letting stale autosaves run.
export async function commitRecovery(
  writer: ExactDesktopWorkspaceWriter, operation: Operation, approval: Approval,
  current: () => boolean,
) {
  const op = structuredClone(operation);
  const { turn, token } = approval;
  function check() {
    turn.check();
    requireValid(current() && !writer.isFenced?.() && turn.scope.profile === op.profile &&
      turn.allowed.study && turn.scope.retention === "normal", 'Practice review expired.');
  }
  check();
  const start = await writer.inspect();
  check();
  requireValid(start && start.revision === writer.getRevision(), 'Workspace changed.');
  const plan = previewRecovery(start.data.pipRecovery, op, start.data.previousWorkspace?.pipRecovery);
  if (plan.kind === 'duplicate') return plan;
  requireValid(start.revision === op.expectedRevision && turn.scope.workspaceRevision === String(start.revision)
    && start.data.subjects.some(s => s.id === plan.subject && !s.archived), 'Review current workspace first.');
  const proposal = turn.consume(token);
  requireValid(proposal.operation === op.operation && proposal.subject === plan.subject &&
    proposal.target.profile === op.profile && proposal.target.id === plan.target &&
    proposal.target.revision === String(start.revision) && proposal.diff === plan.diff, 'Unapproved change.');
  const intended: WorkspaceSnapshot = { ...start.data, pipRecovery: plan.next };
  if (plan.rollback && start.data.previousWorkspace)
    intended.previousWorkspace = { ...start.data.previousWorkspace, pipRecovery: plan.rollback };
  check();
  requireValid(writer.getRevision() === start.revision, 'Workspace changed before dispatch.');
  try {
    await writer.saveExact(intended);
  } catch {
    // A missing acknowledgement does not prove that the transaction rolled back.
  }
  const actual = await writer.inspect().catch(() => null);
  if (actual && actual.revision === start.revision && writer.getRevision() === start.revision &&
      hash(actual.data) === hash(start.data)) throw new Error('No commit. Review before retrying.');
  if (!actual || actual.revision !== plan.receipt.revision || hash(actual.data) !== hash(intended) ||
      (writer.getRevision() !== actual.revision && !writer.adoptCommittedRevision(start.revision, actual.revision))) {
    const reason = 'Practice save uncertain. Reload before editing.';
    writer.fence?.(reason);
    throw new Error(reason);
  }
  // A successful durable write must still be adopted when the turn was cancelled
  // in flight. The host checks ownership before rendering any success message.
  return { kind: 'committed', receipt: plan.receipt, snapshot: intended } as const;
}
