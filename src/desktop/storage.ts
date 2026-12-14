import { invoke, isTauri } from '@tauri-apps/api/core';

export type SnapshotDocument = 'workspace' | 'assistant_usage' | 'assistant_history';
export { isTauri };

export interface StoredSnapshot<T> {
  revision: number;
  data: T;
}

export class ExactWriteBlockedError extends Error {
  readonly code = 'EXACT_WRITE_BLOCKED_BY_ORDINARY_PENDING';
  constructor(message = 'Ordinary workspace changes are pending and must flush before an exact write.') {
    super(message);
    this.name = 'ExactWriteBlockedError';
  }
}

export interface SnapshotStorageOps<T> {
  load: (document: SnapshotDocument) => Promise<StoredSnapshot<T> | null>;
  save: (document: SnapshotDocument, revision: number, data: T) => Promise<number>;
}

export function loadSnapshot<T>(document: SnapshotDocument) {
  return invoke<StoredSnapshot<T> | null>('load_snapshot', { document });
}

export function snapshotWriter<T>(
  document: SnapshotDocument,
  revision: number,
  ops?: SnapshotStorageOps<T>,
  admit: () => void = () => {},
) {
  const loadImpl = ops?.load ?? ((doc: SnapshotDocument) => loadSnapshot<T>(doc));
  const saveImpl = ops?.save ?? ((doc: SnapshotDocument, rev: number, data: T) =>
    invoke<number>('save_snapshot', { document: doc, revision: rev, data }));

  // Strictly exclusive to ordinary save(data) / flush(). saveExact never reads, writes, clears, or replaces this slot.
  let pending: { data: T } | undefined;
  let running: Promise<void> | undefined;
  let failedDuringLeave = false;
  let exactRunning: Promise<void> | undefined;
  let deferredWrites: Promise<void> | undefined;

  function flush(): Promise<void> {
    if (running) return running;
    running = (async () => {
      while (exactRunning || pending) {
        if (exactRunning) {
          await exactRunning.catch(() => {});
        }
        if (!pending) break;
        const snapshot = pending;
        revision = await saveImpl(document, revision, snapshot.data);
        if (pending === snapshot) pending = undefined;
      }
    })().finally(() => { running = undefined; });
    return running;
  }

  function saveExact(data: T, onCommitted?: () => void): Promise<number> {
    try { admit(); } catch (error) { return Promise.reject(error); }
    if (pending !== undefined || running !== undefined || exactRunning !== undefined) {
      return Promise.reject(new ExactWriteBlockedError());
    }
    let committedRevision = revision;
    const run = (async () => {
      let nextRevision: number;
      try { nextRevision = await saveImpl(document, revision, data); }
      catch (error) {
        try { admit(); } catch { failedDuringLeave = true; }
        throw error;
      }
      revision = nextRevision;
      committedRevision = nextRevision;
      // Runs inside exactRunning so any waiting ordinary flush() / onCloseRequested sees post-commit state.
      admit();
      onCommitted?.();
    })();
    let wrapped: Promise<void> | undefined;
    wrapped = run
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        if (exactRunning === wrapped) exactRunning = undefined;
      });
    exactRunning = wrapped;
    return run.then(() => committedRevision);
  }

  // Expose the separate exact lane to existing history bridge callers without changing its
  // ordinary save callback or the architecture of its owning desktop window.
  const save = Object.assign(
    (data: T) => {
      try { admit(); } catch (error) { return Promise.reject(error); }
      pending = { data };
      return flush().then(admit);
    },
    {
      saveExact,
      // A tracked transaction may drain earlier ordinary writes without
      // accidentally awaiting its own close-barrier promise.
      flushOrdinary: flush,
      trackDeferredWrites(completion: Promise<void>) { deferredWrites = completion; },
    },
  );

  return {
    exactDurableCas: true as const,
    async flush() {
      // Bridge writes waiting to enter this writer must also complete before desktop close.
      let observed: Promise<void> | undefined;
      do {
        observed = deferredWrites;
        await observed;
        await flush();
        if (failedDuringLeave) throw new Error("Exact save failed during sign-out");
        // A deferred transaction may be admitted while an older save drains.
      } while (observed !== deferredWrites);
    },
    save,
    hasPending() {
      return pending !== undefined;
    },
    isBusy() {
      return Boolean(running || exactRunning);
    },
    getRevision() {
      return revision;
    },
    async inspect() {
      admit();
      const saved = await loadImpl(document);
      admit();
      return saved;
    },
    saveExact,
    adoptCommittedRevision(expectedCurrentRevision: number, nextRevision: number): boolean {
      admit();
      if (
        revision !== expectedCurrentRevision ||
        nextRevision !== expectedCurrentRevision + 1 ||
        pending !== undefined ||
        running !== undefined ||
        exactRunning !== undefined
      ) {
        return false;
      }
      revision = nextRevision;
      return true;
    },
  };
}
