import test from 'node:test';
import assert from 'node:assert/strict';
import { empty, freshTask } from '../../../src/mobile/standalone/model.ts';
import { workspace } from '../../../src/mobile/standalone/storage.ts';

const draft = { id: 'n', title: 'Title', body: 'old', subject: '', folder: '', assets: [], ink: [] };
test('draft-only writes retain ordering, revision checks and the sync journal', async () => {
  const legacy = { ...empty(), draft, tasks: [freshTask('offline')] };
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('studyflow-standalone', 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('phone');
      store.put(legacy, 'data');
      store.put(8, 'revision');
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  });
  const store = await workspace(), stale = await workspace();
  assert.deepEqual(store.data, legacy);
  const journal = store.journal();
  const put = IDBObjectStore.prototype.put;
  const keys = [];
  try {
    IDBObjectStore.prototype.put = function(value, key) {
      keys.push(key);
      assert.equal(this.transaction.durability, 'strict');
      return put.call(this, value, key);
    };
    await Promise.all(Array.from({ length: 30 }, (_, i) => store.writeDraft({ ...draft, body: String(i) })));
    assert.deepEqual(keys, Array(30).fill(['draft', 'revision']).flat());
    await assert.rejects(stale.writeDraft(null), /another window/);
    assert.equal((await workspace()).data.draft.body, '29');
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'revision') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
    await assert.rejects(store.writeDraft(null));
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  const saved = await workspace();
  assert.equal(saved.data.draft.body, '29');
  assert.deepEqual(saved.journal(), journal);
  await Promise.all([store.writeDraft(draft), store.writeDraft(null)]);
  assert.equal((await workspace()).data.draft, null);
  const note = { ...draft, body: 'final' };
  await Promise.all([store.writeDraft(note), store.write({ ...legacy, notes: [note], draft: null })]);
  const reopened = await workspace();
  assert.equal(reopened.data.draft, null);
  assert.deepEqual(reopened.data.notes, [note]);
  assert.deepEqual(reopened.data.tasks, legacy.tasks);
  assert.deepEqual(reopened.journal().pending.map(op => op.key), ['notes/n']);
});
