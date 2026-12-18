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

test('completion survives a crash before active cleanup and interrupted receipt cleanup', async () => {
  const {restoreOfflineFocus, nextOfflineUpload} = await import('./offlineFocus');
  const owner = newPairingFocusBinding();
  const id = 'phone-' + crypto.randomUUID();
  const record: OfflineFocusRecord = {id, subjectId:'s', subjectName:'Test', title:'Short run',
    startedAt:1000, endedAt:6000, elapsedSeconds:5, totalSeconds:120, remainingSeconds:115, state:'completed'};
  const db = new Map<string,string>();
  let full = false;
  const before = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(key:string)=>db.get(key) ?? null, removeItem:(key:string)=>db.delete(key),
    setItem:(key:string,value:string)=>{if (full) throw Error('Quota');db.set(key,value)},
  }});
  try {
    writeStoredLocalFocus(owner,{at:6000,focus:{origin:'phone',pendingSyncWhenOnline:true,phase:'focus',
      localRunId:id,startedAtMs:1000,sessionTitle:'Short run',sessionId:'local-focus',subjectId:'s',
      elapsedActiveSeconds:5,totalSeconds:120,secondsLeft:115} as SavedOfflineFocus['focus']});
    full=true;
    assert.throws(()=>queueOfflineRecord(owner,record),/Quota/);
    assert.equal(restoreOfflineFocus(owner)?.focus.localRunId,id);
    full=false;
    queueOfflineRecord(owner,record);
    queueOfflineRecord(owner,{...record,endedAt:15000});
    assert.equal(restoreOfflineFocus(owner),undefined);
    assert.deepEqual(nextOfflineUpload(owner),record);
    assert.deepEqual(nextOfflineUpload(owner,{[id]:'adopted'}),record);
    full=true;
    assert.throws(()=>removeAcknowledgedOfflineRecords(owner,{[id]:'imported'}),/Quota/);
    assert.equal(readStoredLocalFocus(owner),undefined);
    assert.deepEqual(readOfflineQueue(owner),[record]);
    full=false;
    removeAcknowledgedOfflineRecords(owner,{[id]:'imported'});
    assert.equal(nextOfflineUpload(owner),undefined);
    const key=[...db.keys()][0];
    db.set(key,'[invalid');
    assert.throws(()=>queueOfflineRecord(owner,record));
    assert.equal(db.get(key),'[invalid');
  } finally {
    if(before) Object.defineProperty(globalThis,'localStorage',before);
    else Reflect.deleteProperty(globalThis,'localStorage');
  }
});

test('Windows precedence archives evidence before queue retirement and tolerates a crash between writes', async()=>{
  const {pendingFocusReviews}=await import('./offlineFocus');
  const owner=newPairingFocusBinding(), other=newPairingFocusBinding();
  const id='phone-'+crypto.randomUUID();
  const row:OfflineFocusRecord={id,subjectId:'physics',subjectName:'Physics',title:'Motion',
    startedAt:1000,endedAt:61000,elapsedSeconds:40,totalSeconds:120,remainingSeconds:80,state:'completed'};
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const db=new Map<string,string>();
  let fail='';
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(k:string)=>db.get(k)??null,removeItem:(k:string)=>db.delete(k),
    setItem:(k:string,v:string)=>{if(fail && k.includes(fail))throw Error('full');db.set(k,v)},
  }});
  try {
    queueOfflineRecord(owner,row);
    const retire=()=>removeAcknowledgedOfflineRecords(owner,{[id]:'pc-wins'});
    fail='windowsPrecedence';
    assert.throws(retire,/full/);
    assert.deepEqual(readOfflineQueue(owner),[row]);
    fail='unsyncedFocus';
    assert.throws(retire,/full/);
    assert.deepEqual(pendingFocusReviews(owner),[row]);
    assert.deepEqual(readOfflineQueue(owner),[row]);
    fail='';
    retire();retire();
    assert.deepEqual(readOfflineQueue(owner),[]);
    assert.deepEqual(pendingFocusReviews(owner),[row]);
    assert.deepEqual(pendingFocusReviews(other),[]);
    assert.deepEqual(pendingFocusReviews(STANDALONE_FOCUS_OWNER),[]);
  } finally {
    if(before)Object.defineProperty(globalThis,'localStorage',before);
    else Reflect.deleteProperty(globalThis,'localStorage');
  }
});
