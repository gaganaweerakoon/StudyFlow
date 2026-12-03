// Isolated, single-process reference only. Not mounted by the app. There is no
// session verification, network, disk, logging, or production persistence here.
// The caller must obtain account/session and approved-source metadata from a
// trusted UI/auth boundary, never from an HTTP payload masquerading as consent.
import { createHash, randomUUID } from 'node:crypto';
import { PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES } from './pdfStudyNoteBatchContract.ts';

/** Opaque non-secret account/session handles, never raw credentials or tokens. */
export interface PdfStudyNoteRunBinding {
  readonly accountId: string;
  readonly sessionId: string;
  readonly runId: string;
}

export interface PdfStudyNoteCheckedSelection {
  /** Trusted revision of checked/readable pages and destination, not file metadata. */
  readonly revision: string;
  readonly batches: readonly { readonly batchId: string; readonly digest: string; readonly requestBytes: number }[];
}

export interface PdfStudyNoteConfirmedSend {
  readonly kind: 'pdf_notes_send_confirmed';
  readonly eventId: string;
  readonly binding: PdfStudyNoteRunBinding;
  readonly selectionDigest: string;
}

export interface PdfStudyNoteGrantReferenceLimits {
  readonly grantTtlMs: number;
  readonly accountWindowMs: number;
  readonly maxTrackedAccounts: number;
  readonly maxTrackedRuns: number;
  readonly maxTrackedRunsPerAccount: number;
  readonly maxBatchesPerRun: number;
  readonly maxConfirmationsPerRun: number;
  readonly maxAccountAttempts: number;
  readonly maxAccountBytes: number;
  readonly maxRunAttempts: number;
  readonly maxRunBytes: number;
  readonly maxBatchAttempts: number;
  readonly maxAccountConcurrent: number;
  readonly maxRunConcurrent: number;
  readonly maxBatchConcurrent: number;
}

export const PDF_STUDY_NOTE_GRANT_REFERENCE_DEFAULTS: PdfStudyNoteGrantReferenceLimits = Object.freeze({
  grantTtlMs: 60_000, accountWindowMs: 60_000, maxTrackedAccounts: 128, maxTrackedRuns: 512,
  maxTrackedRunsPerAccount: 32, maxBatchesPerRun: 128, maxConfirmationsPerRun: 4,
  maxAccountAttempts: 128, maxAccountBytes: 8 * 1024 * 1024,
  maxRunAttempts: 64, maxRunBytes: 4 * 1024 * 1024, maxBatchAttempts: 3,
  maxAccountConcurrent: 4, maxRunConcurrent: 2, maxBatchConcurrent: 1,
});

const maxima: PdfStudyNoteGrantReferenceLimits = {
  grantTtlMs: 300_000, accountWindowMs: 3_600_000, maxTrackedAccounts: 512, maxTrackedRuns: 4_096,
  maxTrackedRunsPerAccount: 128, maxBatchesPerRun: 512, maxConfirmationsPerRun: 16,
  maxAccountAttempts: 1_024, maxAccountBytes: 32 * 1024 * 1024,
  maxRunAttempts: 512, maxRunBytes: 16 * 1024 * 1024, maxBatchAttempts: 8,
  maxAccountConcurrent: 32, maxRunConcurrent: 16, maxBatchConcurrent: 8,
};

