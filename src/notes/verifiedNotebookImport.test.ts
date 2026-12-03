import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { snapshotWriter, type StoredSnapshot } from '../desktop/storage';
import type { NoteItem, Subject } from '../types/studyflow';
import {
  commitNotebookImport,
  NotebookSaveFence,
  prepareNotebookImport,
  reconcilePendingNotebookImport,
  type NotebookImportAttempt,
  type NotebookImportDraft,
  type NotebookImportJournal,
  type NotebookImportPort,
} from './verifiedNotebookImport';

type FixtureSnapshot = { subjects: Subject[]; notes: NoteItem[]; unrelated: string[] };

const binding = { workspaceId: 'synthetic-notebook-workspace', generation: 'fixture-generation-one' };
const operation = '561ccc44-9e54-4939-a1e5-3db2fcb70603';
const draft: NotebookImportDraft = {
  title: 'තාප රසායනය · Energetics',
  content: '# දහනය\n\nප්‍රොපේන්: −2219.9 kJ mol⁻¹.\n',
  destination: { subjectId: 'chemistry', unitId: 'energetics', chapterId: 'propane-combustion' },
};

function snapshot(): FixtureSnapshot {
  return {
    notes: [],
    unrelated: ['original unrelated workspace data'],
    subjects: [{
      id: 'chemistry', code: 'AL', name: 'රසායන විද්‍යාව', instructor: '', color: '#000',
      icon: 'flask', totalHours: 0, weeklyTargetHours: 1, lastStudied: '',
      nextExamDate: '', nextExamTitle: '', currentGrade: '', targetGrade: '',
      units: [{ id: 'energetics', title: 'Energetics' }, { id: 'other-unit', title: 'Energetics' }],
      chapters: [
        { id: 'propane-combustion', title: 'දහනය', unitId: 'energetics', topics: [] },
        { id: 'same-name-chapter', title: 'දහනය', unitId: 'other-unit', topics: [] },
      ],
    }],
  };
}

