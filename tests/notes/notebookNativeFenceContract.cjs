// Executable storage contract, not the implementation in src-tauri. Run with
// Node >=22.13: node --test tests/notes/notebookNativeFenceContract.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');

const workspace = 'workspace';
const generation = 'synthetic-generation-1';
const workspaceId = 'synthetic-local-workspace';
const initial = {
  tasks: [{ id: 'task-1', done: false }],
  notes: [],
  subjects: [{ id: 'subject-1', units: [{ id: 'unit-1' }],
    chapters: [{ id: 'chapter-1', unitId: 'unit-1' }] }],
};
const noteFor = (operationId) => ({
  id: `notebook-import-${operationId}`, title: 'Fixture note', content: 'Synthetic Markdown only',
  subjectId: 'subject-1', syllabusLinks: { chapterIds: ['chapter-1'] },
});

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}
const digest = (value) => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');

function open(path) {
  const db = new DatabaseSync(path);
  // Fail fast in the intentionally contended two-connection test. Production
  // Storage::open has its own 5s busy timeout.
  db.exec('PRAGMA busy_timeout=0; PRAGMA foreign_keys=ON');
  return db;
}
function migrate(db) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE documents (
      name TEXT PRIMARY KEY,
      revision INTEGER NOT NULL CHECK (revision > 0),
      data TEXT NOT NULL CHECK (json_valid(data))
    ) STRICT;
    CREATE TABLE workspace_lineage (
      slot INTEGER PRIMARY KEY CHECK (slot = 1),
      workspace_id TEXT NOT NULL UNIQUE,
      generation TEXT NOT NULL
    ) STRICT;
    CREATE TABLE notebook_pending (
      slot INTEGER PRIMARY KEY REFERENCES workspace_lineage(slot),
      token TEXT NOT NULL CHECK (json_valid(token)),
      token_hash TEXT NOT NULL,
      committed_revision INTEGER
    ) STRICT;
    CREATE TABLE notebook_abandoned (
      workspace_id TEXT NOT NULL,
      generation TEXT NOT NULL,
      operation TEXT NOT NULL,
      PRIMARY KEY (workspace_id, generation, operation)
    ) STRICT;
  `);
  db.prepare('INSERT INTO workspace_lineage VALUES (1, ?, ?)').run(workspaceId, generation);
  cas(db, workspace, 0, initial);
}
function tx(db, body) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = body();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function load(db, name = workspace) {
  const row = db.prepare('SELECT revision, data FROM documents WHERE name = ?').get(name);
  return row && { revision: row.revision, data: JSON.parse(row.data) };
}
function cas(db, name, revision, data) {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER ||
      !data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid_document');
  const next = revision + 1;
  const encoded = JSON.stringify(data);
  // Matches current Rust storage insert/update shape; refs below add the fence.
  const changed = revision === 0
    ? db.prepare('INSERT INTO documents VALUES (?, ?, ?) ON CONFLICT(name) DO NOTHING').run(name, next, encoded)
    : db.prepare('UPDATE documents SET revision=?, data=? WHERE name=? AND revision=?').run(next, encoded, name, revision);
  if (changed.changes !== 1) throw new Error('revision_conflict');
  return next;
}
const lineage = (db) => db.prepare('SELECT workspace_id, generation FROM workspace_lineage WHERE slot=1').get();
const pending = (db) => db.prepare('SELECT token, token_hash, committed_revision FROM notebook_pending WHERE slot=1').get();
const tokenMatches = (row, token) => row && row.token_hash === digest(token) && digest(JSON.parse(row.token)) === row.token_hash;
function requireLineage(db, binding) {
  const current = lineage(db);
  if (current.workspace_id !== binding.workspaceId || current.generation !== binding.generation) {
    throw new Error('stale_generation');
  }
}
function prepare(db, operationId) {
  const current = lineage(db);
  const baseline = load(db);
  return {
    version: 1,
    binding: { workspaceId: current.workspace_id, generation: current.generation },
    operationId,
    expectedRevision: baseline.revision,
    baselineHash: digest(baseline.data),
    noteHash: digest(noteFor(operationId)),
    destination: { subjectId: 'subject-1', unitId: 'unit-1', chapterId: 'chapter-1' },
  };
}
function requireBaseline(db, token) {
  const baseline = load(db);
  if (baseline.revision !== token.expectedRevision || digest(baseline.data) !== token.baselineHash ||
      baseline.data.notes.some((entry) => entry.id === noteFor(token.operationId).id)) {
    throw new Error('baseline_conflict');
  }
  return baseline;
}
function abandoned(db, token) {
  return db.prepare('SELECT 1 FROM notebook_abandoned WHERE workspace_id=? AND generation=? AND operation=?')
    .get(token.binding.workspaceId, token.binding.generation, token.operationId) !== undefined;
}
function guardOrdinary(db, binding, name) {
  if (name === workspace) {
    requireLineage(db, binding);
    if (pending(db)) throw new Error('notebook_reconciliation_pending');
  } else if (name !== 'assistant_usage' && name !== 'assistant_history') {
    throw new Error('invalid_document');
  }
}
function ordinary(db, name, revision, data, binding) {
  return tx(db, () => {
    guardOrdinary(db, binding, name);
    return cas(db, name, revision, data);
  });
}
function arm(db, token) {
  return tx(db, () => {
    requireLineage(db, token.binding);
    if (abandoned(db, token)) throw new Error('attempt_abandoned');
    const existing = pending(db);
    if (existing && !tokenMatches(existing, token)) throw new Error('pending_conflict');
    if (!existing) {
      requireBaseline(db, token);
      db.prepare('INSERT INTO notebook_pending VALUES (1, ?, ?, NULL)').run(JSON.stringify(token), digest(token));
    }
  });
}
function applyExactUnderTransaction(db, token, note) {
  requireLineage(db, token.binding);
  if (abandoned(db, token)) throw new Error('attempt_abandoned');
  const row = pending(db);
  if (!tokenMatches(row, token)) throw new Error('pending_conflict');
  if (row.committed_revision !== null) throw new Error('already_committed');
  const baseline = requireBaseline(db, token);
  const { subjectId, unitId, chapterId } = token.destination;
  const subject = baseline.data.subjects.find((entry) => entry.id === subjectId && !entry.archived);
  if (digest(note) !== token.noteHash || note.id !== noteFor(token.operationId).id ||
      note.subjectId !== subjectId || note.syllabusLinks.chapterIds.length !== 1 ||
      note.syllabusLinks.chapterIds[0] !== chapterId ||
      !subject?.units.some((entry) => entry.id === unitId && !entry.archived) ||
      !subject?.chapters.some((entry) => entry.id === chapterId && entry.unitId === unitId && !entry.archived)) {
    throw new Error('unverified_note');
  }
  const revision = cas(db, workspace, baseline.revision, { ...baseline.data, notes: [...baseline.data.notes, note] });
  assert.equal(db.prepare('UPDATE notebook_pending SET committed_revision=? WHERE slot=1 AND token_hash=?')
    .run(revision, digest(token)).changes, 1);
  return revision;
}
function importExact(db, token, note) {
  return tx(db, () => applyExactUnderTransaction(db, token, note));
}
function abandon(db, expected) {
  return tx(db, () => {
    requireLineage(db, expected.binding);
    const row = pending(db);
    if (!tokenMatches(row, expected)) throw new Error('stale_recovery_attempt');
    if (row.committed_revision !== null) throw new Error('already_committed');
    requireBaseline(db, expected);
    db.prepare('INSERT INTO notebook_abandoned VALUES (?, ?, ?)')
      .run(expected.binding.workspaceId, expected.binding.generation, expected.operationId);
    assert.equal(db.prepare('DELETE FROM notebook_pending WHERE slot=1 AND token_hash=?').run(digest(expected)).changes, 1);
  });
}
function finishVerifiedMerge(db, expected, appliedRevision) {
  // Native storage cannot verify a React merge; the owning adapter must ACK
  // only after its future ordinary-save snapshot includes the verified note.
  return tx(db, () => {
    requireLineage(db, expected.binding);
    const row = pending(db);
    if (!tokenMatches(row, expected)) throw new Error('stale_recovery_attempt');
    const snapshot = load(db);
    const noteId = noteFor(expected.operationId).id;
    const notes = snapshot.data.notes.filter((note) => note.id === noteId);
    if (row.committed_revision !== expected.expectedRevision + 1 ||
        appliedRevision !== row.committed_revision || snapshot.revision !== appliedRevision ||
        notes.length !== 1 || digest(notes[0]) !== expected.noteHash ||
        digest({ ...snapshot.data, notes: snapshot.data.notes.filter((note) => note.id !== noteId) }) !== expected.baselineHash) {
      throw new Error('merge_not_verified');
    }
    assert.equal(db.prepare('DELETE FROM notebook_pending WHERE slot=1 AND token_hash=?')
      .run(digest(expected)).changes, 1);
  });
}
function replaceWorkspace(db, binding, expectedRevision, nextGeneration, data) {
  return tx(db, () => {
    guardOrdinary(db, binding, workspace);
    const next = cas(db, workspace, expectedRevision, data);
    db.prepare('UPDATE workspace_lineage SET generation=? WHERE slot=1').run(nextGeneration);
    return next;
  });
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'notebook-native-fence-'));
  const path = join(dir, 'reference.sqlite');
  const first = open(path);
  migrate(first);
  const second = open(path);
  t.after(() => {
    first.close();
    second.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { path, first, second };
}

if (process.argv[2] === '--reference-crash-child') {
  const [, , , path, point] = process.argv;
  const db = open(path);
  const token = prepare(db, 'interrupted-operation');
  arm(db, token);
  if (point === 'commit-without-ack') importExact(db, token, noteFor(token.operationId));
  if (point === 'exit-in-transaction') {
    db.exec('BEGIN IMMEDIATE');
    applyExactUnderTransaction(db, token, noteFor(token.operationId));
  }
  // Intentional no close, no cleanup, and (for one case) no COMMIT.
  process.exit(49);
} else {
  test('an armed workspace blocks another connection, while history and usage keep their own CAS', (t) => {
    const { first, second } = fixture(t);
    const token = prepare(first, 'operation-a');
    arm(first, token);
    assert.ok(pending(second));
    assert.throws(() => ordinary(second, workspace, 1, { ...initial, tasks: [] }, token.binding),
      /notebook_reconciliation_pending/);
    assert.throws(() => replaceWorkspace(second, token.binding, 1, 'generation-new', initial),
      /notebook_reconciliation_pending/);
    assert.equal(ordinary(second, 'assistant_history', 0, { conversations: [] }), 1);
    assert.equal(ordinary(first, 'assistant_usage', 0, { usage: 1 }), 1);
    assert.throws(() => ordinary(first, 'assistant_usage', 0, { usage: 2 }), /revision_conflict/);
    assert.equal(ordinary(second, 'assistant_usage', 1, { usage: 2 }), 2);
    assert.deepEqual(load(first, 'assistant_history'), { revision: 1, data: { conversations: [] } });
    assert.deepEqual(load(first, 'assistant_usage'), { revision: 2, data: { usage: 2 } });
    assert.deepEqual(load(second), { revision: 1, data: initial });
  });

  test('a pending check and an ordinary revision CAS cannot interleave across connections', (t) => {
    const { first, second } = fixture(t);
    const token = prepare(first, 'operation-a');
    tx(second, () => {
      guardOrdinary(second, token.binding, workspace);
      assert.throws(() => arm(first, token), /locked/);
      cas(second, workspace, 1, { ...initial, tasks: [{ id: 'task-1', done: true }] });
    });
    assert.throws(() => arm(first, token), /baseline_conflict/);
    assert.equal(pending(second), undefined);
    assert.equal(load(second).data.tasks[0].done, true);
  });

  test('abandon and tombstone deny a possibly late CAS, even with a still-identical revision and snapshot', (t) => {
    const { first, second } = fixture(t);
    const token = prepare(first, 'operation-a');
    arm(first, token);
    const delayedNativeSave = () => importExact(first, token, noteFor(token.operationId));
    abandon(second, token);
    assert.equal(pending(first), undefined);
    assert.equal(abandoned(first, token), true);
    assert.throws(delayedNativeSave, /attempt_abandoned/);
    assert.throws(() => arm(first, token), /attempt_abandoned/);
    assert.deepEqual(load(first), { revision: 1, data: initial });
    assert.equal(ordinary(second, workspace, 1, { ...initial, heldEdit: true }, token.binding), 2);
  });

  test('native import wins only if its token is still live, and committed pending still fences ordinary saves', (t) => {
    const { first, second } = fixture(t);
    const token = prepare(first, 'operation-a');
    const note = noteFor(token.operationId);
    arm(first, token);
    assert.throws(() => importExact(first, token, { ...note, content: 'different' }), /unverified_note/);
    assert.equal(importExact(first, token, note), 2);
    assert.throws(() => abandon(second, token), /already_committed/);
    assert.throws(() => importExact(second, token, note), /already_committed/);
    assert.throws(() => ordinary(second, workspace, 2, initial, token.binding),
      /notebook_reconciliation_pending/);
    assert.deepEqual(load(second), { revision: 2, data: { ...initial, notes: [note] } });
    assert.equal(pending(second).committed_revision, 2);
    const wrong = { ...token, operationId: 'unrelated' };
    assert.throws(() => finishVerifiedMerge(second, wrong, 2), /stale_recovery_attempt/);
    assert.throws(() => finishVerifiedMerge(second, token, 1), /merge_not_verified/);
    assert.equal(pending(second).committed_revision, 2);
    const durablyVerified = load(second);
    finishVerifiedMerge(second, token, durablyVerified.revision);
    assert.equal(pending(first), undefined);
    assert.throws(() => ordinary(first, workspace, 1, initial, token.binding), /revision_conflict/);
    assert.equal(ordinary(second, workspace, 2, { ...durablyVerified.data, heldEdit: true }, token.binding), 3);
    assert.deepEqual(load(first).data.notes, [note]);
    assert.equal(load(first).data.heldEdit, true);
  });

  test('stale exact markers cannot clear or use the replacement marker; stale generation cannot write after replace', (t) => {
    const { first, second } = fixture(t);
    const a = prepare(first, 'operation-a');
    const b = prepare(second, 'operation-b');
    arm(first, a);
    assert.throws(() => arm(second, b), /pending_conflict/);
    abandon(first, a);
    arm(second, b);
    const unchanged = pending(first);
    assert.throws(() => abandon(first, a), /stale_recovery_attempt/);
    assert.throws(() => importExact(first, a, noteFor(a.operationId)), /attempt_abandoned/);
    assert.deepEqual(pending(first), unchanged);
    assert.equal(abandoned(first, b), false);
    abandon(second, b);
    const oldDialog = prepare(first, 'operation-c');
    const nextGeneration = 'synthetic-generation-2';
    replaceWorkspace(second, oldDialog.binding, 1, nextGeneration, initial);
    assert.throws(() => arm(first, oldDialog), /stale_generation/);
    assert.throws(() => abandon(first, oldDialog), /stale_generation/);
    assert.throws(() => importExact(first, oldDialog, noteFor(oldDialog.operationId)), /stale_generation/);
    // Even if a stale client guesses the NEW revision, the old generation fails.
    assert.throws(() => ordinary(first, workspace, 2, { ...initial, incorrect: true }, oldDialog.binding),
      /stale_generation/);
    assert.equal(lineage(first).generation, nextGeneration);
    assert.deepEqual(load(first), { revision: 2, data: initial });
  });

  for (const point of ['after-marker', 'exit-in-transaction', 'commit-without-ack']) {
    test(`abrupt process exit / reopen: ${point}`, (t) => {
      const { path, second } = fixture(t);
      const result = spawnSync(process.execPath, [__filename, '--reference-crash-child', path, point],
        { encoding: 'utf8', timeout: 10_000 });
      assert.equal(result.status, 49, result.error?.message ?? result.stderr);
      const restarted = open(path);
      try {
        const row = pending(restarted);
        assert.ok(row);
        assert.doesNotMatch(row.token, /Fixture note|Synthetic Markdown/);
        const token = JSON.parse(row.token);
        assert.deepEqual(token.binding, { workspaceId, generation });
        const stored = load(restarted);
        assert.throws(() => ordinary(second, workspace, stored.revision, initial, token.binding),
          /notebook_reconciliation_pending/);
        if (point === 'commit-without-ack') {
          assert.equal(row.committed_revision, 2);
          assert.equal(stored.revision, 2);
          assert.equal(stored.data.notes.length, 1);
          assert.equal(digest(stored.data.notes[0]), token.noteHash);
          assert.equal(digest({ ...stored.data, notes: [] }), token.baselineHash);
          assert.throws(() => abandon(second, token), /already_committed/);
        } else {
          assert.equal(row.committed_revision, null);
          assert.deepEqual(stored, { revision: 1, data: initial });
          abandon(second, token);
          assert.throws(() => importExact(restarted, token, noteFor(token.operationId)), /attempt_abandoned/);
        }
      } finally {
        restarted.close();
      }
    });
  }
}