export interface PdfStudyNoteAttemptLease {
  /** Combines request abort with grant revocation/expiry. */
  readonly signal: AbortSignal;
  /** Single-use; privately frees the in-flight slot only when this work settles. */
  readonly dispatch: <T>(work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  /** Idempotent release only when dispatch never started. Never refunds the charge. */
  readonly abandon: () => void;
}

/** A future lease-enabled route must wrap the actual transport promise, not the
 * response/deadline race, so disconnects cannot free a still-running SDK slot.
 * An SDK that never stops keeps the slot occupied until supervised worker disposal.
 */
export async function withPdfStudyNoteAttemptLease<T>(
  lease: PdfStudyNoteAttemptLease, dispatch: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return lease.dispatch(dispatch);
}

export interface PdfStudyNoteReferenceGrant {
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly getAuthorizedBatchDigest: (batchId: string) => string | undefined;
  /** A successful reservation is an attempted dispatch: charged immediately even
   * if cancelled before transport starts. This synchronous critical section is
   * atomic only in the current JS process.
   */
  readonly reserveProviderAttempt: (
    input: { readonly batchId: string; readonly requestBytes: number }, signal: AbortSignal,
  ) => PdfStudyNoteAttemptLease | undefined;
}

interface BatchMeta { readonly digest: string; readonly requestBytes: number }
interface SelectionContent { readonly contentDigest: string; readonly batches: ReadonlyMap<string, BatchMeta> }
interface Selection extends SelectionContent { readonly digest: string }
interface Approval {
  readonly abort: AbortController;
  readonly expiresAt: number;
  timer?: ReturnType<typeof setTimeout>;
}
interface Account {
  /** Fixed, non-sliding window for cumulative calls/bytes. Concurrent leases
   * are kept independently across window boundaries.
   */
  windowEndsAt: number;
  windowAttempts: number;
  windowBytes: number;
  inFlight: number;
  trackedRuns: number;
  revokedSessions: Set<string>;
}
interface Run {
  readonly account: Account;
  readonly accountId: string;
  readonly sessionId: string;
  closed: boolean;
  selection?: Selection;
  approval?: Approval;
  confirmedEvents: Set<string>;
  attempts: number;
  bytes: number;
  inFlight: number;
  batchAttempts: Map<string, number>;
  batchInFlight: Map<string, number>;
}

const safeId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(v);
const uuidV4 = (v: unknown): v is string => typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(v);
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);

function exactData(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && 'value' in descriptor;
  });
}

function validBinding(binding: unknown): binding is PdfStudyNoteRunBinding {
  return exactData(binding, ['accountId', 'sessionId', 'runId']) &&
    safeId(binding.accountId) && safeId(binding.sessionId) && safeId(binding.runId);
}

const validBytes = (bytes: unknown): bytes is number => typeof bytes === 'number' &&
  Number.isSafeInteger(bytes) && bytes > 0 && bytes <= PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES;

function readSelection(value: unknown, maxBatches: number): SelectionContent | undefined {
  if (!exactData(value, ['revision', 'batches']) || !digest(value.revision) ||
    !Array.isArray(value.batches) || value.batches.length < 1 || value.batches.length > maxBatches) return;

  const batches = new Map<string, BatchMeta>();
  for (const item of value.batches) {
    if (!exactData(item, ['batchId', 'digest', 'requestBytes']) || !uuidV4(item.batchId) || !digest(item.digest) ||
      !validBytes(item.requestBytes) || batches.has(item.batchId)) return;
    batches.set(item.batchId, Object.freeze({ digest: item.digest, requestBytes: item.requestBytes }));
  }
  const sorted = [...batches].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1);
  const contentDigest = createHash('sha256').update(JSON.stringify([value.revision, sorted])).digest('hex');
  return { contentDigest, batches };
}

/** No counters are evicted within an instance, so recreating a grant or
 * reselecting pages cannot reset run/account limits. At bounded record capacity,
 * newly issued runs fail closed (existing grants remain within their limits).
 * This is not a cross-process rate authority and is reset by process restart.
 */
