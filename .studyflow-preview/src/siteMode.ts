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
  storeDb=db;
  let dirty=false;
  let auto=false;
  setInterval(()=>{
    if(!dirty||!auto)return;
    dirty=false;
    void capture('Automatic').catch(()=>{dirty=true;window.dispatchEvent(new Event('studyflow-recovery-error'))});
  },15*60*1000);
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
          transaction.oncomplete = () => { dirty=true; auto=!!snapshot.preferences.localBackupAuto; resolve(); };
          transaction.onabort = () => reject(transaction.error ?? new Error('The workspace write was interrupted.'));
          transaction.objectStore(STORE).put(snapshot, KEY);
          transaction.commit?.();
        });
        return latest;
      },
    },
  };
}

let storeDb:IDBDatabase
const prefix='backup/'
export type RecoveryKind='Manual'|'Automatic'|'Before restore'
function fetchStored<T>(read:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    const request=read(storeDb.transaction(STORE).objectStore(STORE))
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}
// The safety copy, history pruning and replacement either all commit or all abort.
function capture(kind:RecoveryKind='Manual',replacement?:WorkspaceSnapshot){
  return new Promise<void>((resolve,reject)=>{
    const tx=storeDb.transaction(STORE,'readwrite')
    const store=tx.objectStore(STORE)
    tx.oncomplete=()=>{resolve();window.dispatchEvent(new Event('studyflow-recovery'))}
    tx.onabort=()=>reject(tx.error??new Error('Could not create a recovery copy. Your workspace is unchanged.'))
    const current=store.get(KEY)
    const history=store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'))
    history.onsuccess=()=>{
      if(!current.result){tx.abort();return}
      const now=Date.now()
      store.add(current.result,prefix+now+'/'+kind)
      for(const key of history.result.slice(0,-7))store.delete(key)
      if(replacement)store.put(replacement,KEY)
    }
  })
}
export const siteRecovery={
  read:async (key=KEY):Promise<WorkspaceSnapshot>=>{
    const snapshot=await fetchStored(store=>store.get(key))
    if(!snapshot)throw Error('Workspace copy is unavailable.')
    return snapshot
  },
  list:async ()=>(await fetchStored(store=>store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'))))
    .reverse().map(String).map(key=>({key,at:Number(key.split('/')[1]),kind:key.split('/')[2]})),
  remove:(key:string)=>new Promise<void>((resolve,reject)=>{
    if(!key.startsWith(prefix))throw Error('Select a backup to remove.')
    const tx=storeDb.transaction(STORE,'readwrite')
    tx.oncomplete=()=>{resolve();window.dispatchEvent(new Event('studyflow-recovery'))}
    tx.onabort=()=>reject(tx.error??Error('Could not remove the backup.'))
    tx.objectStore(STORE).delete(key)
  }),
  capture,
  replaceWithSafety:(replacement:WorkspaceSnapshot)=>capture('Before restore',replacement)
}
