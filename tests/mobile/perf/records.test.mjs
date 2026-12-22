import test from 'node:test';
import assert from 'node:assert/strict';
import { empty, freshTask } from '../../../src/mobile/standalone/model.ts';
import { workspace, backup, restore, copies } from '../../../src/mobile/standalone/storage.ts';

const file = text => new Blob([text], { type: 'text/plain' });
const note = { id: 'n:/1', title: 'Note', subject: '', folder: '', body: 'body', ink: [],
  assets: [{ id: 'a', name: 'same.txt', file: file('old'), ink: [] }] };
const legacy = { ...empty(), tasks: [freshTask('one'), freshTask('two')], notes: [note], draft: note };
async function inspect() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('studyflow-standalone', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('phone');
      store.put(legacy, 'data');
      store.put(41, 'revision');
    };
    open.onsuccess = () => {
      const tx = open.result.transaction('phone');
      const store = tx.objectStore('phone');
      const keys = store.getAllKeys(), values = store.getAll();
      tx.oncomplete = () => {
        open.result.close();
        resolve(new Map(keys.result.map((k, i) => [k, values.result[i]])));
      };
      tx.onabort = () => reject(tx.error);
    };
  });
}
test('interrupted migration, single-row edit, replacement, cleanup and portable restore', async () => {
  const before = await inspect();
  const put = IDBObjectStore.prototype.put;
  try {
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'revision') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
    await assert.rejects(workspace());
    assert.deepEqual(await inspect(), before);
  } finally { IDBObjectStore.prototype.put = put; }
  const store = await workspace();
  assert.deepEqual(store.data, legacy);
  const copy = await copies.add(store.data);
  const keys = [];
  const [first, second] = store.data.tasks;
  const next = { ...store.data, tasks: [{ ...first, done: true }, second] };
  try {
    IDBObjectStore.prototype.put = function(value, key) {
      keys.push(key);
      return put.call(this, value, key);
    };
    await store.write(next);
  } finally { IDBObjectStore.prototype.put = put; }
  assert.deepEqual(keys.sort(), ['part:' + JSON.stringify(['tasks', first.id]), 'revision', 'sync-v2']);
  const changed = { ...note, assets: [{ ...note.assets[0], file: file('new') }] };
  await store.write({ ...next, notes: [changed], tasks: [second, first] });
  const reopened = (await workspace()).data;
  assert.deepEqual(reopened.tasks, [second, first]);
  assert.equal(await reopened.notes[0].assets[0].file.text(), 'new');
  assert.equal(await reopened.draft.assets[0].file.text(), 'old');
  await store.write({ ...next, notes: [], draft: null });
  assert.equal([...(await inspect()).values()].some(value => value instanceof Blob), false);
  assert.equal(await (await copies.read(copy)).notes[0].assets[0].file.text(), 'old');
  const prior = globalThis.FileReader;
  try {
    globalThis.FileReader = class {
      async readAsDataURL(blob) {
        this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
      }
    };
    await store.write(restore(await backup(reopened)), true);
  } finally { globalThis.FileReader = prior; }
  const restored = (await workspace()).data;
  assert.equal(await restored.notes[0].assets[0].file.text(), 'new');
  assert.equal(await restored.draft.assets[0].file.text(), 'old');
});

test('a missing revision never silently resets a populated profile', async () => {
  await inspect();
  await new Promise((resolve, reject) => {
    const open = indexedDB.open('studyflow-standalone');
    open.onsuccess = () => {
      const tx = open.result.transaction('phone', 'readwrite');
      tx.objectStore('phone').delete('revision');
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
  const before = await inspect();
  await assert.rejects(workspace(), /missing its revision/);
  assert.deepEqual(await inspect(), before);
});
