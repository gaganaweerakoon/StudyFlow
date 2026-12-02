import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import {
  PDF_NOTE_INSTRUCTION_MAX_BYTES,
  PDF_NOTE_JOURNAL_CONTENT_MAX,
  PDF_NOTE_JOURNAL_MAX,
  PDF_NOTE_SCHEMA_VERSION,
  PDF_NOTE_TOMBSTONE_MAX,
  addTombstone,
  attachmentFingerprintsMatch,
  attachmentsMatchFingerprints,
  badgesMatchLiveAttachments,
  buildAttachmentFingerprints,
  buildIsolatedPdfNoteClientContext,
  buildIsolatedPdfNoteContext,
  buildIsolatedPdfNotePreferences,
  buildLocalPdfNoteTitle,
  canonicalJson,
  canonicalJsonSha256,
  computeAccountScope,
  computeDeterministicPdfNoteId,
  computePdfNoteContentHash,
  computePdfNoteOperationId,
  containsRawPdfPayload,
  findActiveContinuation,
  findActiveJournalByMessageId,
  fitsPdfNoteInstructionBudget,
  isTombstoned,
  matchesCommittedPdfNote,
  sanitizePdfNoteDurableState,
  sha256Bytes,
  sha256BytesSync,
  validateLiveNoteDestination,
  type AttachmentFingerprint,
  type PdfNoteContinuation,
  type PdfNoteRecoveryJournal,
} from './pdfNoteContinuation';
import { ExactWriteBlockedError, snapshotWriter, type SnapshotDocument, type StoredSnapshot } from '../desktop/storage';
import { desktopAssistantBridge, type HistoryDocument } from '../desktop/assistantBridge';
import type { NoteItem, Subject } from '../types/studyflow';
import type { PipAttachment } from './documentAttachments';

/**
 * File-backed SQLite-schema test harness replicating `studyflow_storage::Storage`
 * (`src-tauri/storage/src/lib.rs`) STRICT DDL and CAS UPDATE semantics.
 * Clearly simulated Node evidence (does not substitute for native Rust `cargo test`).
 */
class FileBackedSqliteHarness {
  readonly filePath: string;
  private db: DatabaseSync;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.db = this.openDb();
  }

  private openDb(): DatabaseSync {
    const db = new DatabaseSync(this.filePath);
    db.exec('PRAGMA busy_timeout = 5000;');
    const row = db.prepare('PRAGMA user_version;').get() as { user_version: number };
    if (row.user_version === 0) {
      db.exec(`
        CREATE TABLE documents (
          name TEXT PRIMARY KEY,
          revision INTEGER NOT NULL CHECK (revision > 0),
          data TEXT NOT NULL CHECK (json_valid(data))
        ) STRICT;
      `);
      db.exec('PRAGMA user_version = 1;');
    }
    return db;
  }

  reopen(): void {
    this.db.close();
    this.db = this.openDb();
  }

  close(): void {
    this.db.close();
  }

  load<T>(document: SnapshotDocument): StoredSnapshot<T> | null {
    const row = this.db
      .prepare('SELECT revision, data FROM documents WHERE name = ?')
      .get(document) as { revision: number; data: string } | undefined;
    if (!row) return null;
    // Re-serialize keys in sorted order to simulate Rust serde_json::Value (BTreeMap).
    const parsed = JSON.parse(row.data);
    return { revision: row.revision, data: JSON.parse(canonicalJson(parsed)) as T };
  }

  save<T>(document: SnapshotDocument, revision: number, data: T): number {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid workspace data or revision');
    }
    const encoded = canonicalJson(data);
    const next = revision + 1;
    const stmt =
      revision === 0
        ? this.db.prepare(
            'INSERT INTO documents (name, revision, data) VALUES (?, ?, ?) ON CONFLICT(name) DO NOTHING',
          )
        : this.db.prepare(
            'UPDATE documents SET revision = ?, data = ? WHERE name = ? AND revision = ?',
          );
    const result =
      revision === 0
        ? stmt.run(document, next, encoded)
        : stmt.run(next, encoded, document, revision);
    if (result.changes !== 1) {
      throw new Error('This workspace changed in another window. Reopen StudyFlow to reload it.');
    }
    return next;
  }
}

