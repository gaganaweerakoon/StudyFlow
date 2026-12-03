import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { WorkspaceSnapshot } from '../../../src/context/AppContext';
import type { NoteItem } from '../../../src/types/studyflow';
import {
  fixtureReviewedNote, type ReviewedNoteFixtureIntent, type ReviewedNoteFixtureBinding,
} from '../../../src/notes/reviewedNoteFixtureSave';
import { createMountedNotesBridge, MOUNTED_COMMANDS as C, type MountedInvoke, type MountedPhase } from './bridge';

const binding: ReviewedNoteFixtureBinding = {workspaceId: '0123456789abcdef'.repeat(2), generation: 1};
const operationId = 'fixture-stage-d-exact-operation';
const operation: ReviewedNoteFixtureIntent = {
  binding, revision: 1, operationId,
  draft: {
    title: 'Synthetic Sinhala note',
    content: 'සිංහල ක්‍රමය / ක්‌රමය · Cafe\u0301\r\n  ',
    destination: {subjectId: 'sf', unitId: 'unit', chapterId: 'chapter'},
  },
};
const seed = {notes: [], subjects: [{id:'sf'}], tasks: [], precision: 0.09274584338014791};
const asSnapshot = (x: unknown) => x as WorkspaceSnapshot;

function mockNative(t: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'studyflow-mounted-bridge-fixture-'));
  const path = join(temp, 'mounted-fixture.sqlite');
  const db = new DatabaseSync(path);
  t.after(() => {db.close(); rmSync(temp, {recursive: true, force: true});});
  db.exec('CREATE TABLE head (revision INTEGER NOT NULL, raw TEXT NOT NULL, pending TEXT)');
  db.prepare('INSERT INTO head VALUES (1,?,NULL)').run(JSON.stringify(seed));
  const events: string[] = [];
  let phase: MountedPhase = 'run';
  let live: NoteItem[] | undefined = [];
  let lastNote: NoteItem | undefined;
  const flags = {badProof:false, malformedAck:false, malformedOrdinaryAck:false, malformedCommittedAck:false, holdCommittedAck:false, lostAck:false, invalidHead:false};
  let signalAck!: () => void;
  let releaseAck!: () => void;
  const committedAck = new Promise<void>(resolve => {signalAck = resolve;});
  function disk() {
    const fresh = new DatabaseSync(path, {readOnly: true});
    try {
      const row = fresh.prepare('SELECT revision,raw,pending FROM head').get()!;
      return {version:1, binding, revision:Number(row.revision), snapshotJson:String(row.raw),
        pendingOperationId:row.pending === null ? null : String(row.pending)};
    } finally {fresh.close();}
  }
  function sameScope(scope: unknown) {assert.deepEqual(scope, binding);}
  const invoke: MountedInvoke = async (command, args) => {
    events.push(command);
    if (command === C.boot) return {version:1, phase, head:disk()};
    if (command === C.head) {
      sameScope(args?.binding);
      const actual = disk();
      return flags.invalidHead ? {...actual, snapshotJson: '{"notes":[],"notes":[],"subjects":[]}'} : actual;
    }
    if (command === C.ordinary) {
      const request = args?.request as {binding: unknown; revision: number; snapshotJson: string; version: number};
      sameScope(request.binding);
      assert.equal(request.version, 1);
      const update = db.prepare('UPDATE head SET revision=revision+1,raw=? WHERE revision=? AND pending IS NULL')
        .run(request.snapshotJson, request.revision);
      if (update.changes !== 1) throw new Error('synthetic ordinary CAS rejected');
      return flags.malformedOrdinaryAck ? {version:1,binding,revision:String(request.revision+1)}
        : {version:1,binding,revision:request.revision+1};
    }
    if (command === C.acknowledge) {
      const receipt = args?.receipt as {binding: unknown; operationId: string; revision: number};
      sameScope(receipt.binding);
      assert.equal(receipt.operationId, operationId);
      assert.deepEqual(live?.[0], lastNote);
      if (flags.malformedAck) return {version:1,binding,operationId:'different-operation-id',revision:receipt.revision};
      assert.equal(db.prepare('UPDATE head SET pending=NULL WHERE revision=? AND pending=?')
        .run(receipt.revision, receipt.operationId).changes, 1);
      if (flags.holdCommittedAck) await new Promise<void>(resolve => {releaseAck = resolve; signalAck();});
      if (flags.lostAck) throw new Error('lost ACK after synthetic commit');
      if (flags.malformedCommittedAck) return {version:1,binding,revision:receipt.revision+1,operationId};
      return {version:1,binding,operationId,revision:receipt.revision};
    }
    const intent = args?.intent as ReviewedNoteFixtureIntent;
    sameScope(intent.binding);
    assert.equal(intent.operationId, operationId);
    if (command === C.submit) {
      assert.equal(phase, 'run');
      lastNote = fixtureReviewedNote(intent);
      const baseline = JSON.parse(disk().snapshotJson);
      assert.equal(db.prepare('UPDATE head SET revision=revision+1,raw=?,pending=? WHERE revision=? AND pending IS NULL')
        .run(JSON.stringify({...baseline,notes:[lastNote]}), intent.operationId, intent.revision).changes, 1);
      return {version:1,binding,operationId,revision:intent.revision+1};
    }
    if (command === C.inspect) {
      assert.equal(disk().revision, intent.revision + 1);
      const note = JSON.parse(disk().snapshotJson).notes[0];
      return {version:1,binding,operationId,revision:intent.revision+1,
        note:flags.badProof ? {...note, content:note.content.replaceAll('\r', '')} : note};
    }
    return assert.fail(command);
  };
  return {invoke, disk, events, flags, db, committedAck, releaseAck:() => releaseAck?.(), live: () => live,
    setLive(value: NoteItem[] | undefined) {live = value;},
    reopen() {phase = 'reopen';},
    primeCold(revision = 3) {
      phase = 'recover';
      lastNote = fixtureReviewedNote(operation);
      const neighbor = {...lastNote,id:'unrelated-same-title',content:'Keep this disambiguated note.'};
      const initial = {...seed,notes:[lastNote,neighbor],focusClock:{at:100,timer:{running:false,secondsLeft:90}}};
      db.prepare('UPDATE head SET revision=?,raw=?,pending=?').run(revision,JSON.stringify(initial),operationId);
      return {note:lastNote,neighbor,initial};
    },
  };
}

