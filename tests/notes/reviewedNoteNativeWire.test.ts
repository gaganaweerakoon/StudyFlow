import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { canonicalJsonSha256, sha256Utf8Sync } from '../../src/assistant/pdfNoteContinuation';
import {
  decodeFixtureWireHead, preparePinnedFixtureWireOrdinary,
  FIXTURE_SNAPSHOT_MAX_BYTES, FixtureWireError,
  type FixtureWireHead, type FixtureWireOrdinary,
} from '../../src/notes/reviewedNoteNativeWire';

const subjectId = 'synthetic-subject';
const snapshot = {
  subjects: [{ id: subjectId }],
  notes: [{ id: 'synthetic-note', title: 'සිංහල‌‍ 📖', content: 'Cafe\u0301\r\nදෙවන පේළිය  ' }],
  tasks: [{ id: 'other', title: 'Untouched' }],
  fractions: [0.09274584338014791, 5e-324, 9007199254740991],
};
const snapshotJson = JSON.stringify(snapshot, null, 2);
const head: FixtureWireHead = {
  version: 1,
  binding: { workspaceId: 'fixture', generation: 3 },
  revision: 5,
  pendingOperationId: null,
  snapshotJson,
};
const invalid = (error: unknown) => error instanceof FixtureWireError && error.code === 'invalid';
const withValue = (value: string) => '{"subjects":[],"notes":[],"extra":' + value + '}';

test('hashes actual stored data, not raw bytes, preserving exact Unicode, CRLF and trailing spaces', () => {
  const parsed = decodeFixtureWireHead(head);
  assert.deepEqual(parsed.snapshot, snapshot);
  assert.equal(parsed.snapshotHash, canonicalJsonSha256(snapshot));
  assert.notEqual(parsed.snapshotHash, sha256Utf8Sync(snapshotJson));
  const altered = snapshotJson.replace('Untouched', 'Changed by another writer');
  assert.notEqual(decodeFixtureWireHead({ ...head, snapshotJson: altered }).snapshotHash, parsed.snapshotHash);
});

test('strict envelope and shape reject unknown fields, invalid scope/revision and malformed JSON', () => {
  for (const raw of [
    null, [], { ...head, version: 2 }, { ...head, revision: 0 },
    { ...head, revision: Number.MAX_SAFE_INTEGER + 1 },
    { ...head, binding: { workspaceId: ' fixture ', generation: 3 } },
    { ...head, binding: { ...head.binding, stale: true } },
    { ...head, pendingOperationId: undefined }, { ...head, unexpected: true },
  ]) assert.throws(() => decodeFixtureWireHead(raw), invalid);
  for (const raw of [
    '{}', '{"subjects":[],"notes":{}}', '[]', withValue('[1,]'),
    withValue('{"dup":1,"d\\u0075p":2}'), withValue('{"__proto__":1}'),
    withValue('"\\uD800"'), withValue('"invalid\\x"'),
    withValue('"' + String.fromCharCode(0xd800) + '"'),
    withValue('false tail'), withValue('01'), withValue('\u00a0null'),
  ]) assert.throws(() => decodeFixtureWireHead({ ...head, snapshotJson: raw }), invalid);
  assert.equal(decodeFixtureWireHead({ ...head, snapshotJson: withValue('"\\uD83D\\uDCDA"') }).snapshot.extra, '📚');
});

test('reject unsafe decimal lexemes before binary rounding and bound decode work', () => {
  for (const n of ['-0', '-0.0e+4', '1e-400', '1e309', '9007199254740992',
    '9007199254740991.1', '-90071992547409910.1e-1', '9.00719925474099100001e15']) {
    assert.throws(() => decodeFixtureWireHead({ ...head, snapshotJson: withValue(n) }), invalid, n);
  }
  for (const n of ['0', '0e-99999', '9007199254740991.0', '-9.007199254740991e15',
    '90071992547409910e-1', '1e-323', '-0.09274584338014791']) {
    assert.equal(decodeFixtureWireHead({ ...head, snapshotJson: withValue(n) }).snapshot.extra, Number(n));
  }
  for (const v of [
    '['.repeat(65) + '0' + ']'.repeat(65),
    '[' + 'null,'.repeat(100_000) + 'null]',
    '"' + 'සි'.repeat(Math.ceil(FIXTURE_SNAPSHOT_MAX_BYTES / 6)) + '"',
  ]) assert.throws(() => decodeFixtureWireHead({ ...head, snapshotJson: withValue(v) }), invalid);
  assert.equal(decodeFixtureWireHead({ ...head, snapshotJson: withValue('"' + 'a'.repeat(500000) + '"') })
    .snapshot.extra?.toString().length, 500000);
});