function fixture(t: TestContext, initial = snapshot()) {
  const dir = mkdtempSync(join(tmpdir(), 'studyflow-notebook-contract-'));
  const path = join(dir, 'workspace.sqlite');
  const db = new DatabaseSync(path);
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE workspace (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, snapshot TEXT NOT NULL);
    CREATE TABLE notebook_pending (workspace_id TEXT PRIMARY KEY, token TEXT NOT NULL);
    CREATE TABLE notebook_abandoned (
      workspace_id TEXT NOT NULL, operation_id TEXT NOT NULL, token TEXT NOT NULL,
      PRIMARY KEY (workspace_id, operation_id)
    );
  `);
  db.prepare('INSERT INTO workspace VALUES (1, 7, ?)').run(JSON.stringify(initial));
  let journalFault:
    'ok' | 'write_rejected' | 'write_no_op' | 'write_lost_ack' | 'read_unavailable' |
    'clear_rejected' | 'clear_no_op' | 'clear_lost_ack' = 'ok';
  let journalWrites = 0;
  const queues = new Map<string, Promise<void>>();
  const serialized = (attempt: NotebookImportAttempt) => JSON.stringify(attempt);
  const journalRead = (workspaceId: string, connection = db): string | null => {
    const row = connection.prepare('SELECT token FROM notebook_pending WHERE workspace_id=?').get(workspaceId);
    return row ? String(row.token) : null;
  };
  function abandonedToken(attempt: NotebookImportAttempt): string | null {
    const row = db.prepare('SELECT token FROM notebook_abandoned WHERE workspace_id=? AND operation_id=?')
      .get(attempt.binding.workspaceId, attempt.operationId);
    return row ? String(row.token) : null;
  }
  const journal: NotebookImportJournal = {
    exclusive: (workspaceId, work) => {
      const result = (queues.get(workspaceId) ?? Promise.resolve()).then(work);
      queues.set(workspaceId, result.then(() => {}, () => {}));
      return result;
    },
    async read(workspaceId) {
      if (journalFault === 'read_unavailable') throw new Error('synthetic journal read failure');
      const row = journalRead(workspaceId);
      return row === null ? null : JSON.parse(row);
    },
    async putIfAbsentOrEqual(attempt) {
      if (journalFault === 'write_rejected') throw new Error('synthetic journal persistence failure');
      if (abandonedToken(attempt) !== null) return false;
      if (journalFault === 'write_no_op') return true;
      const { workspaceId } = attempt.binding;
      const token = serialized(attempt);
      const present = journalRead(workspaceId);
      if (present !== null) return present === token;
      const result = db.prepare('INSERT OR IGNORE INTO notebook_pending VALUES (?, ?)').run(workspaceId, token);
      journalWrites += Number(result.changes);
      if (journalFault === 'write_lost_ack') throw new Error('synthetic marker written, ACK lost');
      return result.changes === 1;
    },
    async clearIfEqualOrAbsent(attempt) {
      if (journalFault === 'clear_rejected') throw new Error('synthetic journal clear failure');
      if (journalFault === 'clear_no_op') return true;
      const { workspaceId } = attempt.binding;
      const result = db.prepare('DELETE FROM notebook_pending WHERE workspace_id=? AND token=?')
        .run(workspaceId, serialized(attempt));
      journalWrites += Number(result.changes);
      if (journalFault === 'clear_lost_ack' && result.changes) throw new Error('synthetic marker cleared, ACK lost');
      return journalRead(workspaceId) === null;
    },
    async abandonIfEqualOrAbsent(attempt) {
      if (journalFault === 'clear_rejected') throw new Error('synthetic abandon failure');
      if (journalFault === 'clear_no_op') return true;
      const { workspaceId } = attempt.binding;
      const token = serialized(attempt);
      db.exec('BEGIN IMMEDIATE');
      try {
        const pending = journalRead(workspaceId);
        const abandoned = abandonedToken(attempt);
        if ((pending !== null && pending !== token) || (abandoned !== null && abandoned !== token)) {
          db.exec('ROLLBACK');
          return false;
        }
        const write = db.prepare('INSERT OR IGNORE INTO notebook_abandoned VALUES (?,?,?)')
          .run(workspaceId, attempt.operationId, token);
        const clear = db.prepare('DELETE FROM notebook_pending WHERE workspace_id=? AND token=?')
          .run(workspaceId, token);
        db.exec('COMMIT');
        journalWrites += Number(write.changes) + Number(clear.changes);
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      if (journalFault === 'clear_lost_ack') throw new Error('synthetic abandon committed, ACK lost');
      return true;
    },
    async wasAbandoned(attempt) {
      if (journalFault === 'read_unavailable') throw new Error('synthetic journal read failure');
      const abandoned = abandonedToken(attempt);
      if (abandoned !== null && abandoned !== serialized(attempt)) throw new Error('foreign abandoned operation token');
      return abandoned !== null;
    },
  };
  function read(connection = db): StoredSnapshot<FixtureSnapshot> {
    const row = connection.prepare('SELECT * FROM workspace WHERE id=1').get()!;
    return { data: JSON.parse(String(row.snapshot)), revision: Number(row.revision) };
  }
  let writes = 0;
  let mode: 'ok' | 'lost_ack' | 'reject' | 'no_op' | 'mutated_chapter' = 'ok';
  const load = async () => read();
  const save = async (_: string, expected: number, state: FixtureSnapshot) => {
    const incoming = state.notes.filter((item) => !read().data.notes.some(({ id }) => id === item.id));
    for (const note of incoming) {
      if (!note.id.startsWith('notebook-import-')) continue;
      const message = journalRead(binding.workspaceId);
      assert.ok(message, 'exact note CAS must observe a durable pending marker');
      assert.equal(JSON.parse(message).operationId, note.id.replace('notebook-import-', ''));
      assert.doesNotMatch(message, /2219|තාප රසායනය/);
    }
    if (mode === 'reject') throw new Error('synthetic failure before SQLite commit');
    if (mode === 'no_op') return expected + 1;
    const current = mode === 'mutated_chapter' ? {
      ...state,
      notes: state.notes.map((note) => ({ ...note, syllabusLinks: { chapterIds: ['same-name-chapter'] } })),
    } : state;
    const next = expected + 1;
    // Single conditional UPDATE transaction models the native revision guard.
    const result = db.prepare('UPDATE workspace SET snapshot=?, revision=? WHERE id=1 AND revision=?')
      .run(JSON.stringify(current), next, expected);
    if (result.changes !== 1) throw new Error('workspace revision conflict');
    writes++;
    if (mode === 'lost_ack') {
      mode = 'ok';
      throw new Error('synthetic lost acknowledgement after SQLite commit');
    }
    return next;
  };
  function newPort(recoveredAttempt?: NotebookImportAttempt) {
    const opened = read();
    const writer = snapshotWriter<FixtureSnapshot>('workspace', opened.revision, { load, save });
    const saveFence = new NotebookSaveFence(recoveredAttempt);
    let localSnapshot = opened.data;
    let live = binding;
    let dirty = false;
    const delivered: Array<{ note: NoteItem; revision: number }> = [];
    let queue: Promise<unknown> = Promise.resolve();
    const port: NotebookImportPort<FixtureSnapshot> = {
      writer,
      saveFence,
      journal,
      isCurrent: (scope) => scope.workspaceId === live.workspaceId && scope.generation === live.generation,
      ordinaryIsDirty: () => dirty,
      exclusive: (run) => {
        const next = queue.then(run, run);
        queue = next;
        return next;
      },
      applyVerified: ({ note, revision }) => {
        if (!localSnapshot.notes.some(({ id }) => id === note.id)) {
          localSnapshot = { ...localSnapshot, notes: [note, ...localSnapshot.notes] };
        }
        delivered.push({ note, revision });
        return true;
      },
    };
    async function flushOrdinary(): Promise<boolean> {
      if (!saveFence.allowsOrdinaryWrite()) return false;
      if (!dirty) return true;
      await writer.save(localSnapshot);
      dirty = false;
      return true;
    }
    return {
      port, delivered, writer, saveFence, flushOrdinary,
      async attemptOrdinaryEdit(value: string) {
        localSnapshot = { ...localSnapshot, unrelated: [...localSnapshot.unrelated, value] };
        dirty = true;
        return flushOrdinary();
      },
      setDirty(value: boolean) { dirty = value; },
      replaceGeneration() { live = { ...live, generation: 'fixture-generation-two' }; },
    };
  }
  return {
    newPort, read, path, save, journal, journalRead,
    journalWrites: () => journalWrites,
    setJournalFault(value: typeof journalFault) { journalFault = value; },
    writes: () => writes,
    setMode(value: typeof mode) { mode = value; },
  };
}

async function prepare(port: NotebookImportPort<FixtureSnapshot>): Promise<NotebookImportAttempt> {
  const result = await prepareNotebookImport(port, binding, operation, draft);
  if (!result.ok) assert.fail(JSON.stringify(result));
  return result.attempt;
}

test('preparation is read-only and its restart token stores no title or content', async (t) => {
  const f = fixture(t);
  const { port, delivered } = f.newPort();
  const attempt = await prepare(port);
  assert.equal(f.writes(), 0);
  assert.deepEqual(f.read().data.notes, []);
  assert.deepEqual(delivered, []);
  assert.doesNotMatch(JSON.stringify(attempt), /2219|තාප රසායනය/);
});

test('double confirmation writes once; fresh SQLite connection and adapter recover the exact Sinhala note and chapter', async (t) => {
  const f = fixture(t);
  const { port } = f.newPort();
  const attempt = await prepare(port);
  const [one, two] = await Promise.all([
    commitNotebookImport(port, attempt, draft),
    commitNotebookImport(port, attempt, draft),
  ]);
  assert.equal(one.ok, true, JSON.stringify(one));
  assert.equal(two.ok, true, JSON.stringify(two));
  assert.equal(one.ok && one.recovered, false);
  assert.equal(two.ok && two.recovered, true);
  assert.equal(f.writes(), 1);
  const freshDb = new DatabaseSync(f.path, { readOnly: true });
  try {
    const state = f.read(freshDb);
    assert.equal(state.revision, 8);
    assert.equal(state.data.notes.length, 1);
    const [saved] = state.data.notes;
    assert.equal(saved.title, draft.title);
    assert.equal(saved.content, draft.content);
    assert.equal(saved.subjectId, draft.destination.subjectId);
    assert.deepEqual(saved.syllabusLinks?.chapterIds, [draft.destination.chapterId]);
    assert.equal(state.data.subjects[0].chapters.find(({ id }) => id === saved.syllabusLinks!.chapterIds![0])?.unitId, draft.destination.unitId);
    assert.deepEqual(state.data.unrelated, snapshot().unrelated);
  } finally { freshDb.close(); }
  const reopened = f.newPort();
  const result = await commitNotebookImport(reopened.port, JSON.parse(JSON.stringify(attempt)), draft);
  assert.equal(result.ok && result.recovered, true);
  assert.equal(f.writes(), 1);
});

test('attempt reuse with different content is rejected before a durable write', async (t) => {
  const f = fixture(t);
  const { port } = f.newPort();
  const attempt = await prepare(port);
  assert.deepEqual(await commitNotebookImport(port, attempt, { ...draft, content: 'another file with same title' }), {
    ok: false, reason: 'invalid_input',
  });
  assert.equal(f.writes(), 0);
});

test('lost commit ACK is resolved by stored note and revision adoption, not a second save', async (t) => {
  const f = fixture(t);
  const { port, writer } = f.newPort();
  const attempt = await prepare(port);
  f.setMode('lost_ack');
  const result = await commitNotebookImport(port, attempt, draft);
  assert.equal(result.ok && result.recovered, true, JSON.stringify(result));
  assert.equal(writer.getRevision(), 8);
  assert.equal(f.writes(), 1);
});

test('pre-commit rejection can retry explicitly on an unchanged durable baseline', async (t) => {
  const f = fixture(t);
  const { port, delivered } = f.newPort();
  const attempt = await prepare(port);
  f.setMode('reject');
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.deepEqual(delivered, []);
  assert.equal(f.writes(), 0);
  f.setMode('ok');
  assert.equal((await commitNotebookImport(port, attempt, draft)).ok, true);
  assert.equal(f.writes(), 1);
});

test('a fulfilled promise without a durable write never reports success', async (t) => {
  const f = fixture(t);
  const { port, delivered } = f.newPort();
  const attempt = await prepare(port);
  f.setMode('no_op');
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.deepEqual(delivered, []);
  assert.equal(f.writes(), 0);
  assert.equal(f.read().revision, 7);
});

test('incorrect stored chapter blocks the receipt even with a fulfilled write promise', async (t) => {
  const f = fixture(t);
  const { port, delivered } = f.newPort();
  const attempt = await prepare(port);
  f.setMode('mutated_chapter');
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.deepEqual(delivered, []);
  assert.equal(f.writes(), 1);
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.equal(f.writes(), 1);
});

test('same chapter name does not excuse missing, archived or moved selected chapter IDs', async (t) => {
  const initial = snapshot();
  initial.subjects[0].chapters[0].unitId = 'other-unit';
  const f = fixture(t, initial);
  const { port } = f.newPort();
  assert.deepEqual(await prepareNotebookImport(port, binding, operation, draft), { ok: false, reason: 'invalid_destination' });
  assert.equal(f.writes(), 0);
});

test('ordinary unsaved edits are not displaced by an exact import', async (t) => {
  const f = fixture(t);
  const instance = f.newPort();
  const attempt = await prepare(instance.port);
  instance.setDirty(true);
  assert.deepEqual(await commitNotebookImport(instance.port, attempt, draft), { ok: false, reason: 'ordinary_save_pending' });
  assert.equal(f.writes(), 0);
  instance.setDirty(false);
  const saved = f.read();
  await instance.writer.save({ ...saved.data, unrelated: ['preserve this ordinary edit'] });
  assert.deepEqual(await commitNotebookImport(instance.port, attempt, draft), { ok: false, reason: 'conflict' });
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.read().data.unrelated, ['preserve this ordinary edit']);
});

test('workspace generation is rechecked after asynchronous inspection and before dispatch', async (t) => {
  const f = fixture(t);
  const instance = f.newPort();
  const attempt = await prepare(instance.port);
  const writer = instance.port.writer;
  const guarded: NotebookImportPort<FixtureSnapshot> = {
    ...instance.port,
    writer: { ...writer, async inspect() { const row = await writer.inspect(); instance.replaceGeneration(); return row; } },
  };
  assert.deepEqual(await commitNotebookImport(guarded, attempt, draft), { ok: false, reason: 'stale_workspace' });
  assert.equal(f.writes(), 0);
});

test('second independent writer changing the baseline blocks overwrite at the CAS boundary', async (t) => {
  const f = fixture(t);
  const { port, writer } = f.newPort();
  const other = f.newPort();
  const attempt = await prepare(port);
  const racing: NotebookImportPort<FixtureSnapshot> = {
    ...port,
    writer: {
      ...writer,
      async saveExact(next) {
        await other.writer.save({ ...f.read().data, unrelated: ['edit from another writer'] });
        return writer.saveExact(next);
      },
    },
  };
  assert.deepEqual(await commitNotebookImport(racing, attempt, draft), { ok: false, reason: 'conflict', ordinaryWritesBlocked: true });
  assert.equal(f.writes(), 1);
  assert.deepEqual(f.read().data.unrelated, ['edit from another writer']);
  assert.deepEqual(f.read().data.notes, []);
});

test('retry cannot resurrect a note deleted after a verified save', async (t) => {
  const f = fixture(t);
  const { port, writer } = f.newPort();
  const attempt = await prepare(port);
  assert.equal((await commitNotebookImport(port, attempt, draft)).ok, true);
  await writer.save({ ...f.read().data, notes: [] });
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'conflict' });
  assert.equal(f.writes(), 2);
  assert.deepEqual(f.read().data.notes, []);
});

test('failed host merge may be recovered without writing again', async (t) => {
  const f = fixture(t);
  const { port } = f.newPort();
  const attempt = await prepare(port);
  const failMerge = { ...port, applyVerified() { throw new Error('synthetic adapter merge failure'); } };
  assert.deepEqual(await commitNotebookImport(failMerge, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.equal(f.writes(), 1);
  const recovered = await commitNotebookImport(port, attempt, draft);
  assert.equal(recovered.ok && recovered.recovered, true);
  assert.equal(f.writes(), 1);
});

test('two independent adapters recovering the same operation never create a duplicate', async (t) => {
  const f = fixture(t);
  const first = f.newPort();
  const second = f.newPort();
  const attempt = await prepare(first.port);
  const [a, b] = await Promise.all([
    commitNotebookImport(first.port, attempt, draft),
    commitNotebookImport(second.port, JSON.parse(JSON.stringify(attempt)), draft),
  ]);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(f.writes(), 1);
  assert.equal(f.read().data.notes.length, 1);
  assert.equal(first.writer.getRevision(), 8);
  assert.equal(second.writer.getRevision(), 8);
});

test('a lost read-back resolves only after reopening and checking persisted identity', async (t) => {
  const f = fixture(t);
  const { port, writer, delivered } = f.newPort();
  const attempt = await prepare(port);
  let inspection = 0;
  const droppingReadback: NotebookImportPort<FixtureSnapshot> = {
    ...port,
    writer: {
      ...writer,
      async inspect() {
        if (++inspection === 2) throw new Error('synthetic read-back interruption');
        return writer.inspect();
      },
    },
  };
  assert.deepEqual(await commitNotebookImport(droppingReadback, attempt, draft), { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.deepEqual(delivered, []);
  assert.equal(f.writes(), 1);
  const reopened = f.newPort();
  assert.equal(reopened.saveFence.allowsOrdinaryWrite(), false, 'startup is fail-closed before reading the journal');
  assert.equal(f.journalRead(binding.workspaceId) !== null, true);
  const recovery = await reconcilePendingNotebookImport(reopened.port, binding);
  assert.equal(recovery.ok && recovery.status, 'verified');
  assert.equal(f.writes(), 1);
  assert.equal(f.journalRead(binding.workspaceId), null);
});

test('a replacement with the same baseline revision but different data is not a valid retry', async (t) => {
  const f = fixture(t);
  const { port } = f.newPort();
  const attempt = await prepare(port);
  const otherDb = new DatabaseSync(f.path);
  try {
    otherDb.prepare('UPDATE workspace SET snapshot=? WHERE id=1')
      .run(JSON.stringify({ ...snapshot(), unrelated: ['a replacing workspace'] }));
  } finally { otherDb.close(); }
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), { ok: false, reason: 'conflict' });
  assert.equal(f.writes(), 0);
  assert.deepEqual(f.read().data.unrelated, ['a replacing workspace']);
});

test('successful SQLite ACK plus failed inspect fences an attempted autosave and preserves that edit through reconciliation', async (t) => {
  const f = fixture(t);
  const instance = f.newPort();
  const { port, writer, delivered, saveFence } = instance;
  const attempt = await prepare(port);
  let inspection = 0;
  const droppingReadback: NotebookImportPort<FixtureSnapshot> = {
    ...port,
    writer: {
      ...writer,
      async inspect() {
        if (++inspection === 2) throw new Error('synthetic post-ACK inspection rejection');
        return writer.inspect();
      },
    },
  };
  const uncertain = await commitNotebookImport(droppingReadback, attempt, draft);
  assert.deepEqual(uncertain, { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  assert.equal(writer.getRevision(), 8, 'save ACK advanced the ordinary writer revision');
  assert.equal(f.read().revision, 8);
  assert.equal(f.read().data.notes.length, 1, 'exact import really committed');
  assert.deepEqual(delivered, [], 'React-facing adapter did not merge the note before failure');
  assert.equal(saveFence.allowsOrdinaryWrite(), false);

  const saved = await instance.attemptOrdinaryEdit('ordinary edit deferred while exact result was unknown');
  assert.equal(saved, false, 'host keeps the local edit but does not send its stale snapshot');
  assert.equal(f.writes(), 1);
  assert.equal(f.read().data.notes.length, 1, 'stale ordinary save did not overwrite the import');
  assert.equal(f.read().data.unrelated.length, 1, 'pending ordinary edit is still local');

  const freshAttempt = await prepareNotebookImport(port, binding, '7e1ed5af-ea32-476d-8828-ae6874ae4f0a', draft);
  assert.deepEqual(freshAttempt, { ok: false, reason: 'save_reconciliation_pending', ordinaryWritesBlocked: true });

  const recovered = await commitNotebookImport(port, attempt, draft);
  assert.equal(recovered.ok && recovered.recovered, true, JSON.stringify(recovered));
  assert.equal(saveFence.allowsOrdinaryWrite(), true, 'reopen the ordinary lane only after adapter merges the verified note');
  assert.equal(await instance.flushOrdinary(), true);
  const final = f.read();
  assert.equal(final.revision, 9);
  assert.equal(final.data.notes.length, 1);
  assert.equal(final.data.notes[0].content, draft.content);
  assert.deepEqual(final.data.notes[0].syllabusLinks?.chapterIds, [draft.destination.chapterId]);
  assert.deepEqual(final.data.unrelated, [
    'original unrelated workspace data',
    'ordinary edit deferred while exact result was unknown',
  ]);
});

test('negative host merge acknowledgement retains the fence and blocks ordinary save', async (t) => {
  const f = fixture(t);
  const instance = f.newPort();
  const attempt = await prepare(instance.port);
  const doesNotMerge = { ...instance.port, applyVerified: () => false };
  assert.deepEqual(await commitNotebookImport(doesNotMerge, attempt, draft), {
    ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true,
  });
  assert.equal(instance.writer.getRevision(), 8, 'the snapshot committed even though the merge failed');
  assert.equal(await instance.attemptOrdinaryEdit('held edit'), false);
  assert.equal(f.writes(), 1);
  assert.equal(f.read().data.notes.length, 1);
});

test('startup blocks saves until journal inspection; preview/cancel does not journal or write a note', async (t) => {
  const f = fixture(t);
  const boot = f.newPort();
  assert.equal(boot.saveFence.allowsOrdinaryWrite(), false);
  assert.deepEqual(await reconcilePendingNotebookImport(boot.port, binding), { ok: true, status: 'idle' });
  assert.equal(boot.saveFence.allowsOrdinaryWrite(), true);
  await prepare(boot.port);
  assert.equal(f.journalWrites(), 0);
  assert.equal(f.writes(), 0);
  assert.equal(f.journalRead(binding.workspaceId), null);
});

test('startup journal outage remains fail-closed without touching workspace storage', async (t) => {
  const f = fixture(t);
  const boot = f.newPort();
  f.setJournalFault('read_unavailable');
  assert.deepEqual(await reconcilePendingNotebookImport(boot.port, binding), {
    ok: false, reason: 'journal_unavailable', ordinaryWritesBlocked: true,
  });
  assert.equal(await boot.attemptOrdinaryEdit('held until journal returns'), false);
  assert.equal(f.writes(), 0);
  f.setJournalFault('ok');
  assert.deepEqual(await reconcilePendingNotebookImport(boot.port, binding), { ok: true, status: 'idle' });
  assert.equal(await boot.flushOrdinary(), true);
  assert.deepEqual(f.read().data.unrelated, ['original unrelated workspace data', 'held until journal returns']);
});

test('rejected or no-op marker persistence never dispatches an exact note write', async (t) => {
  for (const mode of ['write_rejected', 'write_no_op'] as const) {
    await t.test(mode, async (sub) => {
      const f = fixture(sub);
      const host = f.newPort();
      const attempt = await prepare(host.port);
      f.setJournalFault(mode);
      assert.deepEqual(await commitNotebookImport(host.port, attempt, draft), {
        ok: false, reason: mode === 'write_rejected' ? 'journal_unavailable' : 'journal_conflict',
        ordinaryWritesBlocked: true,
      });
      assert.equal(f.journalRead(binding.workspaceId), null);
      assert.equal(f.writes(), 0);
      f.setJournalFault('ok');
      assert.deepEqual(await reconcilePendingNotebookImport(host.port, binding, { abandonUnchanged: attempt }), {
        ok: true, status: 'abandoned',
      });
      assert.equal(host.saveFence.allowsOrdinaryWrite(), true);
      assert.equal(f.writes(), 0);
    });
  }
});

test('restart finds a committed marker after lost journal ACK, but does not import without the original file', async (t) => {
  const f = fixture(t);
  const { port } = f.newPort();
  const attempt = await prepare(port);
  f.setJournalFault('write_lost_ack');
  assert.deepEqual(await commitNotebookImport(port, attempt, draft), {
    ok: false, reason: 'journal_unavailable', ordinaryWritesBlocked: true,
  });
  assert.equal(f.writes(), 0);
  f.setJournalFault('ok');
  const freshConnection = new DatabaseSync(f.path, { readOnly: true });
  const marker = f.journalRead(binding.workspaceId, freshConnection);
  freshConnection.close();
  assert.ok(marker);
  assert.doesNotMatch(marker, /තාප|දහනය|2219/);
  const reopened = f.newPort();
  assert.deepEqual(await reconcilePendingNotebookImport(reopened.port, binding), {
    ok: false, reason: 'save_reconciliation_pending', ordinaryWritesBlocked: true,
  });
  assert.deepEqual(reopened.saveFence.current(), attempt);
  assert.equal(f.writes(), 0);
});

test('explicit abandon on clean durable baseline keeps held edits and permanently rejects stale confirm', async (t) => {
  const f = fixture(t);
  const host = f.newPort();
  const attempt = await prepare(host.port);
  f.setMode('reject');
  assert.deepEqual(await commitNotebookImport(host.port, attempt, draft), {
    ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true,
  });
  f.setMode('ok');
  const restarted = f.newPort();
  assert.deepEqual(await reconcilePendingNotebookImport(restarted.port, binding), {
    ok: false, reason: 'save_reconciliation_pending', ordinaryWritesBlocked: true,
  });
  assert.equal(await restarted.attemptOrdinaryEdit('ordinary edit held through abandon'), false);
  assert.deepEqual(await reconcilePendingNotebookImport(restarted.port, binding, { abandonUnchanged: attempt }), {
    ok: true, status: 'abandoned',
  });
  assert.equal(f.journalRead(binding.workspaceId), null);
  assert.equal(await f.journal.wasAbandoned(attempt), true);
  assert.equal(f.writes(), 0);

  const anotherStaleDialog = f.newPort();
  assert.deepEqual(await commitNotebookImport(anotherStaleDialog.port, attempt, draft), {
    ok: false, reason: 'attempt_abandoned',
  });
  assert.equal(anotherStaleDialog.saveFence.allowsOrdinaryWrite(), true);
  assert.equal(await restarted.flushOrdinary(), true);
  assert.deepEqual(f.read().data.notes, []);
  assert.deepEqual(f.read().data.unrelated, ['original unrelated workspace data', 'ordinary edit held through abandon']);
  assert.equal(f.writes(), 1);
});

test('an abandoned attempt’s stale recovery dialog cannot abandon a newer pending marker', async (t) => {
  const f = fixture(t);
  const host = f.newPort();
  const attempt = await prepare(host.port);
  f.setMode('reject');
  assert.equal((await commitNotebookImport(host.port, attempt, draft)).ok, false);
  const oldDialogToken = host.saveFence.current()!;
  assert.deepEqual(await reconcilePendingNotebookImport(host.port, binding, { abandonUnchanged: oldDialogToken }), {
    ok: true, status: 'abandoned',
  });

  const next = await prepareNotebookImport(host.port, binding, 'fixture-operation-two', draft);
  if (!next.ok) assert.fail(JSON.stringify(next));
  assert.equal((await commitNotebookImport(host.port, next.attempt, draft)).ok, false);
  const currentMarker = f.journalRead(binding.workspaceId);
  const markerWrites = f.journalWrites();
  assert.ok(currentMarker);
  assert.deepEqual(JSON.parse(currentMarker), next.attempt);
  assert.equal(attempt.expectedRevision, next.attempt.expectedRevision);
  assert.equal(attempt.baselineHash, next.attempt.baselineHash);

  const staleDialog = f.newPort();
  assert.deepEqual(await reconcilePendingNotebookImport(staleDialog.port, binding, {
    abandonUnchanged: oldDialogToken,
  }), { ok: false, reason: 'stale_recovery_attempt', ordinaryWritesBlocked: true });
  assert.equal(f.journalRead(binding.workspaceId), currentMarker);
  assert.equal(f.journalWrites(), markerWrites);
  assert.equal(await f.journal.wasAbandoned(next.attempt), false);
  assert.equal(staleDialog.saveFence.allowsOrdinaryWrite(), false);
  assert.equal(f.writes(), 0);
});

test('journal clear outage after verified SQLite write retains the fence and restart can reconcile without file', async (t) => {
  for (const mode of ['clear_rejected', 'clear_no_op', 'clear_lost_ack'] as const) {
    await t.test(mode, async (sub) => {
      const f = fixture(sub);
      const host = f.newPort();
      const attempt = await prepare(host.port);
      f.setJournalFault(mode);
      assert.deepEqual(await commitNotebookImport(host.port, attempt, draft), {
        ok: false, reason: mode === 'clear_no_op' ? 'journal_conflict' : 'journal_unavailable',
        ordinaryWritesBlocked: true,
      });
      assert.equal(f.writes(), 1);
      assert.equal(f.read().data.notes[0].content, draft.content);
      assert.equal(await host.attemptOrdinaryEdit('held'), false);
      f.setJournalFault('ok');
      if (mode === 'clear_lost_ack') {
        // The live adapter already merged the note before marker removal. If the
        // ACK is lost, retry verifies and unblocks without reissuing the CAS.
        const recovered = await reconcilePendingNotebookImport(host.port, binding);
        assert.equal(recovered.ok && recovered.status, 'verified');
        assert.equal(f.writes(), 1);
        assert.equal(await host.flushOrdinary(), true);
        assert.deepEqual(f.read().data.unrelated, ['original unrelated workspace data', 'held']);
      } else {
        const restarted = f.newPort();
        const recovered = await reconcilePendingNotebookImport(restarted.port, binding);
        assert.equal(recovered.ok && recovered.status, 'verified');
        assert.equal(restarted.saveFence.allowsOrdinaryWrite(), true);
        assert.equal(f.writes(), 1);
      }
      assert.equal(f.journalRead(binding.workspaceId), null);
      assert.equal(f.read().data.notes.length, 1);
    });
  }
});

test('abandon with an ambiguous journal ACK retains held edits until exact tombstone can be verified', async (t) => {
  const f = fixture(t);
  const host = f.newPort();
  const attempt = await prepare(host.port);
  f.setMode('reject');
  assert.equal((await commitNotebookImport(host.port, attempt, draft)).ok, false);
  f.setMode('ok');
  f.setJournalFault('clear_lost_ack');
  assert.deepEqual(await reconcilePendingNotebookImport(host.port, binding, { abandonUnchanged: attempt }), {
    ok: false, reason: 'journal_unavailable', ordinaryWritesBlocked: true,
  });
  assert.equal(await host.attemptOrdinaryEdit('held after lost rollback ACK'), false);
  assert.equal(f.writes(), 0);
  assert.equal(f.journalRead(binding.workspaceId), null);
  f.setJournalFault('ok');
  assert.deepEqual(await reconcilePendingNotebookImport(host.port, binding, { abandonUnchanged: attempt }), {
    ok: true, status: 'abandoned',
  });
  assert.equal(await f.journal.wasAbandoned(attempt), true);
  assert.equal(await host.flushOrdinary(), true);
  assert.deepEqual(f.read().data.notes, []);
  assert.deepEqual(f.read().data.unrelated, ['original unrelated workspace data', 'held after lost rollback ACK']);
});

test('foreign generation or changed durable baseline cannot be abandoned', async (t) => {
  const f = fixture(t);
  const host = f.newPort();
  const attempt = await prepare(host.port);
  f.setMode('reject');
  assert.equal((await commitNotebookImport(host.port, attempt, draft)).ok, false);
  f.setMode('ok');

  const wrongGeneration = f.newPort();
  wrongGeneration.replaceGeneration();
  assert.deepEqual(await reconcilePendingNotebookImport(wrongGeneration.port,
    { ...binding, generation: 'fixture-generation-two' }, { abandonUnchanged: attempt }), {
    ok: false, reason: 'journal_conflict', ordinaryWritesBlocked: true,
  });
  assert.equal(await wrongGeneration.attemptOrdinaryEdit('must not overwrite foreign generation'), false);
  assert.equal(f.writes(), 0);

  const disk = new DatabaseSync(f.path);
  try {
    disk.prepare('UPDATE workspace SET snapshot=?, revision=9 WHERE id=1')
      .run(JSON.stringify({ ...snapshot(), unrelated: ['externally replaced state'] }));
  } finally {
    disk.close();
  }
  const restarted = f.newPort();
  assert.deepEqual(await reconcilePendingNotebookImport(restarted.port, binding, { abandonUnchanged: attempt }), {
    ok: false, reason: 'conflict', ordinaryWritesBlocked: true,
  });
  assert.equal(f.journalRead(binding.workspaceId) !== null, true);
  assert.equal(await f.journal.wasAbandoned(attempt), false);
  assert.equal(await restarted.attemptOrdinaryEdit('must not overwrite replaced state'), false);
  assert.deepEqual(f.read().data.unrelated, ['externally replaced state']);
});

test('another adapter cannot abandon while journal owner still has a native CAS in flight', async (t) => {
  const f = fixture(t);
  const host = f.newPort();
  const attempt = await prepare(host.port);
  const other = f.newPort();
  let entered!: () => void;
  let proceed!: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const release = new Promise<void>((resolve) => { proceed = resolve; });
  let inspection = 0;
  const delayed: NotebookImportPort<FixtureSnapshot> = {
    ...host.port,
    writer: {
      ...host.writer,
      async saveExact(data) { entered(); await release; return host.writer.saveExact(data); },
      async inspect() {
        if (++inspection === 2) throw new Error('force restart recovery after write');
        return host.writer.inspect();
      },
    },
  };
  const saving = commitNotebookImport(delayed, attempt, draft);
  await waiting;
  assert.ok(f.journalRead(binding.workspaceId));
  const recovery = reconcilePendingNotebookImport(other.port, binding, { abandonUnchanged: attempt });
  assert.equal(f.writes(), 0);
  assert.equal(other.saveFence.allowsOrdinaryWrite(), false);
  proceed();
  assert.deepEqual(await saving, { ok: false, reason: 'save_unverified', ordinaryWritesBlocked: true });
  const outcome = await recovery;
  assert.equal(outcome.ok && outcome.status, 'verified');
  assert.equal(await f.journal.wasAbandoned(attempt), false);
  assert.equal(f.writes(), 1);
});