test('C1 decoded SQLite head, exact proof/local merge/typed ACK, ordinary flush, independent reopen', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  const phase: 'run' | 'reopen' | 'interrupt' | 'recover' = bridge.phase; // Also checked by fixture typecheck.
  assert.equal(phase,'run');
  const transport = bridge.persistence.reviewedNoteFixtureTransport!;
  const writer = bridge.persistence.writer;
  await transport.submit(operation);
  assert.equal((await transport.readHead()).pendingOperationId, operationId);
  await assert.rejects(writer.save(asSnapshot(seed)), /verification failed/);
  const proof = await transport.inspect(operation);
  assert.deepEqual(proof.note, fixtureReviewedNote(operation));
  await assert.rejects(transport.acknowledge(proof), /verification failed/);
  assert.equal(host.events.filter(event => event === C.acknowledge).length, 0);
  host.setLive([proof.note]);
  await transport.acknowledge(proof);
  await assert.rejects(writer.save(asSnapshot(seed)), /verification failed/);
  assert.equal((await transport.readHead()).pendingOperationId, undefined);
  const next = {...seed,notes:[proof.note],tasks:[{id:'unrelated',title:'Held task'}]};
  const closed = await bridge.verifyClose(() => writer.save(asSnapshot(next)));
  assert.equal(closed.revision, 3);
  assert.deepEqual(JSON.parse(host.disk().snapshotJson), next);
  host.reopen();
  const fresh = await createMountedNotesBridge(host.invoke, host.live);
  assert.equal(fresh.phase,'reopen');
  assert.deepEqual(fresh.persistence.initial, next);
  await assert.rejects(fresh.persistence.writer.save(asSnapshot(seed)), /verification failed/);
  await fresh.verifyClose(() => Promise.reject(new Error('reopen must not write')));
});

