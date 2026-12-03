import type { WorkspacePersistence, WorkspaceSnapshot } from './context/AppContext';
import type { StoredSnapshot } from './desktop/storage';

const DATABASE = 'studyflow-browser-workspaces';
const STORE = 'account-workspaces';

export async function openBrowserWorkspace(uid: string): Promise<WorkspacePersistence & { close: () => void }> {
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
  let tail = Promise.resolve();

  function write(build: () => WorkspaceSnapshot, verify?: () => void): Promise<void> {
    const completion = tail.catch(() => {}).then(() => new Promise<void>((resolve, reject) => {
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
    }));
    tail = completion;
    return completion;
  }

  return {
    initial: saved?.data,
    writer: {
      flush: () => tail,
      save: data => write(() => data),
      restoreBrowserWorkspace: (build, verify) => write(build, verify),
    },
    close: () => db.close(),
  };
}
