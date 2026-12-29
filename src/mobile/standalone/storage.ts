import { decodeBytes } from '../../companion/base64';
import {collection} from './medals';
import { load, persist } from './records';
import {freshJournal,recordChanges,type Journal} from './journal';
import { initial, schema, type Data, type Note } from './model';

export class PhoneWorkspaceChangedError extends Error {
  constructor() {
    super('Phone data changed during sync. Reopen to continue.');
    this.name = 'PhoneWorkspaceChangedError';
  }
}

function openPhone() {
  return new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('studyflow-standalone', 1);
    let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('phone');
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else {
        req.result.onversionchange = () => req.result.close();
        ok(req.result);
      }
    };
    req.onerror = () => fail(req.error);
    req.onblocked = () => {
      blocked = true;
      fail(new Error('Phone storage is open in another window.'));
    };
  });
}

// Metadata and blobs share one commit. A stale handle must never win a race,
// and a bad snapshot must not make the next app launch unreadable.
export async function workspace() {
  const db = await openPhone();

  let revision = 0;
  let journal:Journal;
  let committed:Data;
  let onboarded = false;
  let remoteGeneration = 0;
  let applying:IDBTransaction|undefined;
  function transaction({
    next, nextJournal, remote = false, draftOnly = false, finishSetup = false,
  }: {
    next?: Data;
    nextJournal?: Journal;
    remote?: boolean;
    draftOnly?: boolean;
    finishSetup?: boolean;
  } = {}) {
    return new Promise<Data>((ok, fail) => {
      // Android/WebView can kill the renderer shortly after backgrounding.
      // Prefer disk-durable completion over relaxed write acknowledgements.
      const tx = db.transaction('phone', 'readwrite', { durability: 'strict' });
      if(remote)applying=tx;
      const store = tx.objectStore('phone');
      let value: Data;
      let state:Journal;
      let newRevision: number;
      let newOnboarded = onboarded;
      let conflict = false;
      let invalid: unknown;
      tx.oncomplete = () => {
        if (remote) {
          applying = undefined;
          remoteGeneration++;
        }
        journal=state;
        committed=value;
        revision = newRevision;
        onboarded = newOnboarded;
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
      function abort(error: unknown) {
        invalid = error;
        tx.abort();
      }
      const request = store.get('revision');
      request.onsuccess = () => {
        const saved = request.result;
        if (next && revision !== saved) {
          conflict = true;
          tx.abort();
          return;
        }
        if (saved === undefined) {
          // Only initialize an empty store. Never overwrite a damaged profile.
          const count = store.count();
          count.onsuccess = () => {
            if (count.result) {
              abort(Error('Phone storage is missing its revision.'));
            } else proceed();
          };
          return;
        }
        if (!Number.isSafeInteger(saved) || saved < 0 || saved === Number.MAX_SAFE_INTEGER) {
          abort(Error('Invalid phone storage revision.'));
          return;
        }
        proceed(saved);
      };
      function proceed(saved?: number) {
        try {
          if (!next) {
            const setup = store.get('onboarded');
            setup.onsuccess = () => { newOnboarded = setup.result === true; };
          }
          if (draftOnly) {
            state = journal;
          } else if (nextJournal) {
            state = nextJournal;
            store.put(state, 'sync-v2');
          } else {
            const readState = store.get('sync-v2');
            readState.onsuccess = () => {
              try {
                state = readState.result ?? freshJournal();
                if (!readState.result) store.put(state, 'sync-v2');
              } catch (error) {
                abort(error);
              }
            };
          }
          if (next || saved === undefined) {
            value = next ?? initial();
            newRevision = revision + 1;
            // Keep newly earned phone medals across offline edits and restarts
            // before a PC has acknowledged them.
            if (!draftOnly && value !== committed && value.lan) {
              const earnedMedals=collection({...value,earnedMedals:committed?.earnedMedals??value.earnedMedals}).earned.map(b=>b.title);
              if(earnedMedals.length)value={...value,earnedMedals};
            }
            if (value !== committed) persist(store, committed, value, draftOnly);
            if (finishSetup) {
              store.put(true, 'onboarded');
              newOnboarded = true;
            }
            store.put(newRevision, 'revision');
          } else {
            newRevision = saved;
            load(store, (snapshot, legacy) => {
              value = snapshot;
              if (legacy) {
                persist(store, undefined, snapshot);
                store.put(++newRevision, 'revision');
              }
            }, abort);
          }
        } catch (error) {
          abort(error);
        }
      }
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
  function enqueueLocal(run: () => Promise<Data>) {
    const expected = remoteGeneration;
    // An in-flight apply may already be committed when abort is requested.
    // Recheck after it settles, including when it was queued ahead of this edit.
    try {
      applying?.abort();
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error;
    }
    return enqueue(() => {
      if (expected !== remoteGeneration) throw new PhoneWorkspaceChangedError();
      return run();
    });
  }
  async function save(next: Data, restore: boolean, finishSetup: boolean) {
    const snapshot = schema.parse(next);
    return enqueueLocal(async()=>{
      // Claims are device-owned, even when restoring a pre-handoff backup.
      if(committed.lanClaims?.length)
        snapshot.lanClaims=[...new Set([...committed.lanClaims,...(snapshot.lanClaims??[])])];
      const nextJournal = await recordChanges(journal, committed, snapshot, restore);
      return transaction({ next: snapshot, nextJournal, finishSetup });
    });
  }
  function write(next: Data, restore = false) {
    return save(next, restore, false);
  }
  function completeSetup(next: Data) {
    return save(next, false, true);
  }
  // Drafts are local and never generate sync operations. Validate before
  // queuing, then apply to the latest successful commit in queue order.
  async function writeDraft(draft: Data['draft']) {
    const snapshot = schema.shape.draft.parse(draft);
    return enqueueLocal(() => transaction({ next: { ...committed, draft: snapshot }, draftOnly: true }));
  }
  // A protocol transition is serialized with ordinary saves. Recheck the
  // durable revision inside the queue, including after an earlier failed write.
  function transition(expected:number,change:(state:Journal,current:Data)=>Data|void){
    return enqueue(async()=>{
      if(journal.rev!==expected)throw Error('Phone changed. Refresh the review.');
      const state=structuredClone(journal);
      const next=change(state,committed);
      return transaction({ next: next ? schema.parse(next) : committed, nextJournal: state, remote: !!next });
    });
  }
  return {data, get onboarded() { return onboarded; }, completeSetup, write, writeDraft, transition,
    journal:()=>structuredClone(journal)};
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
    const ids = new Set<string>();
    for (const asset of note.assets) {
      if (ids.has(asset.id)) throw Error('Duplicate attachment identity.');
      ids.add(asset.id);
      const match = /^data:([^;]+);base64,([a-zA-Z0-9+/=]*)$/.exec(asset.file);
      if (!match || !allowed.test(match[1])) throw Error('Unsupported file');
      const encoded = match[2];
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      if (Math.floor(encoded.length * 3 / 4) - padding > MAX_ATTACHMENT_BYTES)
        throw Error('Attachment exceeds the 20 MiB limit');
      asset.file = new Blob([decodeBytes(encoded)], {
        type: match[1],
      });
    }
  }
  delete json.lan;
  delete json.lanClaims;
  return schema.parse(json);
}

type OnSuccess = <Value>(request: IDBRequest<Value>, receive: (value: Value) => void) => void;

// Recovery copies use separate keys in the existing store.
async function recovery<T>(
  mode: 'readonly' | 'readwrite',
  run: (store: IDBObjectStore, onSuccess: OnSuccess, done: (value: T) => void) => void,
): Promise<T> {
  const db = await openPhone();
  try {
    return await new Promise<T>((ok, fail) => {
      const tx = mode === 'readonly'
        ? db.transaction('phone')
        : db.transaction('phone', mode, { durability: 'strict' });
      let result: T;
      let error: unknown;
      tx.oncomplete = () => ok(result);
      tx.onabort = () => fail(error ?? tx.error ?? Error('Phone recovery storage is unavailable.'));
      function attempt(operation: () => void) {
        try {
          operation();
        } catch (cause) {
          error = cause;
          tx.abort();
        }
      }
      const onSuccess: OnSuccess = (request, receive) => {
        request.onsuccess = () => attempt(() => receive(request.result));
      };
      attempt(() => run(tx.objectStore('phone'), onSuccess, value => { result = value; }));
    });
  } finally {
    db.close();
  }
}
const copyRange = () => IDBKeyRange.bound('copy:', 'copy;', true, true);
function copyTimes(keys: IDBValidKey[]) {
  const times: number[] = [];
  for (const key of keys) {
    const time = Number(String(key).slice(5));
    if (Number.isSafeInteger(time) && time >= 0 && key === 'copy:' + time) times.push(time);
  }
  return times.sort((a, b) => b - a);
}
export const copies = {
  list: () => recovery<number[]>('readonly', (store, onSuccess, done) => {
    onSuccess(store.getAllKeys(copyRange()), keys => done(copyTimes(keys)));
  }),
  read: async (time: number) => schema.parse(await recovery<unknown>('readonly', (store, onSuccess, done) => {
    onSuccess(store.get('copy:' + time), done);
  })),
  add: (data: Data, automatic = false) => recovery<number>('readwrite', (store, onSuccess, done) => {
    onSuccess(store.get('revision'), revision => {
      if (revision === undefined) throw Error('Open phone storage before saving a recovery copy.');
      onSuccess(store.getAllKeys(copyRange()), keys => {
        const times = copyTimes(keys);
        const last = times[0];
        const time = Math.max(Date.now(), (last ?? 0) + 1);
        if (automatic && last !== undefined && time - last < 15 * 60 * 1000) {
          done(last);
          return;
        }
        for (const old of times.slice(7)) store.delete('copy:' + old);
        store.put(data, 'copy:' + time);
        done(time);
      });
    });
  }),
};