test('an otherwise valid remote head does not silently rebase a queued ordinary edit', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  host.db.prepare('UPDATE head SET revision=2,raw=?').run(JSON.stringify({...seed,tasks:[{id:'other'}]}));
  assert.equal((await bridge.persistence.reviewedNoteFixtureTransport!.readHead()).revision, 2);
  await assert.rejects(bridge.persistence.writer.save(asSnapshot(seed)), /CAS rejected/);
  await assert.rejects(bridge.verifyClose(async () => {}), /verification failed/);
  assert.equal(host.disk().revision, 2);
});

test('corrupt proof, invalid typed ACK, and a fenced close remain blocked', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  const transport = bridge.persistence.reviewedNoteFixtureTransport!;
  await transport.submit(operation);
  host.flags.badProof = true;
  await assert.rejects(transport.inspect(operation), /verification failed/);
  await assert.rejects(bridge.verifyClose(async () => {assert.fail('pending must not flush');}), /verification failed/);
  host.flags.badProof = false;
  const proof = await transport.inspect(operation);
  host.setLive([proof.note]);
  host.flags.malformedAck = true;
  await assert.rejects(transport.acknowledge(proof), /verification failed/);
  assert.equal(host.disk().pendingOperationId, operationId);
  await assert.rejects(transport.readHead(), /verification failed/);
  await assert.rejects(bridge.persistence.writer.save(asSnapshot(seed)), /verification failed/);
});

test('a lost native ACK cannot release the writer until the local merge still matches fresh SQLite', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  const transport = bridge.persistence.reviewedNoteFixtureTransport!;
  await transport.submit(operation);
  const proof = await transport.inspect(operation);
  host.setLive([proof.note]);
  host.flags.lostAck = true;
  await assert.rejects(transport.acknowledge(proof), /lost ACK/);
  host.setLive([{...proof.note,content:'different live note'}]);
  assert.equal((await transport.readHead()).pendingOperationId, undefined);
  await assert.rejects(bridge.persistence.writer.save(asSnapshot(seed)), /verification failed/);
  host.setLive([proof.note]);
  assert.equal((await transport.readHead()).revision, 2);
  await bridge.verifyClose(async () => {});
});

test('bad ordinary ACK or duplicate keys on disk do not advance the known durable cursor', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  host.flags.malformedOrdinaryAck = true;
  await assert.rejects(bridge.persistence.writer.save(asSnapshot({...seed,tasks:[{id:'edited'}]})), /verification failed/);
  assert.equal(host.disk().revision, 2);
  await assert.rejects(bridge.verifyClose(async () => {}), /verification failed/);
  host.flags.invalidHead = true;
  await assert.rejects(bridge.persistence.reviewedNoteFixtureTransport!.readHead(), /invalid/);
});

test('boot does not mount a pending restarted fixture or a non-native scope shape', async t => {
  const host = mockNative(t);
  await assert.rejects(createMountedNotesBridge(async () => ({version:1, phase:'run',
    head:{...host.disk(),binding:{...binding,workspaceId:binding.workspaceId+'\n'}}}), () => []), /invalid|verification failed/);
  host.db.prepare('UPDATE head SET pending=?').run(operationId);
  await assert.rejects(createMountedNotesBridge(host.invoke, host.live), /verification failed/);
});

