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
  function transaction(next?: Data) {
    return new Promise<Data>((ok, fail) => {
      // Android/WebView can kill the renderer shortly after backgrounding.
      // Prefer disk-durable completion over relaxed write acknowledgements.
      const tx = db.transaction('phone', 'readwrite', { durability: 'strict' });
      const store = tx.objectStore('phone');
      let value: Data;
      let newRevision: number;
      let conflict = false;
      let invalid: unknown;
      tx.oncomplete = () => {
        revision = newRevision;
        ok(value);
      };
      tx.onabort = () => fail(
        invalid ?? new Error(conflict
          ? 'Phone data changed in another window. Reopen to continue.'
          : 'Phone storage is full or unavailable.'),
      );
      const request = store.get('revision');
      request.onsuccess = () => {
        const saved = request.result;
        if (next && revision !== saved) {
          conflict = true;
          tx.abort();
          return;
        }
        if (next || saved === undefined) {
          try {
            value = next ?? initial();
            newRevision = revision + 1;
            store.put(value, 'data');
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
              value = schema.parse(read.result);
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
  async function write(next: Data) {
    const snapshot = schema.parse(next);
    const request = pending.then(() => transaction(snapshot));
    pending = request.catch(() => {});
    return request;
  }
  return { data, write };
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
  return schema.parse(json);
}
