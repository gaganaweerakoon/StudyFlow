import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPairingFocusBinding, newPairingFocusBinding, ownOfflineReceipt, queueOfflineRecord, readActiveOfflineRecord,
  readOfflineQueue, readStoredLocalFocus, removeAcknowledgedOfflineRecords, STANDALONE_FOCUS_OWNER, writeStoredLocalFocus,
  type OfflineFocusRecord, type OfflineReceipts, type PairingFocusBinding, type SavedOfflineFocus,
} from './offlineFocus';

test('offline timers, completions and terminal receipts are isolated by exact pairing; legacy keys stay untouched', () => {
  const a = newPairingFocusBinding();
  const b = newPairingFocusBinding();
  const standalone = STANDALONE_FOCUS_OWNER;
  assert.notEqual(a, b);
  assert.equal(isPairingFocusBinding(a), true);
  assert.equal(isPairingFocusBinding('fixture-pair-credential'), false);
  const legacyActive = 'studyflow.phone.localFocus';
  const legacyQueue = 'studyflow.phone.unsyncedFocus';
  const db = new Map([[legacyActive, 'legacy active bytes'], [legacyQueue, 'legacy queue bytes']]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => db.get(key) ?? null,
    setItem: (key: string, value: string) => db.set(key, value),
    removeItem: (key: string) => db.delete(key),
  } });
  try {
    const id = 'phone-98fca251-2480-46df-beab-f7345bf12551';
    const at = Date.now();
    const completed: OfflineFocusRecord = {
      id, subjectId: 'test-subject', subjectName: 'Fixture', title: 'Completed fixture',
      startedAt: at - 61_000, endedAt: at, elapsedSeconds: 61, totalSeconds: 100, remainingSeconds: 39, state: 'completed',
    };
    const timer = (sessionTitle: string): SavedOfflineFocus => ({
      at, focus: {
        sessionTitle, phase: 'paused', origin: 'phone', pendingSyncWhenOnline: true,
        startedAtMs: completed.startedAt, localRunId: id, subjectId: completed.subjectId, sessionId: 'local-focus',
        intervalMinutes: 2, elapsedActiveSeconds: 61, totalSeconds: 100, secondsLeft: 39,
      } as SavedOfflineFocus['focus'],
    });
    assert.equal(readStoredLocalFocus(a), undefined);
    assert.deepEqual(readOfflineQueue(a), []);
    for (const [owner, label] of [[a, 'A'], [b, 'B'], [standalone, 'Standalone']] as const) {
      writeStoredLocalFocus(owner, timer(label));
      queueOfflineRecord(owner, { ...completed, title: label });
    }
    assert.equal(readActiveOfflineRecord(a)?.title, 'A');
    assert.equal(readActiveOfflineRecord(b)?.title, 'B');
    assert.equal(readActiveOfflineRecord(standalone as PairingFocusBinding), undefined);
    assert.equal(readStoredLocalFocus(standalone)?.focus.sessionTitle, 'Standalone');
    assert.equal(ownOfflineReceipt(Object.create({ [id]: 'imported' }), id), undefined);
    removeAcknowledgedOfflineRecords(a, { [id]: 'adopted' });
    removeAcknowledgedOfflineRecords(a, { [id]: 'unknown' } as unknown as OfflineReceipts);
    assert.equal(readOfflineQueue(a)[0].title, 'A');
    removeAcknowledgedOfflineRecords(b, { [id]: 'imported' });
    removeAcknowledgedOfflineRecords(standalone as PairingFocusBinding, { [id]: 'imported' });
    assert.deepEqual(readOfflineQueue(b), []);
    assert.equal(readOfflineQueue(a)[0].title, 'A');
    assert.equal(readOfflineQueue(standalone)[0].title, 'Standalone');
    writeStoredLocalFocus(b, undefined);
    assert.equal(readActiveOfflineRecord(b), undefined);
    assert.equal(readActiveOfflineRecord(a)?.title, 'A');
    assert.equal(db.get(legacyActive), 'legacy active bytes');
    assert.equal(db.get(legacyQueue), 'legacy queue bytes');
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