test('unknown phase values are rejected on the native boot wire', async t => {
  const host = mockNative(t);
  for (const phase of ['RUN','resume','reopen\n',0,null,undefined]) {
    await assert.rejects(createMountedNotesBridge(async command => {
      assert.equal(command, C.boot);
      return {version:1,phase,head:host.disk()};
    }, host.live), /verification failed/);
  }
});

test('cold boot hides the pending row until independent native proof and actual hydrated AppProvider state', async t => {
  const host = mockNative(t);
  const {note,neighbor,initial} = host.primeCold();
  const bridge = await createMountedNotesBridge(host.invoke,host.live);
  assert.equal(bridge.phase,'recover');
  assert.deepEqual(bridge.persistence.initial?.notes,[neighbor]);
  const cold = bridge.coldRecovery!;
  assert.deepEqual(cold.reference,{binding,revision:2,operationId});
  await assert.rejects(bridge.persistence.writer.save(asSnapshot(initial)),/verification failed/);
  await assert.rejects(bridge.verifyClose(async () => {assert.fail('old state must not flush');}),/verification failed/);
  await assert.rejects(bridge.persistence.reviewedNoteFixtureTransport!.submit({...operation,revision:2}),/verification failed/);
  await assert.rejects(cold.acknowledgeMounted(),/verification failed/);
  const hydrated = await cold.verifySnapshot();
  assert.deepEqual(hydrated.initial,initial);
  await assert.rejects(cold.acknowledgeMounted(),/verification failed/);
  assert.equal(host.disk().pendingOperationId,operationId);
  host.setLive([note,neighbor]);
  await cold.acknowledgeMounted();
  assert.equal(host.disk().pendingOperationId,null);
  const task = {id:'unrelated',title:'Held after recovery'};
  const next = {...initial,tasks:[task],focusClock:{...initial.focusClock,at:500}};
  // Refreshing the idle UI clock is not a persisted user edit; retain its
  // stored timestamp, reject all non-task or actual timer mutations.
  await assert.rejects(hydrated.writer.save(asSnapshot({...next,precision:0})),/verification failed/);
  await assert.rejects(hydrated.writer.save(asSnapshot({...next,focusClock:{...next.focusClock,
    timer:{...next.focusClock.timer,secondsLeft:91}}})),/verification failed/);
  const closed = await bridge.verifyClose(() => hydrated.writer.save(asSnapshot(next)));
  assert.equal(closed.revision,4);
  assert.deepEqual(JSON.parse(host.disk().snapshotJson),{...initial,tasks:[task]});
  assert.equal(host.events.filter(event=>event===C.submit).length,0);
  assert.equal(host.events.filter(event=>event===C.ordinary).length,1);
  host.reopen();
  const reopened = await createMountedNotesBridge(host.invoke,host.live);
  assert.deepEqual(reopened.persistence.initial?.notes,[note,neighbor]);
  assert.deepEqual(reopened.persistence.initial?.tasks,[task]);
});

test('cold proof rejects damaged native note and raw-head divergence without acknowledging', async t => {
  const host = mockNative(t);
  const {initial} = host.primeCold();
  const bridge = await createMountedNotesBridge(host.invoke,host.live);
  host.flags.badProof = true;
  await assert.rejects(bridge.coldRecovery!.verifySnapshot(),/verification failed/);
  host.flags.badProof = false;
  host.db.prepare('UPDATE head SET raw=?').run(JSON.stringify({...initial,precision:0}));
  await assert.rejects(bridge.coldRecovery!.verifySnapshot(),/verification failed/);
  assert.equal(host.disk().pendingOperationId,operationId);
  assert.equal(host.events.filter(event=>event===C.acknowledge).length,0);
});

