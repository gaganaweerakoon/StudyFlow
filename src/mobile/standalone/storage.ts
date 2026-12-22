import {freshJournal,recordChanges,type Journal} from './journal';
import { initial, schema, type Data, type Note } from './model';

// Metadata and blobs share one commit. A stale handle must never win a race,
// and a bad snapshot must not make the next app launch unreadable.
export async function workspace() {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('studyflow-standalone', 1);
    let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('phone');
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else ok(req.result);
    };
    req.onerror = () => fail(req.error);
    req.onblocked = () => {
      blocked = true;
      fail(new Error('Phone storage is open in another window.'));
    };
  });
  db.onversionchange = () => db.close();

  let revision = 0;
  let journal:Journal;
  let committed:Data;
  let applying:IDBTransaction|undefined;
  function transaction(next?: Data, nextJournal?:Journal, remote=false, draftOnly=false) {
    return new Promise<Data>((ok, fail) => {
      // Android/WebView can kill the renderer shortly after backgrounding.
      // Prefer disk-durable completion over relaxed write acknowledgements.
      const tx = db.transaction('phone', 'readwrite', { durability: 'strict' });
      if(remote)applying=tx;
      const store = tx.objectStore('phone');
      let value: Data;
      let state:Journal;
      let newRevision: number;
      let conflict = false;
      let invalid: unknown;
      tx.oncomplete = () => {
        if(remote)applying=undefined;
        journal=state;
        committed=value;
        revision = newRevision;
        ok(value);
      };
      tx.onabort = () => {
        if(remote)applying=undefined;
        fail(
        invalid ?? new Error(conflict
          ? 'Phone data changed in another window. Reopen to continue.'
          : 'Phone storage is full or unavailable.'),
      );
      };
      const request = store.get('revision');
      request.onsuccess = () => {
        const saved = request.result;
        if (next && revision !== saved) {
          conflict = true;
          tx.abort();
          return;
        }
        if(draftOnly){
          state=journal;
        }else if(nextJournal){
          state=nextJournal;
          store.put(state,'sync-v2');
        }else{
          const readState=store.get('sync-v2');
          readState.onsuccess=()=>{
            state=readState.result??freshJournal();
            if(!readState.result)store.put(state,'sync-v2');
          };
        }
        if (next || saved === undefined) {
          try {
            value = next ?? initial();
            newRevision = revision + 1;
            if (!draftOnly) store.put({ ...value, draft: 'separate' }, 'data');
            store.put(value.draft, 'draft');
            store.put(newRevision, 'revision');
          } catch (error) {
            invalid = error;
            tx.abort();
          }
        } else {
          newRevision = saved;
          const read = store.get('data');
          read.onsuccess = () => {
            try {
              if (read.result?.draft !== 'separate') {
                value = schema.parse(read.result);
                // Split existing drafts atomically. Invalidate older handles so
                // they cannot overwrite a new draft with their inline copy.
                store.put({ ...value, draft: 'separate' }, 'data');
                store.put(value.draft, 'draft');
                store.put(++newRevision, 'revision');
                return;
              }
              const draft = store.get('draft');
              draft.onsuccess = () => {
                try {
                  value = schema.parse({ ...read.result, draft: draft.result });
                } catch (error) {
                  invalid = error;
                  tx.abort();
                }
              };
            } catch (error) {
              invalid = error;
              tx.abort();
            }
          };
        }
      };
    });
  }
  let data: Data;
  try {
    data = await transaction();
  } catch (error) {
    db.close();
    throw error;
  }
  // Queue writes from the same UI so each uses the last committed revision.
  // Other windows retain their original revision until they explicitly reload.
  let pending: Promise<unknown> = Promise.resolve();
  function enqueue(run:()=>Promise<Data>){
    const request=pending.then(run);
    pending=request.catch(()=>{});
    return request;
  }
  async function write(next: Data, restore=false) {
    const snapshot = schema.parse(next);
    // Abort an in-flight remote replacement if the editor changes its source.
    // An already committed transaction cannot be aborted, so reject the stale
    // snapshot instead of overwriting the newer committed records.
    if(applying)applying.abort();
    return enqueue(async()=>{
      // Claims are device-owned, even when restoring a pre-handoff backup.
      if(committed.lanClaims?.length)
        snapshot.lanClaims=[...new Set([...committed.lanClaims,...(snapshot.lanClaims??[])])];
      return transaction(snapshot,await recordChanges(journal,committed,snapshot,restore));
    });
  }
  // Drafts are local and never generate sync operations. Validate before
  // queuing, then apply to the latest successful commit in queue order.
  async function writeDraft(draft: Data['draft']) {
    const snapshot = schema.shape.draft.parse(draft);
    if (applying) applying.abort();
    return enqueue(() => transaction({ ...committed, draft: snapshot }, undefined, false, true));
  }
  // A protocol transition is serialized with ordinary saves. Recheck the
  // durable revision inside the queue, including after an earlier failed write.
  function transition(expected:number,change:(state:Journal,current:Data)=>Data|void){
    return enqueue(async()=>{
      if(journal.rev!==expected)throw Error('Phone changed. Refresh the review.');
      const state=structuredClone(journal);
      const next=change(state,committed);
      return transaction(next?schema.parse(next):committed,state,!!next);
    });
  }
  return {data,write,writeDraft,transition,journal:()=>structuredClone(journal)};
}
export function dataUrl(file: Blob) {
  return new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result));
    reader.onerror = () => fail();
    reader.readAsDataURL(file);
  });
}
export async function backup(data: Data) {
  const encode = async (n: Note) => ({
    ...n,
    assets: await Promise.all(n.assets.map(async (a) => ({ ...a, file: await dataUrl(a.file) }))),
  });
  return JSON.stringify({
    ...data,
    notifications: false,
    lan:undefined,
    lanClaims:undefined,
    notes: await Promise.all(data.notes.map(encode)),
    draft: data.draft && (await encode(data.draft)),
  });
}
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const allowed = /^(image\/(png|jpeg|webp)|application\/pdf|text\/plain)$/;
export function restore(raw: string) {
  const json = JSON.parse(raw);
  for (const note of [...json.notes, ...(json.draft ? [json.draft] : [])]) {
    for (const asset of note.assets) {
      const match = /^data:([^;]+);base64,([a-zA-Z0-9+/=]*)$/.exec(asset.file);
      if (!match || !allowed.test(match[1])) throw Error('Unsupported file');
      const encoded = match[2];
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      if (Math.floor(encoded.length * 3 / 4) - padding > MAX_ATTACHMENT_BYTES)
        throw Error('Attachment exceeds the 20 MiB limit');
      asset.file = new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], {
        type: match[1],
      });
    }
  }
  delete json.lan;
  delete json.lanClaims;
  return schema.parse(json);
}

