import {
  assemblePdfStudyNoteDraft, createPdfStudyNotePlan, recordPdfStudyBatchAttempt, startPdfStudyNoteRun,
  type PdfStudyBatch, type PdfStudyBatchLimits, type PdfStudyDraft, type PdfStudyPlan, type PdfStudyProviderResponse, type PdfStudySourceInput,
} from './pdfStudyNoteCoverage';
import {
  revalidatePdfStudyNoteDestination, type PdfStudyNoteDestinationPath, type PdfStudyNoteDestinationResult,
  type PdfStudyNoteDestinationScope, type PdfStudyNoteSyllabusSubject,
} from './pdfStudyNoteDestination';

export interface PdfStudyRunSourceIdentity {
  readonly sourceId: string;
  /** Local version also changes if extraction or reading order changes. */
  readonly sourceVersion: string;
  /** SHA-256 of the original bytes, computed by the trusted local caller. */
  readonly contentSha256: string;
  readonly pageCount: number;
  /** 1-based viewer pages, absent means all. */
  readonly selectedPages?: readonly number[];
}

export interface PdfStudyRunIdentity {
  readonly scope: PdfStudyNoteDestinationScope;
  readonly sources: readonly PdfStudyRunSourceIdentity[];
  /** Output language already resolved locally, not a user-provided prompt. */
  readonly outputLanguage: string;
}

export interface PdfStudyRunInput extends Omit<PdfStudyRunIdentity, 'sources'> {
  readonly sources: readonly (PdfStudySourceInput & { readonly contentSha256: string })[];
  readonly limits?: PdfStudyBatchLimits;
  readonly requestLimits?: PdfStudyRunRequestLimits;
}

/** Local counts and serialized adapter request bytes; not provider tokens, billing, or network bytes. */
export interface PdfStudyRunRequestLimits {
  readonly deadlineMs?: number;
  readonly maxCalls?: number;
  readonly maxRequestBytes?: number;
  readonly maxAttemptsPerBatch?: number;
}

export interface PdfStudyRunProviderRequest {
  readonly batchId: string;
  readonly outputLanguage: string;
  readonly chunks: readonly { readonly chunkId: string; readonly text: string }[];
}

export type PdfStudyRunProvider = (input: PdfStudyRunProviderRequest, signal: AbortSignal) => Promise<PdfStudyProviderResponse>;

export interface PdfStudyRunDeps {
  readonly provider: PdfStudyRunProvider;
  /** Optional local admission, never passed to the adapter or included in request bytes. */
  readonly admitReturnedBatch?: (batch: PdfStudyBatch, envelope: PdfStudyProviderResponse) => PdfStudyProviderResponse;
  /** The route must abort this when it is disposed or its live scope changes, even if no preview is polling. */
  readonly signal?: AbortSignal;
  /** Read active workspace/run, local source manifests, selection and language, never stale component props. */
  readonly readLiveIdentity: () => PdfStudyRunIdentity | undefined;
}

type CapReason = 'call_limit' | 'byte_limit' | 'attempt_limit';
export interface PdfStudyRunBudgetPreview {
  readonly callsUsed: number;
  readonly maxCalls: number;
  readonly requestBytesUsed: number;
  readonly maxRequestBytes: number;
  readonly deadlineMs: number;
  readonly maxAttemptsPerBatch: number;
  readonly timedOutCalls: number;
  readonly retryableBatches: number;
  readonly cappedBatches: Readonly<Record<CapReason, number>>;
}

type ActivePreview = {
  readonly status: 'active';
  readonly draft: PdfStudyDraft;
  readonly generation: 'pending' | 'running' | 'settled';
  readonly requiresPartialAcknowledgement: boolean;
  readonly budget: PdfStudyRunBudgetPreview;
};
type StopReason = 'stale' | 'cancelled';
export type PdfStudyRunPreview = ActivePreview | { readonly status: StopReason };
type ReadyDestination = Extract<PdfStudyNoteDestinationResult, { status: 'ready' }>;
type DestinationBlock = Extract<PdfStudyNoteDestinationResult, { status: 'blocked' }>;

type SaveResult =
  | { readonly status: 'eligible'; readonly draft: PdfStudyDraft; readonly identity: PdfStudyRunIdentity;
      readonly destination: ReadyDestination; readonly partialAcknowledged: boolean }
  | { readonly status: 'blocked'; readonly reason: StopReason | 'incomplete_attempt' | 'no_study_content' | 'acknowledgement_required' }
  | { readonly status: 'blocked'; readonly reason: 'destination'; readonly destination: DestinationBlock };