test('fixture ordinary CAS is pinned and independently read back through another SQLite connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studyflow-wire-test-'));
  const file = join(dir, 'reviewed-note-fixture.sqlite');
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE state (workspace_id TEXT, generation INTEGER, revision INTEGER, raw TEXT, pending TEXT)');
    db.prepare('INSERT INTO state VALUES (?,?,?,?,NULL)').run(head.binding.workspaceId, head.binding.generation, head.revision, snapshotJson);
    const readHead = async () => {
      const readonly = new DatabaseSync(file, { readOnly: true });
      try {
        const row = readonly.prepare('SELECT * FROM state').get()!;
        return { version: 1, binding: { workspaceId: row.workspace_id, generation: row.generation },
          revision: row.revision, snapshotJson: row.raw, pendingOperationId: row.pending };
      } finally { readonly.close(); }
    };
    const requests: FixtureWireOrdinary[] = [];
    const port = {
      readHead,
      async saveOrdinary(req: FixtureWireOrdinary) {
        requests.push(req);
        const result = db.prepare('UPDATE state SET raw=?, revision=revision+1 WHERE workspace_id=? AND generation=? AND revision=? AND pending IS NULL')
          .run(req.snapshotJson, req.binding.workspaceId, req.binding.generation, req.revision);
        if (result.changes !== 1) throw new Error('refused by CAS');
      },
    };
    const before = decodeFixtureWireHead(await readHead());
    const intended = JSON.stringify({ ...snapshot, tasks: [{ id: 'other', title: 'Queued' }] });
    const first = preparePinnedFixtureWireOrdinary(port, before, intended);
    const delayed = preparePinnedFixtureWireOrdinary(port, before, snapshotJson);
    assert.equal((await first()).revision, 6);
    assert.deepEqual((await first().catch(err => err)).code, 'blocked');
    await assert.rejects(delayed, /refused by CAS/);
    assert.equal(requests[1].revision, 5);
    assert.equal((await readHead()).snapshotJson, intended);

    const rotated = preparePinnedFixtureWireOrdinary(port, decodeFixtureWireHead(await readHead()), snapshotJson);
    db.exec('UPDATE state SET generation=4, revision=6');
    await assert.rejects(rotated, /refused by CAS/);
    assert.equal(requests[2].binding.generation, 3);
    const beforePending = preparePinnedFixtureWireOrdinary(port, decodeFixtureWireHead(await readHead()), snapshotJson);
    db.exec("UPDATE state SET pending='operation-id'");
    await assert.rejects(beforePending, /refused by CAS/);
    assert.throws(() => preparePinnedFixtureWireOrdinary(port, decodeFixtureWireHead({
      ...head, pendingOperationId: 'operation-id',
    }), snapshotJson), /blocked/);
    assert.equal((await readHead()).snapshotJson, intended);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('an ACK is not success without exact independent JSON, expected lineage and no pending fence', async () => {
  for (const raw of [
    { ...head, revision: 6 },
    { ...head, revision: 6, snapshotJson: '{}'},
    { ...head, revision: 6, binding: { ...head.binding, generation: 4 } },
    { ...head, revision: 6, pendingOperationId: 'still-fenced' },
    { ...head, revision: 5 },
  ]) {
    let saves = 0;
    const invoke = preparePinnedFixtureWireOrdinary({
      async saveOrdinary() { saves++; },
      async readHead() { return raw; },
    }, decodeFixtureWireHead(head), raw.snapshotJson === snapshotJson && raw.revision === 6 && raw.pendingOperationId === null
      && raw.binding.generation === 3 ? snapshotJson.replace('Untouched', 'Edited') : snapshotJson);
    await assert.rejects(invoke, /invalid|unverified/);
    await assert.rejects(invoke, /blocked/);
    assert.equal(saves, 1);
  }
});