export function createPdfStudyNoteGrantReference(options: {
  readonly limits?: Partial<PdfStudyNoteGrantReferenceLimits>;
  /** Test-only opt-in clock. Default is monotonic process-local time. */
  readonly now?: () => number;
} = {}) {
  const limits = { ...PDF_STUDY_NOTE_GRANT_REFERENCE_DEFAULTS, ...options.limits };
  for (const key of Object.keys(limits) as (keyof PdfStudyNoteGrantReferenceLimits)[]) {
    if (!Object.hasOwn(maxima, key) || !Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > maxima[key]) {
      throw new RangeError('Invalid PDF study note consent/budget limit.');
    }
  }
  const accounts = new Map<string, Account>();
  const runs = new Map<string, Run>();
  const now = options.now ?? (() => performance.now());
  let lastTime = 0;
  let disposed = false;

  const time = () => {
    const ticks = now();
    if (!Number.isFinite(ticks) || ticks < 0) throw new RangeError('Invalid PDF study note grant clock.');
    lastTime = Math.max(lastTime, ticks);
    return lastTime;
  };
  const runKey = (binding: PdfStudyNoteRunBinding) => JSON.stringify([binding.accountId, binding.runId]);
  const boundRun = (binding: PdfStudyNoteRunBinding) => {
    if (disposed || !validBinding(binding)) return;
    const run = runs.get(runKey(binding));
    return run && !run.closed && run.sessionId === binding.sessionId ? run : undefined;
  };

  function detachApproval(run: Run): Approval | undefined {
    const approval = run.approval;
    run.approval = undefined;
    if (approval?.timer !== undefined) clearTimeout(approval.timer);
    return approval;
  }

  function endApproval(run: Run) {
    detachApproval(run)?.abort.abort();
  }

  function current(run: Run, selection: Selection, approval: Approval, ticks?: number): boolean {
    if (disposed || run.closed || run.approval !== approval || run.selection !== selection || approval.abort.signal.aborted) return false;
    if ((ticks ?? time()) < approval.expiresAt) return true;
    endApproval(run);
    return false;
  }

  function startExpiry(run: Run, selection: Selection, approval: Approval) {
    const schedule = () => {
      if (!current(run, selection, approval)) return;
      approval.timer = setTimeout(schedule, Math.max(1, Math.ceil(approval.expiresAt - time())));
      approval.timer.unref();
    };
    schedule();
  }

  function registerCheckedSelection(binding: PdfStudyNoteRunBinding, input: PdfStudyNoteCheckedSelection): string | undefined {
    if (disposed || !validBinding(binding)) return;
    const selection = readSelection(input, limits.maxBatchesPerRun);
    if (!selection) {
      clearCheckedSelection(binding); // empty or invalid current display cannot leave a prior grant usable
      return;
    }
    const key = runKey(binding);
    let run = runs.get(key);
    if (run && (run.closed || run.sessionId !== binding.sessionId)) return;
    if (!run) {
      let account = accounts.get(binding.accountId);
      if (runs.size >= limits.maxTrackedRuns || (account && (account.trackedRuns >= limits.maxTrackedRunsPerAccount ||
        account.revokedSessions.has(binding.sessionId))) || (!account && accounts.size >= limits.maxTrackedAccounts)) return;
      if (!account) {
        account = {
          windowEndsAt: 0, windowAttempts: 0, windowBytes: 0, inFlight: 0, trackedRuns: 0, revokedSessions: new Set(),
        };
        accounts.set(binding.accountId, account);
      }
      account.trackedRuns++;
      run = {
        account, accountId: binding.accountId, sessionId: binding.sessionId, closed: false,
        confirmedEvents: new Set(), attempts: 0, bytes: 0, inFlight: 0, batchAttempts: new Map(), batchInFlight: new Map(),
      };
      runs.set(key, run);
    }
    if (run.selection?.contentDigest === selection.contentDigest) return run.selection.digest;
    // The public receipt is tied to a fresh selection epoch. A delayed,
    // never-consumed send for A must not become valid after A -> B -> A.
    const receipt = createHash('sha256').update(JSON.stringify([selection.contentDigest, randomUUID()])).digest('hex');
    run.selection = { ...selection, digest: receipt };
    endApproval(run);
    return run.selection?.digest === receipt ? receipt : undefined;
  }

  /** Receives only a trusted, explicit send action tied to the displayed checked
   * selection. Page preparation or authorization lookups alone cannot grant consent.
   */
  function recordConfirmedSend(event: PdfStudyNoteConfirmedSend): boolean {
    if (!exactData(event, ['kind', 'eventId', 'binding', 'selectionDigest']) || event.kind !== 'pdf_notes_send_confirmed' ||
      !safeId(event.eventId) || !digest(event.selectionDigest) || !validBinding(event.binding)) return false;
    const run = boundRun(event.binding);
    if (!run?.selection || run.selection.digest !== event.selectionDigest ||
      run.confirmedEvents.has(event.eventId) || run.confirmedEvents.size >= limits.maxConfirmationsPerRun) return false;

    const approval = { abort: new AbortController(), expiresAt: time() + limits.grantTtlMs };
    const prior = detachApproval(run);
    run.confirmedEvents.add(event.eventId);
    run.approval = approval;
    startExpiry(run, run.selection, approval);
    prior?.abort.abort();
    return true;
  }

  function authorize(binding: PdfStudyNoteRunBinding): PdfStudyNoteReferenceGrant | undefined {
    const run = boundRun(binding);
    const selection = run?.selection;
    const approval = run?.approval;
    if (!run || !selection || !approval || !current(run, selection, approval)) return;
    const isCurrent = () => current(run, selection, approval);
    return Object.freeze({
      signal: approval.abort.signal,
      isCurrent,
      getAuthorizedBatchDigest: (batchId: string) => isCurrent() ? selection.batches.get(batchId)?.digest : undefined,
      reserveProviderAttempt: (
        input: { readonly batchId: string; readonly requestBytes: number }, signal: AbortSignal,
      ) => {
        if (signal.aborted || !isCurrent() || !exactData(input, ['batchId', 'requestBytes']) ||
          !uuidV4(input.batchId) || !validBytes(input.requestBytes)) return;
        const { batchId, requestBytes } = input;
        if (selection.batches.get(batchId)?.requestBytes !== requestBytes) return;
        const account = run.account;
        const ticks = time();
        if (signal.aborted || !current(run, selection, approval, ticks)) return;
        // A distinct call/byte window never releases active work from the previous one.
        if (ticks >= account.windowEndsAt) {
          account.windowEndsAt = ticks + limits.accountWindowMs;
          account.windowAttempts = 0;
          account.windowBytes = 0;
        }
        const batchAttempts = run.batchAttempts.get(batchId) ?? 0;
        const batchInFlight = run.batchInFlight.get(batchId) ?? 0;
        if (account.windowAttempts >= limits.maxAccountAttempts || account.windowBytes + requestBytes > limits.maxAccountBytes ||
          run.attempts >= limits.maxRunAttempts || run.bytes + requestBytes > limits.maxRunBytes ||
          batchAttempts >= limits.maxBatchAttempts || account.inFlight >= limits.maxAccountConcurrent ||
          run.inFlight >= limits.maxRunConcurrent || batchInFlight >= limits.maxBatchConcurrent) return;
        account.windowAttempts++;
        account.windowBytes += requestBytes;
        account.inFlight++;
        run.attempts++;
        run.bytes += requestBytes;
        run.inFlight++;
        run.batchAttempts.set(batchId, batchAttempts + 1);
        run.batchInFlight.set(batchId, batchInFlight + 1);

        let phase: 'reserved' | 'running' | 'released' = 'reserved';
        const leaseSignal = AbortSignal.any([approval.abort.signal, signal]);
        const release = () => {
          phase = 'released';
          account.inFlight--;
          run.inFlight--;
          const pending = (run.batchInFlight.get(batchId) ?? 1) - 1;
          if (pending === 0) run.batchInFlight.delete(batchId);
          else run.batchInFlight.set(batchId, pending);
        };
        return Object.freeze({
          signal: leaseSignal,
          dispatch: async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
            if (phase !== 'reserved') throw new Error('PDF study note attempt lease is no longer dispatchable.');
            phase = 'running';
            try {
              if (!isCurrent()) throw new DOMException('PDF study note attempt no longer authorized.', 'AbortError');
              leaseSignal.throwIfAborted();
              const result = await work(leaseSignal);
              if (!isCurrent()) throw new DOMException('PDF study note attempt no longer authorized.', 'AbortError');
              leaseSignal.throwIfAborted();
              return result;
            } finally {
              release();
            }
          },
          abandon: () => {
            if (phase === 'reserved') release();
          },
        });
      },
    });
  }

  function clearCheckedSelection(binding: PdfStudyNoteRunBinding) {
    const run = boundRun(binding);
    if (!run) return;
    run.selection = undefined;
    endApproval(run);
  }

  function revokeRun(binding: PdfStudyNoteRunBinding) {
    const run = boundRun(binding);
    if (!run) return;
    run.closed = true;
    run.selection = undefined;
    endApproval(run);
  }

  function revokeSession(accountId: string, sessionId: string) {
    if (disposed || !safeId(accountId) || !safeId(sessionId)) return;
    const account = accounts.get(accountId);
    if (!account) return;
    const affected = [...runs.values()].filter(run => run.accountId === accountId && run.sessionId === sessionId);
    // Track only known sessions, bounded by the permanent run records. Upstream
    // authenticated session verification remains required for untracked sessions.
    if (affected.length) account.revokedSessions.add(sessionId);
    const approvals = affected.map(run => {
      run.closed = true;
      run.selection = undefined;
      return detachApproval(run);
    });
    for (const approval of approvals) approval?.abort.abort();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const run of runs.values()) endApproval(run);
    runs.clear();
    accounts.clear();
  }

  return Object.freeze({ registerCheckedSelection, clearCheckedSelection, recordConfirmedSend, authorize, revokeRun, revokeSession, dispose });
}