export interface PdfStudyRunController {
  readonly cancel: () => void;
  readonly preview: () => PdfStudyRunPreview;
  /** One sequential attempt for each unaccepted batch (including explicit retries on subsequent calls). */
  readonly runPending: () => Promise<PdfStudyRunPreview>;
  /** Only pass the exact settled preview presented to, and acknowledged by, the user. */
  readonly acknowledgePartial: (displayed: PdfStudyRunPreview) => boolean;
  /** Read-only handoff. A future write path must make its own atomic scope/destination check. */
  readonly prepareSave: (selection: {
    readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
    readonly currentDestination?: PdfStudyNoteDestinationPath;
    readonly binding: ReadyDestination['binding'];
  }) => SaveResult;
}

const stoppedPreviews = Object.freeze({
  stale: Object.freeze({ status: 'stale' } as const),
  cancelled: Object.freeze({ status: 'cancelled' } as const),
});

const textEncoder = new TextEncoder();

function readRequestLimits(limits: PdfStudyRunRequestLimits = {}): Required<PdfStudyRunRequestLimits> {
  const limit = (value: number | undefined, fallback: number, maximum: number) => {
    const configured = value === undefined ? fallback : value;
    if (!Number.isSafeInteger(configured) || configured < 1 || configured > maximum) {
      throw new Error('Invalid PDF study note request limit');
    }
    return configured;
  };
  return {
    deadlineMs: limit(limits.deadlineMs, 60_000, 180_000),
    maxCalls: limit(limits.maxCalls, 128, 512),
    maxRequestBytes: limit(limits.maxRequestBytes, 4 * 1024 * 1024, 16 * 1024 * 1024),
    maxAttemptsPerBatch: limit(limits.maxAttemptsPerBatch, 3, 5),
  };
}

type AttemptResult = { readonly kind: 'returned'; readonly envelope: PdfStudyProviderResponse } |
  { readonly kind: 'failed' | 'timeout' | 'cancelled' };

/**
 * Abort is cooperative for the adapter. Independently settle locally so an adapter
 * that fails to honor cancellation can neither stall the run nor publish a late result.
 */
function attemptProvider(
  provider: PdfStudyRunProvider, request: PdfStudyRunProviderRequest, runSignal: AbortSignal, timeoutMs: number,
): Promise<AttemptResult> {
  if (runSignal.aborted) return Promise.resolve({ kind: 'cancelled' });
  return new Promise(resolve => {
    const attempt = new AbortController();
    const deadline = performance.now() + timeoutMs;
    let settled = false;
    const finish = (result: AttemptResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      runSignal.removeEventListener('abort', onAbort);
      if (result.kind === 'timeout' || result.kind === 'cancelled') attempt.abort();
      resolve(result);
    };
    const onAbort = () => finish({ kind: 'cancelled' });
    const timer = setTimeout(() => finish({ kind: 'timeout' }), timeoutMs);
    runSignal.addEventListener('abort', onAbort, { once: true });
    const fromProvider = (result: AttemptResult) =>
      finish(performance.now() >= deadline ? { kind: 'timeout' } : result);
    try {
      Promise.resolve(provider(request, attempt.signal)).then(
        envelope => fromProvider({ kind: 'returned', envelope }),
        () => fromProvider({ kind: 'failed' }),
      );
    } catch {
      fromProvider({ kind: 'failed' });
    }
  });
}

/** Structural backstop only; it cannot verify correctness or study value. */
function hasStudyContent(draft: PdfStudyDraft): boolean {
  return draft.sections.some(section => {
    const body = section.kind === 'worked_example' ? [...section.steps, section.conclusion] : section.paragraphs;
    return body.some(text => {
      if (!/[\p{L}\p{N}]/u.test(text)) return false;
      const label = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
      return !/^(?:todo|tbd|n a|placeholder|insert (?:text|notes)|notes(?: go)? here|content(?: goes)? here|coming soon)$/u.test(label);
    });
  });
}

function safeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
}

