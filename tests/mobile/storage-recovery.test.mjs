import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { empty, freshTask } from '../../src/mobile/standalone/model.ts';
import { copies, PhoneWorkspaceChangedError, workspace } from '../../src/mobile/standalone/storage.ts';

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  globalThis.localStorage = { getItem: () => null };
});

test('listing recovery copies before first launch leaves a usable workspace', async () => {
  assert.deepEqual(await copies.list(), []);
  await assert.rejects(copies.add(empty()), /Open phone storage/);
  const store = await workspace();
  assert.deepEqual(store.data, empty());
  assert.equal(store.onboarded, false);
  const time = await copies.add(store.data);
  assert.deepEqual(await copies.list(), [time]);
  assert.deepEqual(await copies.read(time), store.data);
});

test('setup marker and profile recover together after an aborted first save', async t => {
  const store = await workspace();
  const originalJournal = store.journal();
  const profile = { ...store.data, theme: 'ocean', tasks: [freshTask('Offline', '2026-11-20')] };
  const put = IDBObjectStore.prototype.put;
  let markerQueued = false;
  const intercepted = t.mock.method(IDBObjectStore.prototype, 'put', function (value, key) {
    assert.equal(this.transaction.durability, 'strict');
    if (key === 'onboarded') markerQueued = true;
    if (key === 'revision') throw new DOMException('Full', 'QuotaExceededError');
    return put.call(this, value, key);
  });
  try {
    await assert.rejects(store.completeSetup(profile), { name: 'QuotaExceededError' });
    assert.equal(markerQueued, true);
    assert.equal(store.onboarded, false);
  } finally {
    intercepted.mock.restore();
  }
  const interrupted = await workspace();
  assert.equal(interrupted.onboarded, false);
  assert.deepEqual(interrupted.data, store.data);
  assert.deepEqual(interrupted.journal(), originalJournal);

  assert.deepEqual(await store.completeSetup(profile), profile);
  assert.equal(store.onboarded, true);
  const reopened = await workspace();
  assert.equal(reopened.onboarded, true);
  assert.deepEqual(reopened.data, profile);
  assert.equal(reopened.journal().pending.length, 1);
  await reopened.write(empty(), true);
  const restored = await workspace();
  assert.equal(restored.onboarded, true);
  assert.deepEqual(restored.data, empty());
});

test('a quota failure rolls back recovery rotation and preserves attachment bytes', async t => {
  const store = await workspace();
  const file = new Blob(['synthetic recovery content'], { type: 'text/plain' });
  const note = { id: 'night', title: 'Test note', body: 'Confirmed draft',
    subject: '', folder: '', ink: [], assets: [{ id: 'file', name: 'attach.txt', ink: [], file }] };
  const data = await store.writeDraft(note);
  t.mock.method(Date, 'now', () => 9);
  const times = [];
  for (let i = 0; i < 8; i++) times.push(await copies.add(data));
  assert.deepEqual(times, [9, 10, 11, 12, 13, 14, 15, 16]);
  const before = [...times].reverse();
  assert.deepEqual(await copies.list(), before);
  assert.equal(await copies.add(data, true), before[0]);
  assert.deepEqual(await copies.list(), before);

  let deleted = false;
  const remove = IDBObjectStore.prototype.delete;
  const interceptDelete = t.mock.method(IDBObjectStore.prototype, 'delete', function (key) {
    assert.equal(key, 'copy:9');
    deleted = true;
    return remove.call(this, key);
  });
  const interceptPut = t.mock.method(IDBObjectStore.prototype, 'put', function () {
    assert.equal(this.transaction.durability, 'strict');
    throw new DOMException('Full', 'QuotaExceededError');
  });
  try {
    await assert.rejects(copies.add(data), { name: 'QuotaExceededError' });
    assert.equal(deleted, true);
    assert.deepEqual(await copies.list(), before);
    assert.equal(await (await copies.read(9)).draft.assets[0].file.text(), await file.text());
  } finally {
    interceptPut.mock.restore();
    interceptDelete.mock.restore();
  }
  assert.equal(await copies.add(data), 17);
  assert.deepEqual(await copies.list(), [17, ...before.slice(0, -1)]);
  assert.equal(await (await copies.read(17)).draft.assets[0].file.text(), await file.text());
  const reopened = await workspace();
  assert.equal(await reopened.data.draft.assets[0].file.text(), await file.text());
});

test('remote commits reject queued full saves and drafts when abort is too late', async t => {
  const store = await workspace();
  const draft = { id: 'draft', title: 'Draft', body: 'Confirmed',
    subject: '', folder: '', ink: [], assets: [] };
  const local = await store.writeDraft(draft);
  const incomingTask = freshTask('From PC', '2026-11-20');
  const put = IDBObjectStore.prototype.put;
  let draftFailure;
  let attempts = 0;
  const interceptAbort = t.mock.method(IDBTransaction.prototype, 'abort', () => {
    attempts++;
    throw new DOMException('Finished already', 'InvalidStateError');
  });
  const interceptPut = t.mock.method(IDBObjectStore.prototype, 'put', function (value, key) {
    const request = put.call(this, value, key);
    if (key === 'revision' && !draftFailure) {
      draftFailure = assert.rejects(store.writeDraft({ ...draft, body: 'Stale draft' }), PhoneWorkspaceChangedError);
    }
    return request;
  });
  try {
    const remote = store.transition(store.journal().rev, (journal, current) => {
      journal.rev++;
      return { ...current, tasks: [incomingTask] };
    });
    const fullFailure = assert.rejects(store.write({ ...local, theme: 'warm' }), PhoneWorkspaceChangedError);
    await remote;
    assert.ok(draftFailure, 'The draft attempted to save during the remote transaction');
    await Promise.all([fullFailure, draftFailure]);
    assert.equal(attempts, 1);
  } finally {
    interceptPut.mock.restore();
    interceptAbort.mock.restore();
  }
  const reopened = await workspace();
  assert.deepEqual(reopened.data.tasks, [incomingTask]);
  assert.equal(reopened.data.theme, local.theme);
  assert.deepEqual(reopened.data.draft, draft);
  const later = await store.writeDraft({ ...draft, body: 'Fresh edit' });
  assert.deepEqual(later.tasks, [incomingTask]);
  assert.equal((await workspace()).data.draft.body, 'Fresh edit');
});
