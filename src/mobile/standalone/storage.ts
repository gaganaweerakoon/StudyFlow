import { initial, schema, type Data, type Note } from './model';

// Metadata and blobs share one commit. Blob bytes are referenced by IndexedDB,
// rather than base64 encoded on each edit. A stale tab must never win a race.
export async function workspace() {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('studyflow-standalone', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('phone');
    req.onsuccess = () => ok(req.result);
    req.onerror = req.onblocked = () => fail();
  });
  let revision = 0;
  function transaction(next?: Data) {
    return new Promise<Data>((ok, fail) => {
      const tx = db.transaction('phone', 'readwrite');
      const store = tx.objectStore('phone');
      let value: Data;
      const request = store.get('revision');
      request.onsuccess = () => {
        if (next && revision !== request.result) {
          tx.abort();
          return;
        }
        if (next || request.result === undefined) {
          try {
            value = next ?? initial();
            store.put(value, 'data');
            store.put(revision + 1, 'revision');
          } catch {
            tx.abort();
          }
        } else {
          revision = request.result;
          const read = store.get('data');
          read.onsuccess = () => {
            try {
              value = schema.parse(read.result);
            } catch {
              tx.abort();
            }
          };
        }
      };
      tx.oncomplete = () => {
        if (next || request.result === undefined) revision++;
        ok(value);
      };
      tx.onabort = () => fail(new Error('Storage full, unavailable or changed in another window.'));
    });
  }
  const data = await transaction();
  return { data, write: transaction };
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
    notes: await Promise.all(data.notes.map(encode)),
    draft: data.draft && (await encode(data.draft)),
  });
}
export const allowed = /^(image\/(png|jpeg|webp)|application\/pdf|text\/plain)$/;
export function restore(raw: string) {
  const json = JSON.parse(raw);
  for (const note of [...json.notes, ...(json.draft ? [json.draft] : [])]) {
    for (const asset of note.assets) {
      const match = /^data:([^;]+);base64,([a-zA-Z0-9+/=]*)$/.exec(asset.file);
      if (!match || !allowed.test(match[1])) throw Error('Unsupported file');
      asset.file = new Blob([Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0))], {
        type: match[1],
      });
    }
  }
  return schema.parse(json);
}