function freezeIdentity(input: PdfStudyRunIdentity): PdfStudyRunIdentity {
  const { workspaceId, runId, subjectId } = input.scope;
  if (!safeId(workspaceId) || !safeId(runId) || (subjectId !== undefined && !safeId(subjectId))) {
    throw new Error('Invalid PDF study note scope');
  }
  if (typeof input.outputLanguage !== 'string' || !input.outputLanguage || input.outputLanguage.length > 80) {
    throw new Error('Invalid PDF study note output language');
  }
  const [outputLanguage] = Intl.getCanonicalLocales(input.outputLanguage);
  const sourceIds = new Set<string>();
  const sources = input.sources.map(({ sourceId, sourceVersion, contentSha256, pageCount, selectedPages }) => {
    if (!safeId(sourceId) || sourceIds.has(sourceId) || !safeId(sourceVersion) ||
      typeof contentSha256 !== 'string' || !/^[a-f0-9]{64}$/iu.test(contentSha256) ||
      !Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 100_000 ||
      (selectedPages !== undefined && (!Array.isArray(selectedPages) ||
      selectedPages.some(page => !Number.isSafeInteger(page) || page < 1 || page > pageCount)))) {
      throw new Error('Invalid PDF study note source identity');
    }
    sourceIds.add(sourceId);
    return Object.freeze({
      sourceId, sourceVersion, contentSha256: contentSha256.toLowerCase(), pageCount,
      ...(selectedPages === undefined ? {} : { selectedPages: Object.freeze([...new Set(selectedPages)].sort((a, b) => a - b)) }),
    });
  });
  return Object.freeze({
    scope: Object.freeze({ workspaceId, runId, subjectId }),
    outputLanguage, sources: Object.freeze(sources),
  });
}

/** Replace local IDs before the plan reaches the adapter; viewer provenance remains private. */
function withOpaqueWireIds(plan: PdfStudyPlan): PdfStudyPlan {
  const ids = new Map<string, string>();
  const batches = plan.batches.map(batch => Object.freeze({
    ...batch,
    batchId: crypto.randomUUID(),
    chunks: Object.freeze(batch.chunks.map(chunk => {
      const chunkId = crypto.randomUUID();
      ids.set(chunk.chunkId, chunkId);
      return Object.freeze({ ...chunk, chunkId });
    })),
  }));
  const pages = plan.pages.map(page => Object.freeze({
    ...page,
    chunkIds: Object.freeze(page.chunkIds.map(id => ids.get(id)!)),
  }));
  return Object.freeze({ ...plan, batches: Object.freeze(batches), pages: Object.freeze(pages) });
}