// Separate keys in the existing store keep old workspaces readable without a version upgrade.
async function recovery<T>(run:(store:IDBObjectStore,done:(v:T)=>void)=>void):Promise<T>{
  const db=await new Promise<IDBDatabase>((ok,fail)=>{
    const req=indexedDB.open('studyflow-standalone',1);
    req.onsuccess=()=>ok(req.result);
    req.onerror=()=>fail(req.error);
  });
  try{
    return await new Promise<T>((ok,fail)=>{
      const tx=db.transaction('phone','readwrite',{durability:'strict'});
      let result:T;
      tx.oncomplete=()=>ok(result);
      tx.onabort=()=>fail(tx.error);
      run(tx.objectStore('phone'),v=>{result=v});
    });
  }finally{db.close()}
}
const range=()=>IDBKeyRange.bound('copy:','copy;');
export const copies={
  list:()=>recovery<number[]>((store,done)=>{
    const keys=store.getAllKeys(range());
    keys.onsuccess=()=>done(keys.result.map(k=>Number(String(k).slice(5))).reverse());
  }),
  read:async(time:number)=>schema.parse(await recovery<unknown>((store,done)=>{
    const row=store.get('copy:'+time);
    row.onsuccess=()=>done(row.result);
  })),
  add:(data:Data,automatic=false)=>recovery<number>((store,done)=>{
    const keys=store.getAllKeys(range());
    keys.onsuccess=()=>{
      const last=Number(String(keys.result.at(-1)??'copy:0').slice(5));
      const time=Math.max(Date.now(),last+1);
      if(!automatic||time-last>=900000){
        store.put(data,'copy:'+time);
        for(const key of keys.result.slice(0,-7))store.delete(key);
      }
      done(time);
    };
  }),
};