test('cold boot blocks absent, duplicate and malformed pending notes', async t => {
  const host = mockNative(t);
  const {note,initial} = host.primeCold();
  for (const forged of [[],[note,note],[{id:note.id,title:note.title}]]) {
    host.db.prepare('UPDATE head SET raw=?').run(JSON.stringify({...initial,notes:forged}));
    await assert.rejects(createMountedNotesBridge(host.invoke,host.live),/verification failed/);
  }
  host.db.prepare('UPDATE head SET raw=?,pending=NULL').run(JSON.stringify(initial));
  await assert.rejects(createMountedNotesBridge(host.invoke,host.live),/verification failed/);
});

test('lost cold ACK reconciles by readback of the same operation, never by re-submit or repeated ACK', async t => {
  const host = mockNative(t);
  const {note,neighbor} = host.primeCold();
  const bridge = await createMountedNotesBridge(host.invoke,host.live);
  await bridge.coldRecovery!.verifySnapshot();
  host.setLive([note,neighbor]);
  host.flags.lostAck = true;
  await bridge.coldRecovery!.acknowledgeMounted();
  assert.equal(host.disk().pendingOperationId,null);
  assert.equal(host.events.filter(event=>event===C.acknowledge).length,1);
  assert.equal(host.events.filter(event=>event===C.submit).length,0);
  await bridge.verifyClose(async () => {});
});

test('cold delivered invalid typed ACK remains permanently fenced even after a clean durable head', async t => {
  const host = mockNative(t);
  const {note,neighbor,initial} = host.primeCold();
  const bridge = await createMountedNotesBridge(host.invoke,host.live);
  await bridge.coldRecovery!.verifySnapshot();
  host.setLive([note,neighbor]);
  host.flags.malformedCommittedAck = true;
  await assert.rejects(bridge.coldRecovery!.acknowledgeMounted(),/verification failed/);
  assert.equal(host.disk().pendingOperationId,null);
  await assert.rejects(bridge.persistence.reviewedNoteFixtureTransport!.readHead(),/verification failed/);
  await assert.rejects(bridge.coldRecovery!.acknowledgeMounted(),/verification failed/);
  await assert.rejects(bridge.persistence.writer.save(asSnapshot({...initial,tasks:[{id:'unsafe'}]})),/verification failed/);
  await assert.rejects(bridge.verifyClose(async () => {assert.fail('invalid ACK must not flush');}),/verification failed/);
  assert.equal(host.events.filter(event=>event===C.acknowledge).length,1);
  assert.equal(host.events.filter(event=>event===C.submit || event===C.ordinary).length,0);
});

test('a concurrent head cannot adopt an ACK committed in SQLite but still unresolved at the renderer', async t => {
  const host = mockNative(t);
  const {note,neighbor,initial} = host.primeCold();
  const bridge = await createMountedNotesBridge(host.invoke,host.live);
  await bridge.coldRecovery!.verifySnapshot();
  host.setLive([note,neighbor]);
  host.flags.malformedCommittedAck = true;
  host.flags.holdCommittedAck = true;
  const pending = assert.rejects(bridge.coldRecovery!.acknowledgeMounted(),/verification failed/);
  await host.committedAck;
  try {
    assert.equal(host.disk().pendingOperationId,null);
    await assert.rejects(bridge.coldRecovery!.acknowledgeMounted(),/verification failed/);
    await assert.rejects(bridge.persistence.reviewedNoteFixtureTransport!.readHead(),/verification failed/);
    await assert.rejects(bridge.persistence.writer.save(asSnapshot({...initial,tasks:[{id:'unsafe'}]})),/verification failed/);
    await assert.rejects(bridge.verifyClose(async () => {assert.fail('unsettled ACK must not flush');}),/verification failed/);
  } finally {host.releaseAck();}
  await pending;
  await assert.rejects(bridge.persistence.reviewedNoteFixtureTransport!.readHead(),/verification failed/);
  await assert.rejects(bridge.persistence.writer.save(asSnapshot(initial)),/verification failed/);
  assert.equal(host.events.filter(event=>event===C.acknowledge).length,1);
  assert.equal(host.events.filter(event=>event===C.submit || event===C.ordinary).length,0);
});