export function createPdfStudyRunController(input: PdfStudyRunInput, deps: PdfStudyRunDeps): PdfStudyRunController {
  const identity = freezeIdentity(input);
  // Fixed field order and canonical page sets allow exact comparison without retaining unrelated state.
  const identityKey = JSON.stringify(identity);
  const plan = withOpaqueWireIds(createPdfStudyNotePlan(identity.scope.runId, input.sources, input.limits));
  const limits = readRequestLimits(input.requestLimits);
  const requests = new Map(plan.batches.map(batch => {
    const request = Object.freeze({
      batchId: batch.batchId,
      outputLanguage: identity.outputLanguage,
      chunks: Object.freeze(batch.chunks.map(({ chunkId, text }) => Object.freeze({ chunkId, text }))),
    });
    return [batch.batchId, { request, bytes: textEncoder.encode(JSON.stringify(request)).length }] as const;
  }));
  const readLiveIdentity = deps.readLiveIdentity;
  const provider = deps.provider;
  let run = startPdfStudyNoteRun(plan);
  const runAbort = new AbortController();
  const externalSignal = deps.signal;
  let stopped: StopReason | undefined;
  let callsUsed = 0;
  let requestBytesUsed = 0;
  let timedOutCalls = 0;
  const attemptCounts = new Map<string, number>();
  let working: Promise<PdfStudyRunPreview> | undefined;
  let cachedPreview: ActivePreview | undefined;
  let acknowledgedPreview: ActivePreview | undefined;

  function stop(reason: StopReason): void {
    if (stopped) return;
    stopped = reason;
    cachedPreview = undefined;
    acknowledgedPreview = undefined;
    externalSignal?.removeEventListener('abort', cancel);
    runAbort.abort();
  }

  function cancel(): void {
    stop('cancelled');
  }

  if (externalSignal?.aborted) cancel();
  else externalSignal?.addEventListener('abort', cancel, { once: true });

  function fresh(): boolean {
    if (stopped) return false;
    try {
      const live = readLiveIdentity();
      if (!stopped && live && JSON.stringify(freezeIdentity(live)) === identityKey) return true;
    } catch { /* No live evidence: fail closed. */ }
    stop('stale');
    return false;
  }

  function capFor(batchId: string): CapReason | undefined {
    if ((attemptCounts.get(batchId) ?? 0) >= limits.maxAttemptsPerBatch) return 'attempt_limit';
    if (callsUsed >= limits.maxCalls) return 'call_limit';
    if (requestBytesUsed + requests.get(batchId)!.bytes > limits.maxRequestBytes) return 'byte_limit';
  }

  function preview(): PdfStudyRunPreview {
    if (!fresh()) return stoppedPreviews[stopped!];
    if (cachedPreview) return cachedPreview;
    const draft = assemblePdfStudyNoteDraft(run);
    let canAttemptUnsentBatch = false;
    let retryableBatches = 0;
    const cappedBatches = { call_limit: 0, byte_limit: 0, attempt_limit: 0 };
    for (const { batchId } of plan.batches) {
      const outcome = run.outcomes[batchId];
      if (outcome?.kind === 'accepted') continue;
      const cap = capFor(batchId);
      if (cap) cappedBatches[cap]++;
      else if (outcome) retryableBatches++;
      else canAttemptUnsentBatch = true;
    }
    const generation = working ? 'running' : canAttemptUnsentBatch ? 'pending' : 'settled';
    cachedPreview = Object.freeze({
      status: 'active', draft, generation,
      requiresPartialAcknowledgement: draft.status === 'partial' || draft.status === 'accounted_with_exclusions',
      budget: Object.freeze({
        ...limits, callsUsed, requestBytesUsed, timedOutCalls, retryableBatches, cappedBatches: Object.freeze(cappedBatches),
      }),
    });
    return cachedPreview;
  }

  function runPending(): Promise<PdfStudyRunPreview> {
    if (!fresh()) return Promise.resolve(stoppedPreviews[stopped!]);
    if (working) return working;
    const pending = plan.batches.filter(({ batchId }) => run.outcomes[batchId]?.kind !== 'accepted' && !capFor(batchId));
    if (!pending.length) return Promise.resolve(preview());
    cachedPreview = undefined;
    acknowledgedPreview = undefined;
    // The microtask queues provider invocation only after working is set, including reentrant calls.
    working = Promise.resolve().then(async () => {
      try {
        for (const batch of pending) {
          const {batchId} = batch;
          if (!fresh()) break;
          if (capFor(batchId)) continue;
          const { request, bytes } = requests.get(batchId)!;
          callsUsed++;
          requestBytesUsed += bytes;
          attemptCounts.set(batchId, (attemptCounts.get(batchId) ?? 0) + 1);
          cachedPreview = undefined;
          const result = await attemptProvider(provider, request, runAbort.signal, limits.deadlineMs);
          if (!fresh() || result.kind === 'cancelled') break;
          if (result.kind === 'timeout') timedOutCalls++;
          try {
            const envelope = result.kind === 'returned'
              ? (deps.admitReturnedBatch ? deps.admitReturnedBatch(batch,result.envelope) : result.envelope)
              : undefined;
            run = recordPdfStudyBatchAttempt(run, result.kind === 'returned'
              ? { batchId, kind: 'returned', finishReason: envelope?.finishReason, response: envelope?.response }
              : { batchId, kind: 'failed' });
          } catch {
            run = recordPdfStudyBatchAttempt(run, { batchId, kind: 'failed' });
          }
          cachedPreview = undefined;
        }
      } finally {
        working = undefined;
        cachedPreview = undefined;
      }
      return preview();
    });
    return working;
  }

  function acknowledgePartial(displayed: PdfStudyRunPreview): boolean {
    const current = preview();
    if (current !== displayed || current.status !== 'active' || current.generation !== 'settled' ||
      !current.requiresPartialAcknowledgement || !hasStudyContent(current.draft)) return false;
    acknowledgedPreview = current;
    return true;
  }

  const prepareSave: PdfStudyRunController['prepareSave'] = ({ subjects, currentDestination, binding }) => {
    const current = preview();
    if (current.status !== 'active') return { status: 'blocked', reason: current.status };
    if (current.generation !== 'settled') return { status: 'blocked', reason: 'incomplete_attempt' };
    if (!hasStudyContent(current.draft)) return { status: 'blocked', reason: 'no_study_content' };
    const partialAcknowledged = acknowledgedPreview === current;
    if (current.requiresPartialAcknowledgement && !partialAcknowledged) {
      return { status: 'blocked', reason: 'acknowledgement_required' };
    }
    const destination = revalidatePdfStudyNoteDestination(subjects, identity.scope, currentDestination, binding);
    if (destination.status === 'blocked') return { status: 'blocked', reason: 'destination', destination };
    // The returned handoff is advisory, not a durable save permission.
    return { status: 'eligible', draft: current.draft, identity, destination, partialAcknowledged };
  };

  return Object.freeze({ cancel, preview, runPending, acknowledgePartial, prepareSave });
}
