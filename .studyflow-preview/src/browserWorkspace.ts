import type { WorkspacePersistence, WorkspaceSnapshot } from './context/AppContext';
import type { StoredSnapshot } from './desktop/storage';
import { applyPortableStudyBackup, isPortableUndoCheckpoint, makePortableUndoId, undoPortableStudyBackup } from './portableStudyBackup';
import {
  applyLocalRecoverySlot, localRecoveryHasEngagedFocus, localRecoveryRecurringSeries, localRecoverySummary, makeLocalRecoverySlot,
  readLocalRecoverySlot, LOCAL_RECOVERY_FOCUS, LOCAL_RECOVERY_STALE,
  LOCAL_RECOVERY_STALE_TAB, type BrowserLocalRecovery, type LocalRecoveryView,
} from './localRecovery';

const DATABASE = 'studyflow-browser-workspaces';
const STORE = 'account-workspaces';

export async function openBrowserWorkspace(uid: string): Promise<WorkspacePersistence & { close: () => void }> {
  if (!uid?.trim()) throw new Error('Sign in to open a workspace.');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  let saved: StoredSnapshot<WorkspaceSnapshot> | undefined;
  try {
    saved = await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(uid);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (saved !== undefined && (!Number.isSafeInteger(saved.revision) ||
        saved.revision < 1 || !Array.isArray(saved.data?.notes))) {
      throw new Error('The browser workspace could not be read.');
    }
  } catch (error) {
    db.close();
    throw error;
  }

  let revision = saved?.revision ?? 0;
  // Array keys cannot collide with the existing string UID rows.
  const recoveryKey = ['local-recovery', uid];
  let tail = Promise.resolve();

  function readRevision(): Promise<number> {
    return new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(uid);
      request.onsuccess = () => resolve(request.result?.revision ?? 0);
      request.onerror = () => reject(request.error);
    });
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const completion = tail.catch(() => {}).then(work);
    tail = completion.then(() => {});
    tail.catch(() => {});
    return completion;
  }

  // A recurring-series receipt requires a read of the committed account row,
  // not only the promise returned by an ordinary write.
  const inspectSavedRecurringWorkspace = () => enqueue(() => new Promise<WorkspaceSnapshot | undefined>((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).get(uid);
    transaction.onabort = () => reject(transaction.error ?? new Error('Could not read the saved series.'));
    transaction.oncomplete = () => {
      const row = request.result as StoredSnapshot<WorkspaceSnapshot> | undefined;
      if ((row?.revision ?? 0) !== revision) reject(new Error(LOCAL_RECOVERY_STALE_TAB));
      else resolve(row?.data);
    };
  }));

  function withAccountLock<T>(work: () => Promise<T>): Promise<T> {
    return navigator.locks ? navigator.locks.request(DATABASE + ':' + uid, work) : work();
  }

  function write(build: () => WorkspaceSnapshot, verify?: () => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite', { durability: 'strict' });
      const store = transaction.objectStore(STORE);
      let failure: unknown;
      const nextRevision = revision + 1;
      transaction.oncomplete = () => {
        revision = nextRevision;
        resolve();
      };
      transaction.onabort = () => reject(failure ?? transaction.error ??
        new Error('The browser workspace write was interrupted.'));

      function attempt(work: () => void) {
        try { work(); } catch (error) {
          failure = error;
          transaction.abort();
        }
      }

      const current = store.get(uid);
      current.onsuccess = () => attempt(() => {
        if ((current.result?.revision ?? 0) !== revision) {
          throw new Error('This workspace changed in another tab. Export unsaved changes before reloading.');
        }
        const data = build();
        // A cleared/deleted account row starts a new workspace. Never inherit an
        // orphaned rollback slot when making its first ordinary durable save.
        if (current.result === undefined) store.delete(recoveryKey);
        store.put({ data, revision: nextRevision }, uid);
        if (verify) {
          const readback = store.get(uid);
          readback.onsuccess = () => attempt(() => {
            verify();
            if (readback.result?.revision !== nextRevision ||
                JSON.stringify(readback.result.data) !== JSON.stringify(data)) {
              throw new Error('The restored workspace did not match the saved copy.');
            }
          });
        }
      });
    });
  }

  const localRecovery: BrowserLocalRecovery = {
    inspect: () => enqueue(() => new Promise<LocalRecoveryView>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readonly');
      const store = transaction.objectStore(STORE);
      const active = store.get(uid);
      const slot = store.get(recoveryKey);
      transaction.onabort = () => reject(transaction.error ?? new Error('Could not read the local checkpoint.'));
      transaction.oncomplete = () => {
        try {
          const row = active.result as StoredSnapshot<WorkspaceSnapshot> | undefined;
          if ((row?.revision ?? 0) !== revision) throw new Error(LOCAL_RECOVERY_STALE_TAB);
          const currentRecurringSeries = row ? localRecoveryRecurringSeries(row.data) : 0;
          const checkpoint = row && readLocalRecoverySlot(slot.result);
          resolve({ revision, currentRecurringSeries, checkpoint: checkpoint ? localRecoverySummary(checkpoint) : null });
        } catch (error) { reject(error); }
      };
    })),
    write: request => enqueue(() => withAccountLock(() =>
      new Promise<Awaited<ReturnType<BrowserLocalRecovery['write']>>>((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite', { durability: 'strict' });
        const store = transaction.objectStore(STORE);
        const active = store.get(uid);
        const savedSlot = store.get(recoveryKey);
        const nextRevision = revision + 1;
        let failure: unknown;
        let committed: Awaited<ReturnType<BrowserLocalRecovery['write']>> | undefined;
        transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('The local recovery write was interrupted.'));
        transaction.oncomplete = () => {
          // Do not show a recovery receipt until exact readback and transaction completion.
          if (!committed) {
            reject(new Error('Could not verify the local recovery write.'));
            return;
          }
          revision = nextRevision;
          resolve(committed);
        };
        const attempt = (work: () => void) => {
          try { work(); } catch (error) { failure = error; transaction.abort(); }
        };

        savedSlot.onsuccess = () => attempt(() => {
          request.verify();
          const row = active.result as StoredSnapshot<WorkspaceSnapshot> | undefined;
          if ((row?.revision ?? 0) !== revision) throw new Error(LOCAL_RECOVERY_STALE_TAB);
          if (!Number.isSafeInteger(nextRevision)) throw new Error('The local workspace revision cannot be advanced.');
          if ((request.kind !== 'capture' && request.expectedRevision !== revision) || (request.kind === 'swap' && !row)) {
            throw new Error(LOCAL_RECOVERY_STALE);
          }
          const current = row?.data ?? (request.kind !== 'swap' ? request.snapshot : undefined);
          if (request.kind === 'restore-file' && row === undefined && revision !== 0) throw new Error(LOCAL_RECOVERY_STALE);
          if (!current) throw new Error(LOCAL_RECOVERY_STALE);
          if (localRecoveryHasEngagedFocus(current)) throw new Error(LOCAL_RECOVERY_FOCUS);
          const original = request.kind === 'swap' ? readLocalRecoverySlot(savedSlot.result) : null;
          if (request.kind === 'swap' && (!original || original.id !== request.checkpointId)) throw new Error(LOCAL_RECOVERY_STALE);
          const portableUndo = Boolean(original && isPortableUndoCheckpoint(original.id));
          let replacement: WorkspaceSnapshot | undefined;
          if (original) {
            const fromCheckpoint = applyLocalRecoverySlot(original, current);
            replacement = portableUndo ? undoPortableStudyBackup(fromCheckpoint, current) : fromCheckpoint;
          } else if (request.kind === 'restore-file') {
            // Revalidate the exact preview bytes against the durable current row
            // inside the same transaction as both replacement and rollback.
            replacement = applyPortableStudyBackup(request.json, current);
          }
          const slot = makeLocalRecoverySlot(
            current, request.kind === 'restore-file' || portableUndo ? makePortableUndoId() : crypto.randomUUID(),
            Date.now(), request.kind === 'capture' ? 'checkpoint' : 'before-restore',
          );
          const next = { data: replacement ?? current, revision: nextRevision };
          store.put(next, uid);
          store.put(slot, recoveryKey);
          const activeProof = store.get(uid);
          const slotProof = store.get(recoveryKey);
          slotProof.onsuccess = () => attempt(() => {
            request.verify();
            if (JSON.stringify(activeProof.result) !== JSON.stringify(next) ||
                JSON.stringify(slotProof.result) !== JSON.stringify(slot)) {
              throw new Error('The browser did not verify both the workspace and checkpoint.');
            }
            committed = { view: { revision: nextRevision, currentRecurringSeries: localRecoveryRecurringSeries(next.data), checkpoint: localRecoverySummary(slot) }, replacement };
          });
        });
      }),
    )),
  };

  return {
    initial: saved?.data,
    writer: {
      inspectSavedRecurringWorkspace,
      // This capability never acknowledges a queued/deferred write as success:
      // the strict account transaction has verified the exact row and committed.
      commitPipMemoryWorkspace: (build, verify) => enqueue(() => withAccountLock(async () => {
        let written: WorkspaceSnapshot | undefined;
        await write(() => (written = build()), verify);
        if (!written) throw new Error('The memory write did not finish.');
        return written;
      })),
      localRecovery,
      flush: () => tail,
      save: data => enqueue(() => withAccountLock(() => write(() => data))),
      restoreBrowserWorkspace: (build, verify, verifyConnection) => enqueue(() => withAccountLock(async () => {
        await verifyConnection();
        return write(build, verify);
      })),
      withCurrentBrowserWorkspace: work => {
        if (!navigator.locks) {
          return Promise.reject(new Error('Google writes require browser support for workspace locking.'));
        }
        return enqueue(() => withAccountLock(async () => {
          if (await readRevision() !== revision) {
            throw new Error('This workspace changed in another tab. Export unsaved changes before reloading.');
          }
          return work(data => write(() => data));
        }));
      },
    },
    close: () => db.close(),
  };
}
