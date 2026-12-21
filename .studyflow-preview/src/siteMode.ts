import type { WorkspacePersistence } from './domain/persistenceTypes';
import type { WorkspaceSnapshot } from './domain/workspaceTypes';

export const isSitesBuild = import.meta.env?.MODE === 'sites';

const DB_NAME = 'studyflow-sites-workspace';
const STORE = 'snapshots';
const KEY = 'workspace';

export async function openSiteWorkspace(): Promise<WorkspacePersistence> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const initial = await new Promise<WorkspaceSnapshot | undefined>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  let latest = Promise.resolve();
  return {
    initial,
    writer: {
      flush: () => latest,
      save(snapshot) {
        // IndexedDB serializes overlapping writes to this store. Queue each
        // transaction immediately so a reload cannot strand the newest save
        // in a callback waiting for the previous transaction to complete.
        latest = new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(STORE, 'readwrite');
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error ?? new Error('The workspace write was interrupted.'));
          transaction.objectStore(STORE).put(snapshot, KEY);
          transaction.commit?.();
        });
        return latest;
      },
    },
  };
}
