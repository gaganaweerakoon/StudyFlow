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
import { createMountedNotesBridge, MOUNTED_COMMANDS as C, type MountedInvoke } from './bridge';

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
  let phase: 'run' | 'reopen' = 'run';
  let live: NoteItem[] | undefined = [];
  let lastNote: NoteItem | undefined;
  const flags = {badProof:false, malformedAck:false, malformedOrdinaryAck:false, lostAck:false, invalidHead:false};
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
      assert.deepEqual(live, [lastNote]);
      if (flags.malformedAck) return {version:1,binding,operationId:'different-operation-id',revision:receipt.revision};
      assert.equal(db.prepare('UPDATE head SET pending=NULL WHERE revision=? AND pending=?')
        .run(receipt.revision, receipt.operationId).changes, 1);
      if (flags.lostAck) throw new Error('lost ACK after synthetic commit');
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
  return {invoke, disk, events, flags, db, live: () => live,
    setLive(value: NoteItem[] | undefined) {live = value;},
    reopen() {phase = 'reopen';},
  };
}

test('C1 decoded SQLite head, exact proof/local merge/typed ACK, ordinary flush, independent reopen', async t => {
  const host = mockNative(t);
  const bridge = await createMountedNotesBridge(host.invoke, host.live);
  const phase: 'run' | 'reopen' = bridge.phase; // Also checked by the fixture typecheck.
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
  assert.equal((await transport.readHead()).pendingOperationId, operationId);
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

test('only exact run/reopen phase literals are admitted on the native boot wire', async t => {
  const host = mockNative(t);
  for (const phase of ['RUN','resume','reopen\n',0,null,undefined]) {
    await assert.rejects(createMountedNotesBridge(async command => {
      assert.equal(command, C.boot);
      return {version:1,phase,head:host.disk()};
    }, host.live), /verification failed/);
  }
});