function makeTempSqlite(): { dir: string; harness: FileBackedSqliteHarness; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'studyflow-a04-'));
  const harness = new FileBackedSqliteHarness(join(dir, 'studyflow.sqlite'));
  return {
    dir,
    harness,
    cleanup: () => {
      try {
        harness.close();
      } catch {
        /* already closed */
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeSubjectsTwoScripts(): Subject[] {
  const base = {
    code: '',
    color: '#2563eb',
    icon: 'book',
    credits: 3,
    targetGrade: 'A',
    progress: 0,
    totalTopics: 0,
    completedTopics: 0,
    archived: false,
  };
  return [
    {
      ...base,
      id: 'sub-si-chem',
      name: 'රසායන විද්‍යාව',
      units: [{ id: 'unit-si-1', title: '1 භෞතික රසායනය' }],
      chapters: [
        { id: 'ch-si-1-1', unitId: 'unit-si-1', title: '1.1 පරමාණුක ව්‍යුහය', topics: [] },
        { id: 'ch-si-1-2', unitId: 'unit-si-1', title: '1.2 රසායනික ගණනය', topics: [] },
      ],
    },
    {
      ...base,
      id: 'sub-ja-phys',
      name: '物理学',
      units: [{ id: 'unit-ja-1', title: '1 力学' }],
      chapters: [
        { id: 'ch-ja-1-1', unitId: 'unit-ja-1', title: '1.1 運動の法則', topics: [] },
        { id: 'ch-ja-1-2', unitId: 'unit-ja-1', title: '1.2 力学の基礎', topics: [] },
      ],
    },
  ] as unknown as Subject[];
}

function makeAttachment(name: string, payload: string, index = 0): PipAttachment {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n${payload}\n%%EOF`);
  const sha256 = sha256BytesSync(bytes);
  return {
    id: `att-${name}-${index}`,
    name,
    sizeBytes: bytes.length,
    sizeLabel: `${bytes.length} B`,
    kind: 'pdf',
    mime: 'application/pdf',
    fingerprint: {
      index,
      name,
      sizeBytes: bytes.length,
      kind: 'pdf',
      sha256,
    },
    document: {
      name,
      kind: 'pdf',
      mime: 'application/pdf',
      sizeBytes: bytes.length,
      text: payload,
      pdfBase64: Buffer.from(bytes).toString('base64'),
    },
  };
}

test('FIPS 180-4 SHA-256 sync matches WebCrypto async digest and canonicalJson matches sorted BTreeMap order', async () => {
  const sample = new TextEncoder().encode('%PDF-1.4\nරසායන විද්‍යාව 物理学\n%%EOF');
  const syncHex = sha256BytesSync(sample);
  const asyncHex = await sha256Bytes(sample);
  assert.equal(syncHex, asyncHex);
  assert.equal(syncHex.length, 64);

  // Known FIPS 180-4 vector for "abc"
  assert.equal(
    sha256BytesSync(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );

  // Key insertion order invariance (JS object vs Rust serde_json BTreeMap order)
  const jsOrder = { z: 1, a: { d: 4, b: undefined, c: [1, undefined, { y: 2, x: 3 }] } };
  const rustSortedOrder = { a: { c: [1, null, { x: 3, y: 2 }], d: 4 }, z: 1 };
  assert.equal(canonicalJson(jsOrder), canonicalJson(rustSortedOrder));
  assert.equal(canonicalJsonSha256(jsOrder), canonicalJsonSha256(rustSortedOrder));
});

test('ordered SHA-256 attachment identity rejects swapped order, same-name different-bytes, missing, and extra files', () => {
  const fileA = makeAttachment('lecture.pdf', 'UNIT-A-BYTES', 0);
  const fileB = makeAttachment('exercises.pdf', 'UNIT-B-BYTES', 1);
  const expected = buildAttachmentFingerprints([fileA, fileB]);
  assert.ok(expected);
  assert.equal(expected.length, 2);

  // Exact order [A, B] accepted
  assert.equal(attachmentsMatchFingerprints(expected, [fileA, fileB]), true);

  // Swapped order [B, A] rejected
  assert.equal(attachmentsMatchFingerprints(expected, [fileB, fileA]), false);

  // Same name, different bytes [A', B] rejected
  const fileATampered = makeAttachment('lecture.pdf', 'UNIT-A-DIFFERENT', 0);
  assert.equal(attachmentsMatchFingerprints(expected, [fileATampered, fileB]), false);

  // Missing file [A] or extra file [A, B, C] rejected
  assert.equal(attachmentsMatchFingerprints(expected, [fileA]), false);
  const fileC = makeAttachment('extra.pdf', 'UNIT-C', 2);
  assert.equal(attachmentsMatchFingerprints(expected, [fileA, fileB, fileC]), false);

  // Badges with fingerprints enforce exact ordered SHA-256 match
  const badges = [
    { name: fileA.name, kind: fileA.kind, fingerprint: expected[0] },
    { name: fileB.name, kind: fileB.kind, fingerprint: expected[1] },
  ];
  assert.equal(badgesMatchLiveAttachments(badges, [fileA, fileB]), true);
  assert.equal(badgesMatchLiveAttachments(badges, [fileATampered, fileB]), false);
  assert.equal(badgesMatchLiveAttachments(badges, [fileB, fileA]), false);
});

test('two-script Sinhala and Japanese live destination validation, local deterministic titles, and calendar preference isolation', () => {
  const subjects = makeSubjectsTwoScripts();

  // Sinhala chapter valid
  const siValid = validateLiveNoteDestination(
    subjects,
    { subjectId: 'sub-si-chem', unitId: 'unit-si-1', chapterId: 'ch-si-1-2' },
    'රසායන විද්‍යාව',
  );
  assert.equal(siValid.valid, true);
  if (siValid.valid) {
    assert.deepEqual(siValid.syllabusLinks, { unitIds: [], chapterIds: ['ch-si-1-2'] });
  }

  // Japanese chapter valid
  const jaValid = validateLiveNoteDestination(
    subjects,
    { subjectId: 'sub-ja-phys', unitId: 'unit-ja-1', chapterId: 'ch-ja-1-2' },
    '物理学',
  );
  assert.equal(jaValid.valid, true);
  if (jaValid.valid) {
    assert.deepEqual(jaValid.syllabusLinks, { unitIds: [], chapterIds: ['ch-ja-1-2'] });
  }

  // Renamed subject fails closed
  const renamedSubjects = subjects.map((s) => (s.id === 'sub-si-chem' ? { ...s, name: 'භෞතික විද්‍යාව' } : s));
  assert.equal(
    validateLiveNoteDestination(
      renamedSubjects,
      { subjectId: 'sub-si-chem', chapterId: 'ch-si-1-2' },
      'රසායන විද්‍යාව',
    ).valid,
    false,
  );

  // Archived subject fails closed
  const archivedSubjects = subjects.map((s) => (s.id === 'sub-ja-phys' ? { ...s, archived: true } : s));
  assert.equal(
    validateLiveNoteDestination(archivedSubjects, { subjectId: 'sub-ja-phys', chapterId: 'ch-ja-1-2' }).valid,
    false,
  );

  // Local deterministic title (0 AI title provider calls)
  const siTitle = buildLocalPdfNoteTitle({
    fileName: 'stoichiometry_notes.pdf',
    subjectName: 'රසායන විද්‍යාව',
    noteTitle: '1.2 රසායනික ගණනය',
  });
  assert.ok(siTitle.includes('රසායන විද්‍යාව'));
  assert.ok(siTitle.includes('1.2 රසායනික ගණනය'));

  // Calendar preferences (`lessons` & `homework`) stripped from isolated A04 context
  const prefs = buildIsolatedPdfNotePreferences({
    general: 'Keep concise bullet takeaways',
    materials: 'Preserve source equations',
    lessons: 'CALENDAR_PREF_CANARY_42_LESSONS',
    homework: 'CALENDAR_PREF_CANARY_42_HOMEWORK',
  });
  assert.equal(prefs['General preferences'], 'Keep concise bullet takeaways');
  assert.equal(prefs['Study materials'], 'Preserve source equations');
  const ctx = buildIsolatedPdfNoteContext({
    subjectId: 'sub-ja-phys',
    syllabusLinks: { chapterIds: ['ch-ja-1-2'] },
    memory: {
      general: 'Use concise headings',
      lessons: 'CALENDAR_PREF_CANARY_42_LESSONS',
      homework: 'CALENDAR_PREF_CANARY_42_HOMEWORK',
    },
  });
  assert.equal(ctx.includes('CALENDAR_PREF_CANARY_42'), false);
  const clientCtx = buildIsolatedPdfNoteClientContext({
    clockLabel: '2026-11-30 09:00',
    responsePrefsLine: 'Respond in Japanese.',
    subjectName: '物理学',
    chapterOrUnitTitle: '1.2 力学の基礎',
  });
  assert.ok(clientCtx.includes('物理学 — 1.2 力学の基礎'));
  assert.equal(clientCtx.includes('CALENDAR_PREF_CANARY_42'), false);
});

test('strict writer lane separation: failed ordinary dirty edit survives A04 save/retry attempt and recovers without clobbering note+receipt', async () => {
  const { harness, cleanup } = makeTempSqlite();
  try {
    type Ws = {
      tasks: Array<{ id: string; title: string }>;
      notes: Array<{ id: string; title: string; content: string }>;
      pipWriteReceipts: Record<string, { summary: string; noteHash: string }>;
    };
    const S0: Ws = { tasks: [], notes: [], pipWriteReceipts: {} };
    const r0 = harness.save('workspace', 0, S0);
    assert.equal(r0, 1);

    let failOrdinarySaves = true;
    let exactSaveCallCount = 0;

    const writer = snapshotWriter<Ws>('workspace', r0, {
      load: async (doc) => harness.load<Ws>(doc),
      save: async (doc, rev, data) => {
        if (failOrdinarySaves) {
          throw new Error('SQLITE_BUSY: transient ordinary disk error');
        }
        return harness.save(doc, rev, data);
      },
    });

    // Step 1: Ordinary dirty edit T1 queued and its save FAILS.
    const S1: Ws = { tasks: [{ id: 'task-ordinary-1', title: 'Keep my ordinary task' }], notes: [], pipWriteReceipts: {} };
    let saveError = '';
    await assert.rejects(
      async () => {
        try {
          await writer.save(S1);
        } catch (err) {
          saveError = String(err);
          throw err;
        }
      },
      /SQLITE_BUSY/,
    );
    assert.equal(writer.hasPending(), true, 'Ordinary pending slot must retain S1 after failure');
    assert.match(saveError, /SQLITE_BUSY/);
    assert.equal(harness.load<Ws>('workspace')?.revision, 1);

    // Step 2: Defense-in-depth — calling saveExact directly while ordinary pending exists MUST fail closed and NEVER touch pending!
    const a04Payload: Ws = {
      tasks: [],
      notes: [{ id: 'note-a04-1', title: 'PDF Note', content: 'Summary' }],
      pipWriteReceipts: { 'a04-op-1': { summary: 'Created PDF Note', noteHash: 'h1' } },
    };
    await assert.rejects(() => writer.saveExact(a04Payload), ExactWriteBlockedError);
    assert.equal(writer.hasPending(), true, 'saveExact must never clear or replace ordinary pending');
    assert.equal(writer.getRevision(), 1);

    // Simulate AppContext commitDurablePipNote protocol while ordinary persistence is STILL failing:
    // Attempts ordinary flush -> fails -> A04 fails closed -> 0 saveExact calls, S1 & saveError preserved.
    const attemptA04WithOrdinaryFlush = async (currentState: Ws) => {
      if (writer.hasPending() || writer.isBusy()) {
        try {
          await writer.flush();
          saveError = '';
        } catch (err) {
          saveError = String(err);
          return { ok: false as const, reason: 'ordinary_save_pending' as const };
        }
      }
      exactSaveCallCount += 1;
      const merged: Ws = {
        ...currentState,
        notes: [{ id: 'note-a04-1', title: 'PDF Note', content: 'Summary' }, ...currentState.notes],
        pipWriteReceipts: {
          ...currentState.pipWriteReceipts,
          'a04-op-1': { summary: 'Created PDF Note', noteHash: 'h1' },
        },
      };
      const rev = await writer.saveExact(merged);
      return { ok: true as const, revision: rev, merged };
    };

    const blockedAttempt = await attemptA04WithOrdinaryFlush(S1);
    assert.equal(blockedAttempt.ok, false);
    assert.equal(blockedAttempt.reason, 'ordinary_save_pending');
    assert.equal(exactSaveCallCount, 0, 'saveExact must never be invoked while ordinary pending cannot flush');
    assert.equal(writer.hasPending(), true);
    assert.match(saveError, /SQLITE_BUSY/);
    assert.equal(harness.load<Ws>('workspace')?.revision, 1);

    // Step 3: Ordinary persistence RECOVERS.
    failOrdinarySaves = false;

    // Path A: Ordinary retry flush runs first (1 -> 2), then A04 retry runs (2 -> 3).
    await writer.flush();
    saveError = '';
    assert.equal(writer.hasPending(), false);
    assert.equal(writer.getRevision(), 2);
    assert.deepEqual(harness.load<Ws>('workspace')?.data.tasks, S1.tasks);

    const committed = await attemptA04WithOrdinaryFlush(S1);
    assert.equal(committed.ok, true);
    assert.equal(committed.revision, 3);
    assert.equal(exactSaveCallCount, 1);
    assert.equal(writer.hasPending(), false);

    // Verify BOTH ordinary task T1 AND durable A04 note+receipt exist on disk after reopen.
    harness.reopen();
    const onDisk = harness.load<Ws>('workspace');
    assert.equal(onDisk?.revision, 3);
    assert.equal(onDisk?.data.tasks.length, 1);
    assert.equal(onDisk?.data.tasks[0].id, 'task-ordinary-1');
    assert.equal(onDisk?.data.notes.length, 1);
    assert.equal(onDisk?.data.notes[0].id, 'note-a04-1');
    assert.equal(onDisk?.data.pipWriteReceipts['a04-op-1']?.noteHash, 'h1');
  } finally {
    cleanup();
  }
});

test('overlap proof: concurrent React edit during in-flight saveExact, close flush, CAS rejection, and lost ACK with zero foreign revision adoption', async () => {
  const { harness, cleanup } = makeTempSqlite();
  try {
    type Ws = {
      tasks: Array<{ id: string; title: string }>;
      notes: Array<{ id: string; title: string; content: string }>;
      pipWriteReceipts: Record<string, { summary: string; noteHash: string }>;
    };
    const S0: Ws = { tasks: [], notes: [], pipWriteReceipts: {} };
    const r0 = harness.save('workspace', 0, S0);

    let pauseExactSave = true;
    let releaseExactSave!: () => void;
    const exactStarted = new Promise<void>((resolve) => {
      releaseExactSave = resolve;
    });
    let resumeExactGate!: () => void;
    const exactGate = new Promise<void>((resolve) => {
      resumeExactGate = resolve;
    });

    const writer = snapshotWriter<Ws>('workspace', r0, {
      load: async (doc) => harness.load<Ws>(doc),
      save: async (doc, rev, data) => {
        if (pauseExactSave) {
          releaseExactSave();
          await exactGate;
          pauseExactSave = false;
        }
        return harness.save(doc, rev, data);
      },
    });

    // Simulate React state + inFlightA04CommitRef deferring ordinary saves until onCommitted runs.
    let reactState: Ws = S0;
    const noteA04 = { id: 'note-a04-overlap', title: 'Overlap Note', content: 'Body' };
    const receiptA04 = { summary: 'Created Overlap Note', noteHash: 'h-overlap' };
    const nextSnapshot: Ws = {
      ...S0,
      notes: [noteA04],
      pipWriteReceipts: { 'a04-op-overlap': receiptA04 },
    };

    const exactPromise = writer.saveExact(nextSnapshot, () => {
      // Runs inside exactRunning: merge committed note onto latest React state (which already received T2!).
      reactState = {
        ...reactState,
        notes: [noteA04, ...reactState.notes],
        pipWriteReceipts: { ...reactState.pipWriteReceipts, 'a04-op-overlap': receiptA04 },
      };
      // Queue merged S2 = S0 + T2 + NoteA04 BEFORE exactRunning releases so close-time flush() sees S2!
      void writer.save(reactState);
    });

    await exactStarted;
    // Concurrent React edit T2 arrives while saveExact is in flight; stale S1 MUST NOT enter writer.pending!
    reactState = { ...reactState, tasks: [{ id: 'task-concurrent-t2', title: 'Concurrent Edit T2' }] };
    assert.equal(writer.hasPending(), false, 'Stale pre-note S1 must never enter pending during in-flight saveExact');

    // Simulate window close calling writer.flush() while saveExact is still in flight!
    const closeFlushPromise = writer.flush();

    resumeExactGate();
    const committedRev = await exactPromise;
    assert.equal(committedRev, 2);
    await closeFlushPromise;

    // Both T2 and NoteA04+receipt must now be on disk at revision 3!
    const afterClose = harness.load<Ws>('workspace');
    assert.equal(afterClose?.revision, 3);
    assert.equal(afterClose?.data.tasks[0]?.id, 'task-concurrent-t2');
    assert.equal(afterClose?.data.notes[0]?.id, 'note-a04-overlap');
    assert.equal(afterClose?.data.pipWriteReceipts['a04-op-overlap']?.noteHash, 'h-overlap');

    // Part 2: Lost ACK + Foreign Snapshot zero-adoption proof
    let dropNextAck = true;
    const lostAckWriter = snapshotWriter<Ws>('workspace', 3, {
      load: async (doc) => harness.load<Ws>(doc),
      save: async (doc, rev, data) => {
        const committed = harness.save(doc, rev, data);
        if (dropNextAck) {
          dropNextAck = false;
          throw new Error('IPC transport closed after SQLite commit (simulated lost ACK)');
        }
        return committed;
      },
    });

    const noteLostAck = { id: 'note-a04-lost', title: 'Lost ACK Note', content: 'Durable body' };
    const expectedLostAckSnapshot: Ws = {
      ...afterClose!.data,
      notes: [noteLostAck, ...afterClose!.data.notes],
      pipWriteReceipts: {
        ...afterClose!.data.pipWriteReceipts,
        'a04-op-lost': { summary: 'Created Lost ACK Note', noteHash: 'h-lost' },
      },
    };
    const expectedHash = canonicalJsonSha256(expectedLostAckSnapshot);

    await assert.rejects(() => lostAckWriter.saveExact(expectedLostAckSnapshot), /simulated lost ACK/);
    assert.equal(lostAckWriter.getRevision(), 3, 'Local revision stays 3 after lost ACK');
    assert.equal(harness.load<Ws>('workspace')?.revision, 4, 'Disk actually committed revision 4');

    // Stale ordinary save at revision 3 MUST be rejected by SQLite CAS (protecting revision 4 on disk!)
    const staleWithoutLostNote: Ws = {
      ...afterClose!.data,
      tasks: [...afterClose!.data.tasks, { id: 'task-dirty-during-lost-ack', title: 'Dirty T3' }],
    };
    await assert.rejects(() => lostAckWriter.save(staleWithoutLostNote), /another window/i);
    assert.equal(lostAckWriter.hasPending(), true, 'Dirty ordinary edit preserved in pending after CAS rejection');

    // While ordinary pending exists, adoptCommittedRevision MUST return false!
    assert.equal(lostAckWriter.adoptCommittedRevision(3, 4), false);
    assert.equal(lostAckWriter.getRevision(), 3);

    // Clean session verifying exact canonical hash vs foreign snapshot
    const cleanLostAckWriter = snapshotWriter<Ws>('workspace', 3, {
      load: async (doc) => harness.load<Ws>(doc),
      save: async (doc, rev, data) => harness.save(doc, rev, data),
    });
    const inspected = await cleanLostAckWriter.inspect();
    assert.ok(inspected);
    assert.equal(inspected.revision, 4);
    assert.equal(canonicalJsonSha256(inspected.data), expectedHash, 'Exact canonicalJson hash proves self-commit');
    assert.equal(cleanLostAckWriter.adoptCommittedRevision(3, 4), true);
    assert.equal(cleanLostAckWriter.getRevision(), 4);

    // Foreign snapshot at revision 5 must NEVER match expectedHash and must NOT be adopted
    const foreignSnapshot: Ws = {
      ...inspected.data,
      tasks: [...inspected.data.tasks, { id: 'foreign-window-task', title: 'Foreign Write' }],
    };
    harness.save('workspace', 4, foreignSnapshot);
    const foreignInspected = await cleanLostAckWriter.inspect();
    assert.notEqual(canonicalJsonSha256(foreignInspected!.data), expectedHash);
  } finally {
    cleanup();
  }
});

test('desktopAssistantBridge preserves bounded A04 journals across Companion saves and >20 chat compaction, and rolls back rejected journal writes', async () => {
  const { harness, cleanup } = makeTempSqlite();
  try {
    let failNextHistorySave = false;
    let nextHistoryGate: { entered: () => void; released: Promise<void> } | undefined;
    function holdNextHistoryWrite() {
      let entered!: () => void;
      let release!: () => void;
      const writing = new Promise<void>((resolve) => { entered = resolve; });
      const released = new Promise<void>((resolve) => { release = resolve; });
      nextHistoryGate = { entered, released };
      return { writing, release };
    }
    const historyWriter = snapshotWriter<HistoryDocument>('assistant_history', 0, {
      load: async (doc) => harness.load<HistoryDocument>(doc),
      save: async (doc, rev, data) => {
        const gate = nextHistoryGate;
        if (gate) {
          nextHistoryGate = undefined;
          gate.entered();
          await gate.released;
        }
        if (failNextHistorySave) {
          failNextHistorySave = false;
          throw new Error('Simulated assistant_history disk write failure');
        }
        return harness.save(doc, rev, data);
      },
    });
    const usageWriter = snapshotWriter<{ records: import('./AssistantContext').DesktopUsage['records'] }>('assistant_usage', 0, {
      load: async (doc) => harness.load<{ records: import('./AssistantContext').DesktopUsage['records'] }>(doc),
      save: async (doc, rev, data) => harness.save(doc, rev, data),
    });

    const bridge = desktopAssistantBridge(
      { conversations: [] },
      { records: [] },
      historyWriter.save,
      usageWriter.save,
      'ws-test-1',
    );
    assert.equal(bridge.history.exactDurableHistory, true);
    assert.equal(bridge.history.workspaceScope, 'ws-test-1');

    const att = makeAttachment('notes.pdf', 'RAW_SECRET_PDF_BYTES_99', 0);
    const fps = buildAttachmentFingerprints([att])!;
    const now = Date.now();
    const opId = computePdfNoteOperationId({
      accountScope: 'local-desktop',
      workspaceScope: 'ws-test-1',
      chatId: 'chat-1',
      userTurnId: 'u-1',
      assistantId: 'a-1',
    });
    const noteId = computeDeterministicPdfNoteId(opId);
    const noteHash = computePdfNoteContentHash({
      subjectId: 'sub-si-chem',
      title: '1.2 රසායනික ගණනය',
      content: 'Moles = mass / molar mass.',
      syllabusLinks: { chapterIds: ['ch-si-1-2'] },
    });

    const journal: PdfNoteRecoveryJournal = {
      version: PDF_NOTE_SCHEMA_VERSION,
      operationId: opId,
      noteId,
      noteHash,
      accountScope: 'local-desktop',
      workspaceScope: 'ws-test-1',
      chatId: 'chat-1',
      userTurnId: 'u-1',
      messageId: 'a-1',
      status: 'pending_commit',
      subjectId: 'sub-si-chem',
      subjectName: 'රසායන විද්‍යාව',
      unitId: 'unit-si-1',
      chapterId: 'ch-si-1-2',
      syllabusLinks: { chapterIds: ['ch-si-1-2'] },
      title: '1.2 රසායනික ගණනය',
      content: 'Moles = mass / molar mass.',
      summary: 'Created “1.2 රසායනික ගණනය” in Notes.',
      originalPrompt: 'Make notes from this PDF',
      originalRoutingText: 'Make notes from this PDF',
      attachments: fps,
      createdAt: now,
      expiresAt: now + 60_000,
    };

    // 1. Rejected journal write must roll back in-memory A04 state so subsequent Companion write does NOT persist it!
    failNextHistorySave = true;
    await assert.rejects(
      () =>
        bridge.history.savePdfNoteState!((curr) => ({
          ...curr,
          pdfNoteJournals: [...curr.pdfNoteJournals, journal],
        })),
      /disk write failure/,
    );
    assert.equal(bridge.history.pdfNoteJournals?.length, 0);

    // Subsequent Companion save succeeds and must NOT contain the rejected journal.
    await bridge.history.save([], { messages: [], unreadCount: 0 } as never);
    const afterRejected = harness.load<HistoryDocument>('assistant_history');
    assert.equal(afterRejected?.data.pdfNoteJournals, undefined);

    // Hold the journal write in flight, then enqueue a coalescing chat/Companion save.
    const journalGate = holdNextHistoryWrite();
    const savingJournal = bridge.history.savePdfNoteState!((curr) => ({
      ...curr,
      pdfNoteJournals: [...curr.pdfNoteJournals, journal],
    }));
    await journalGate.writing;

    const twentyCompactedChats = Array.from({ length: 20 }, (_, i) => ({
      id: `other-chat-${i}`,
      title: `Chat ${i}`,
      messages: [{ id: `m-${i}`, role: 'user' as const, text: `Turn ${i}` }],
    }));
    const chats = [{
      id: 'chat-1', title: 'PDF recovery',
      messages: [{ id: 'u-1', role: 'user' as const, text: 'Make notes from this PDF' },
        { id: 'a-1', role: 'assistant' as const, text: 'Retry saving' }],
    }, ...twentyCompactedChats];
    const companion = { messages: [{ id: 'comp-1', role: 'assistant', text: 'Hi' }] } as never;
    const savingCompanion = bridge.history.save(chats, companion);
    journalGate.release();
    await Promise.all([savingJournal, savingCompanion]);

    // Test what a restarted process reads, not merely the bridge's committed cache.
    harness.reopen();
    const persisted = harness.load<HistoryDocument>('assistant_history');
    assert.ok(persisted);
    assert.deepEqual(persisted.data.conversations.map(({ id }) => id), chats.map(({ id }) => id));
    assert.deepEqual(persisted.data.companion, companion);
    assert.equal(persisted.data.pdfNoteJournals?.length, 1);
    assert.equal(persisted.data.pdfNoteJournals?.[0].operationId, opId);
    assert.equal(persisted.data.pdfNoteJournals?.[0].userTurnId, 'u-1');
    assert.equal(persisted.data.pdfNoteJournals?.[0].noteId, noteId);
    // Zero raw PDF bytes or base64 in persisted assistant_history!
    const rawJson = JSON.stringify(persisted.data);
    assert.equal(containsRawPdfPayload(rawJson), false);
    assert.equal(rawJson.includes('RAW_SECRET_PDF_BYTES_99'), false);

    // The same overlap must not resurrect an explicitly removed journal.
    const removalGate = holdNextHistoryWrite();
    const removingJournal = bridge.history.savePdfNoteState!((curr) => ({
      ...curr,
      pdfNoteJournals: curr.pdfNoteJournals.filter(({ operationId }) => operationId !== opId),
    }));
    await removalGate.writing;
    const savingAfterRemoval = bridge.history.save(chats, companion);
    removalGate.release();
    await Promise.all([removingJournal, savingAfterRemoval]);
    harness.reopen();
    const afterRemoval = harness.load<HistoryDocument>('assistant_history');
    assert.equal(afterRemoval?.data.pdfNoteJournals?.length ?? 0, 0);
    assert.deepEqual(afterRemoval?.data.companion, companion);

    const acknowledged = Array.from({ length: PDF_NOTE_JOURNAL_MAX }, (_, i) => {
      const operationId = `retained-${i}`;
      return { ...journal, operationId, noteId: computeDeterministicPdfNoteId(operationId), expiresAt: now - 1 };
    });
    await bridge.history.savePdfNoteState!((curr) => ({ ...curr, pdfNoteJournals: acknowledged }));
    await assert.rejects(bridge.history.savePdfNoteState!((curr) => ({
      ...curr, pdfNoteJournals: [...curr.pdfNoteJournals, journal],
    })), /Finish or remove an existing PDF note request/);
    harness.reopen();
    assert.deepEqual(harness.load<HistoryDocument>('assistant_history')?.data.pdfNoteJournals?.map(({ operationId }) => operationId),
      acknowledged.map(({ operationId }) => operationId), 'capacity rejects a new journal without dropping any acknowledged one');
  } finally {
    cleanup();
  }
});

test('PDF-note instructions are bounded in UTF-8 bytes without changing accepted text', () => {
  const exact = 'あ'.repeat(Math.floor(PDF_NOTE_INSTRUCTION_MAX_BYTES / 3)) + 'x';
  assert.equal(new TextEncoder().encode(exact).length, PDF_NOTE_INSTRUCTION_MAX_BYTES);
  assert.equal(fitsPdfNoteInstructionBudget(exact), true);
  assert.equal(fitsPdfNoteInstructionBudget(exact + 'x'), false);
});

test('non-resurrection preserves acknowledged recovery records and caps tombstones and content', () => {
  const now = Date.now();
  const att = makeAttachment('pack.pdf', 'DATA', 0);
  const fps = buildAttachmentFingerprints([att])!;

  const manyContinuations: PdfNoteContinuation[] = Array.from({ length: 10 }, (_, i) => ({
    version: PDF_NOTE_SCHEMA_VERSION,
    id: `cont-${i}`,
    accountScope: 'local-desktop',
    workspaceScope: 'desktop-workspace',
    chatId: `chat-${i}`,
    originTurnId: `u-${i}`,
    questionMessageId: `q-${i}`,
    originalPrompt: 'Make notes',
    originalRoutingText: 'Make notes',
    question: 'Which chapter?',
    attachments: fps,
    createdAt: now + i,
    expiresAt: now + 60_000,
  }));

  const manyJournals: PdfNoteRecoveryJournal[] = Array.from({ length: 12 }, (_, i) => ({
    version: PDF_NOTE_SCHEMA_VERSION,
    operationId: `op-${i}`,
    noteId: computeDeterministicPdfNoteId(`op-${i}`),
    noteHash: computePdfNoteContentHash({ subjectId: 'sub-1', title: 'T', content: 'C' }),
    accountScope: 'local-desktop',
    workspaceScope: 'desktop-workspace',
    chatId: `chat-${i}`,
    userTurnId: `u-${i}`,
    messageId: `a-${i}`,
    status: 'pending_commit',
    subjectId: 'sub-1',
    title: 'T',
    content: 'X'.repeat(PDF_NOTE_JOURNAL_CONTENT_MAX + 500),
    summary: 'Created “T” in Notes.',
    originalPrompt: 'Make notes',
    originalRoutingText: 'Make notes',
    attachments: fps,
    createdAt: now + i,
    expiresAt: now + 60_000,
  }));

  const manyTombstones = Array.from({ length: 80 }, (_, i) => ({
    id: `tomb-${i}`,
    kind: 'note_deleted' as const,
    accountScope: 'local-desktop',
    workspaceScope: 'desktop-workspace',
    chatId: 'chat-1',
    at: now + i,
  }));

  const sanitized = sanitizePdfNoteDurableState(
    {
      pdfNoteContinuations: manyContinuations,
      pdfNoteJournals: manyJournals,
      pdfNoteTombstones: manyTombstones,
    },
    now,
  );
  assert.equal(sanitized.pdfNoteContinuations.length, manyContinuations.length);
  assert.equal(sanitized.pdfNoteJournals.length, manyJournals.length);
  const later = sanitizePdfNoteDurableState(sanitized, now + 61_000);
  assert.equal(later.pdfNoteContinuations.length, 0, 'expired clarification bodies stop occupying slots');
  assert.equal(later.pdfNoteJournals.length, manyJournals.length, 'acknowledged journals do not expire');

  assert.equal(sanitized.pdfNoteJournals[0].content.length, PDF_NOTE_JOURNAL_CONTENT_MAX);
  assert.equal(sanitized.pdfNoteTombstones.length, PDF_NOTE_TOMBSTONE_MAX);

  // Tombstoning a continuation or journal removes it and prevents reactivation
  const afterCancel = addTombstone(
    sanitized,
    {
      id: sanitized.pdfNoteContinuations[0].id,
      kind: 'continuation_cancelled',
      accountScope: 'local-desktop',
      workspaceScope: 'desktop-workspace',
      chatId: sanitized.pdfNoteContinuations[0].chatId,
      at: now + 1000,
    },
    now + 1000,
  );
  assert.equal(isTombstoned(afterCancel.pdfNoteTombstones, sanitized.pdfNoteContinuations[0].id), true);
  assert.equal(
    findActiveContinuation({
      continuations: afterCancel.pdfNoteContinuations,
      tombstones: afterCancel.pdfNoteTombstones,
      accountScope: 'local-desktop',
      workspaceScope: 'desktop-workspace',
      chatId: sanitized.pdfNoteContinuations[0].chatId,
      lastMessageId: sanitized.pdfNoteContinuations[0].questionMessageId,
      now: now + 1000,
    }),
    null,
  );

  // Deleted or replaced note detection via matchesCommittedPdfNote
  const expectedHash = computePdfNoteContentHash({
    subjectId: 'sub-si-chem',
    title: 'Original Title',
    content: 'Original Content',
    syllabusLinks: { chapterIds: ['ch-si-1-2'] },
  });
  const liveNote: NoteItem = {
    id: 'note-a04-check',
    folderId: 'notes',
    subjectId: 'sub-si-chem',
    syllabusLinks: { chapterIds: ['ch-si-1-2'] },
    title: 'Original Title',
    content: 'Original Content',
    updatedAt: 'Just now',
    pinned: false,
    tags: [],
    linkedResources: [],
    attachments: [],
    pdfHighlights: [],
  };
  assert.equal(matchesCommittedPdfNote(liveNote, { noteId: 'note-a04-check', noteHash: expectedHash }), true);
  assert.equal(matchesCommittedPdfNote(undefined, { noteId: 'note-a04-check', noteHash: expectedHash }), false);
  assert.equal(
    matchesCommittedPdfNote(
      { ...liveNote, content: 'User modified content' },
      { noteId: 'note-a04-check', noteHash: expectedHash },
    ),
    false,
  );

  // Account scope isolation
  assert.notEqual(
    computeAccountScope({ firebaseUid: 'user-a' }),
    computeAccountScope({ firebaseUid: 'user-b' }),
  );
  assert.equal(
    findActiveJournalByMessageId({
      journals: sanitized.pdfNoteJournals,
      tombstones: sanitized.pdfNoteTombstones,
      accountScope: 'firebase:different-user',
      workspaceScope: 'desktop-workspace',
      messageId: sanitized.pdfNoteJournals[0].messageId,
      now,
    }),
    null,
  );

  // Exact AttachmentFingerprint array helper sanity
  const fpA: AttachmentFingerprint = { ...fps[0] };
  assert.equal(attachmentFingerprintsMatch([fpA], [fpA]), true);
});
