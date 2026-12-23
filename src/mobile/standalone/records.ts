import { categories } from '../../companion/reconciliation';
import { schema, type Data, type Note } from './model';

const collections = [...categories, 'chats'] as const;
const key = (...path: (string | number)[]) => 'part:' + JSON.stringify(path);

// A name or an attachment ID alone is not unique across notes, drafts or
// restored backups. Keep each file next to its owning record, by slot.
function parts(data: Data, draftOnly: boolean) {
  const result = new Map<string, unknown>();
  function separate(note: Note, owner: string) {
    return { ...note, assets: note.assets.map((asset, i) => {
      result.set(key(owner, note.id, i), asset.file);
      const { file, ...meta } = asset;
      return meta;
    }) };
  }
  result.set('draft', data.draft && separate(data.draft, 'draft'));
  if (draftOnly) return result;
  const meta: Partial<Data> = { ...data };
  delete meta.draft;
  const counts: Record<string, number> = {};
  for (const name of collections) {
    delete meta[name];
    counts[name] = data[name].length;
    result.set(key(name), data[name].map(row => row.id));
    for (const row of data[name]) {
      result.set(key(name, row.id), 'assets' in row ? separate(row, name) : row);
    }
  }
  result.set('data', { ...meta, counts, format: 2 });
  return result;
}

// Schema parsing creates fresh objects but preserves Blob references. Never
// infer file equality from size, MIME type, filename or JSON serialization.
function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.getPrototypeOf(b) ||
      (prototype !== Object.prototype && prototype !== Array.prototype)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k =>
    Object.hasOwn(b, k) && equal(Reflect.get(a, k), Reflect.get(b, k)));
}

export function persist(store: IDBObjectStore, before: Data | undefined, after: Data, draftOnly = false) {
  const previous = before && parts(before, draftOnly);
  for (const [id, value] of parts(after, draftOnly)) {
    if (!previous?.has(id) || !equal(previous.get(id), value)) store.put(value, id);
    previous?.delete(id);
  }
  previous?.forEach((_, id) => store.delete(id));
}

// Run entirely inside the caller's transaction. A failed migration, corrupt
// row or missing attachment must abort before a new revision is published.
export function load(store: IDBObjectStore, done: (data: Data, legacy: boolean) => void,
                     fail: (error: unknown) => void) {
  const meta = store.get('data');
  const draft = store.get('draft');
  const range = IDBKeyRange.bound('part:', 'part;', false, true);
  const keys = store.getAllKeys(range);
  const values = store.getAll(range);
  values.onsuccess = () => {
    try {
      const data = meta.result;
      if (data?.format !== 2) {
        if (data?.draft === 'separate') data.draft = draft.result;
        done(schema.parse(data), true);
        return;
      }
      const rows = new Map(keys.result.map((id, i) => [id, values.result[i]]));
      function attach(note: Note, owner: string) {
        note.assets.forEach((asset, i) => { asset.file = rows.get(key(owner, note.id, i)); });
      }
      for (const name of collections) {
        const ids = rows.get(key(name));
        if (!Array.isArray(ids) || ids.length !== data.counts[name]) throw Error('Missing record index');
        data[name] = ids.map(id => {
          const row = rows.get(key(name, id));
          if (!row || row.id !== id) throw Error('Missing record');
          if (name === 'notes') attach(row, name);
          return row;
        });
      }
      data.draft = draft.result;
      if (data.draft) attach(data.draft, 'draft');
      done(schema.parse(data), false);
    } catch (error) {
      fail(error);
    }
  };
}
