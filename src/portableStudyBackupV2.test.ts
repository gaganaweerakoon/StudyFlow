import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Sessions } from './account/session';
import { canonicalJsonSha256 } from './assistant/pdfNoteContinuation';
import type { WorkspaceSnapshot } from './context/AppContext';
import { INITIAL_SUBJECTS } from './data/mockData';
import { legacyOccurrences } from './desktop/legacy';
import { createV2, previewV2, restoreV2, type PortableV2RestoreStore } from './portableStudyBackupV2';

const day = '2028-02-29';
const owner = { project: 'disposable-project', uid: 'CANARY-owner-uid', workspace: 'local-a' };
const identity = { ...owner, device: 'a', googleSub: 'synthetic-google-a' };
const source = { createdAt: Date.parse(day + 'T00:00:00Z'), device: 'device-a', timeZone: 'Asia/Colombo' };
const title = 'චලිතය — Formula‌‍';
const base = (): WorkspaceSnapshot => ({
  theme: 'dark', accentColor: '#4F46E5', density: 'comfortable', dashboardWidgets: [],
  subjects: [], tasks: [], sessions: [], goals: [], folders: [], notes: [], decks: [], flashcards: [],
  exams: [], quizzes: [], focusHistory: [], challenges: [], notifications: [], xpPoints: 0,
  preferences: {
    name: 'Student', email: '', major: '', pomodoroFocusMin: 25, pomodoroBreakMin: 5,
    ambientSound: 'None', autoStartBreaks: false, desktopNotifications: false, examReminders: false,
    weeklyDigest: false, reducedMotion: false, highContrastText: false, showFocusStreak: false, localBackupAuto: false,
  },
});
function fixture(): WorkspaceSnapshot {
  return {
    ...base(), subjects: [{ ...INITIAL_SUBJECTS[0], id: 'subject', name: title, nextExamDate: '',
      units: [{ id: 'unit', title }], chapters: [{ id: 'chapter', title, unitId: 'unit', topics: [] }] }],
    tasks: [{ id: 'task', title, subjectId: 'subject', dueDate: day, dueLabel: day, status: 'todo',
      priority: 'medium', estimatedMinutes: 30, subtasks: [], description: 'Original https://example.invalid/lesson' }],
    goals: [{ id: 'goal', title, subjectId: 'subject', category: 'tasks', current: 0, target: 1,
      unit: 'tasks', deadline: day, milestones: [{ id: 'milestone', label: title, taskId: 'task', date: day, done: false }] }],
    sessions: [{ id: 'legacy-series-1-2028-03-14', title, linkedTaskId: 'task', subjectId: 'subject',
      recurring: true, date: '2028-03-15', dayIndex: 2, startHour: 9, durationHours: 1, status: 'upcoming',
      notes: 'CANARY-planner-note' }],
    legacyArchive: {
      recurring_events: [{ id: 1, title, weekdays: '1', valid_from: day, valid_until: '2028-03-31',
        start_time: '09:30', end_time: '10:30', subject_id: null, studyflowSubjectId: 'subject',
        notes: 'CANARY-rule-note' }],
      recurrence_exceptions: [{ series_id: 1, date: day }],
      recurrence_overrides: [{ series_id: 1, occurrence_date: '2028-03-07',
        scheduled_date: '2028-03-08', start_time: '10:00', end_time: '11:00' }],
      tasks: [{ description: 'CANARY-legacy-note' }],
    },
    removedOccurrences: ['legacy-series-1-2028-03-21'],
  };
}
function rehash(raw: any) {
  const { checksum: _, ...manifest } = raw.manifest;
  raw.manifest.checksum = canonicalJsonSha256({ ...raw, manifest });
  return JSON.stringify(raw);
}

test('v2 excludes local content and keeps exact multilingual planning data, dates and link references', () => {
  const snapshot = fixture();
  snapshot.preferences.email = 'CANARY-email';
  snapshot.preferences.pipMemory = { general: 'CANARY-model-chat' };
  Object.assign(snapshot, { grant: 'CANARY-oauth', lease: 'CANARY-live-lease', replication: 'CANARY-replication' });
  Object.assign(snapshot.tasks[0], { addedField: 'CANARY-unknown' });
  snapshot.notes = [{ id: 'CANARY-note-id', title: 'CANARY-title', folderId: 'notes', content: 'CANARY-note-body',
    subjectId: 'subject', pinned: false, updatedAt: day, tags: [], linkedResources: ['CANARY-private-path'],
    attachments: [{ id: 'CANARY-pdf-id', name: 'CANARY-pdf-name', type: 'pdf', size: '1 kB', markdown: 'CANARY-upload' }],
    pdfHighlights: [], pdf: { name: 'CANARY-pdf-name', data: 'CANARY-file', marks: [] } }];
  const json = createV2(snapshot, owner, source);
  assert.doesNotMatch(json, /CANARY/u);
  assert.match(json, /https:\/\/example.invalid\/lesson/u);
  const preview = previewV2(json, owner);
  assert.equal(preview.manifest.timeZone, source.timeZone);
  assert.deepEqual(preview.manifest.dependencies, { notes: 1, uploadedFiles: 1, noteResourceLinks: 1 });
  assert.equal(preview.manifest.counts.recurrenceExceptions, 1);
  assert.equal(preview.manifest.counts.recurrenceOverrides, 1);
  assert.equal(preview.manifest.counts.removedOccurrences, 1);
  assert.equal(preview.changes.added, 8);
  assert.match(preview.warnings.join(' '), /unavailable/u);
});

test('opening v2 rejects unsupported, non-owner, corrupt, oversized and invalid relationship inputs', () => {
  const json = createV2(fixture(), owner, source);
  function change(mutator: (raw: any) => void, signed = true) {
    const raw = JSON.parse(json);
    mutator(raw);
    return signed ? rehash(raw) : JSON.stringify(raw);
  }
  assert.throws(() => previewV2(json, { ...owner, uid: 'other' }), /different workspace owner/u);
  assert.throws(() => previewV2(json, { ...owner, workspace: 'other' }), /different workspace owner/u);
  assert.throws(() => previewV2(change(row => row.manifest.version = 3), owner), /Unsupported/u);
  assert.throws(() => previewV2(change(row => row.manifest.device = 'device-b', false), owner), /checksum/u);
  assert.throws(() => previewV2(change(row => row.manifest.timeZone = 'Not/AZone'), owner), /time zone/u);
  assert.throws(() => previewV2('あ'.repeat(2 * 1024 * 1024), owner), /5 MB/u);
  for (const malformed of [
    (raw: any) => raw.data.tasks[0].subjectId = 'missing',
    (raw: any) => raw.data.sessions[0].linkedTaskId = 'missing',
    (raw: any) => raw.data.goals[0].milestones[0].taskId = 'missing',
    (raw: any) => raw.data.subjects[0].chapters[0].unitId = 'missing',
    (raw: any) => raw.data.tasks[0].dueDate = '2028-02-30',
    (raw: any) => raw.data.sessions[0].notes = 'injected local data',
    (raw: any) => raw.data.removedOccurrences[0] = 'legacy-series-1-2028-02-30',
    (raw: any) => raw.data.recurrence.recurrence_overrides[0].series_id = 3,
    (raw: any) => raw.data.recurrence.recurring_events[0].blockType = ['study'],
    (raw: any) => raw.data.recurrence = null,
  ]) assert.throws(() => previewV2(change(malformed), owner), /Invalid StudyFlow portable backup/u);
});

test('comparison detects overlaps, equal records and device-only records', () => {
  const snapshot = fixture();
  const json = createV2(snapshot, owner, source);
  const current = fixture();
  current.tasks[0].title = 'changed';
  current.tasks.push({ ...current.tasks[0], id: 'local-task' });
  const preview = previewV2(json, owner, { snapshot: current, revision: 1, session: new Sessions().open(identity) });
  assert.deepEqual(preview.changes, { added: 0, changed: 1, skipped: 7, conflicting: 1, localOnly: 1 });
});

test('series edits preserve their historical exception and occurrence references', () => {
  const snapshot = fixture();
  snapshot.legacyArchive!.recurring_events[0].weekdays = '3';
  snapshot.legacyArchive!.recurring_events[0].valid_from = '2029-03-01';
  snapshot.legacyArchive!.recurring_events[0].valid_until = '2029-03-31';
  const previous = previewV2(createV2(snapshot, owner, source), owner);
  assert.equal(previous.manifest.counts.sessions, 1);
  assert.equal(previous.manifest.counts.recurrenceExceptions, 1);
  assert.equal(previous.manifest.counts.recurrenceOverrides, 1);
  assert.equal(previous.manifest.counts.removedOccurrences, 1);
});

test('default restore closes and reopens a disposable destination and rejects stale or altered stages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studyflow-portable-v2-'));
  const path = join(dir, 'stage.json');
  const json = createV2(fixture(), owner, source);
  const sessions = new Sessions();
  const current = { snapshot: base(), revision: 1, session: sessions.open(identity) };
  let alter = false;
  let writes = 0;
  let reads = 0;
  let published = 0;
  let discarded = 0;
  const store: PortableV2RestoreStore = {
    fresh: base,
    async current() { return current; },
    async stage(destination) {
      const file = await open(path, 'w');
      await file.writeFile(JSON.stringify(destination));
      writes++;
      return {
        close: () => file.close(),
        async reopen() {
          const reopened = JSON.parse(await readFile(path, 'utf8'));
          if (alter) {
            reopened.snapshot.tasks[0].dueDate = '2028-03-01';
            return reopened;
          }
          reads++;
          assert.equal(reopened.timeZone, 'Asia/Colombo');
          assert.equal(reopened.snapshot.subjects[0].name, title);
          assert.equal(reopened.snapshot.tasks[0].dueDate, day);
          assert.equal(reopened.snapshot.sessions[0].linkedTaskId, 'task');
          assert.equal(reopened.snapshot.goals[0].milestones[0].taskId, 'task');
          assert.equal(reopened.snapshot.legacyArchive.recurring_events.length, 1);
          assert.deepEqual(legacyOccurrences(reopened.snapshot.legacyArchive, [day, '2028-03-08'])
            .map(row => [row.id, row.date]), [['legacy-series-1-2028-03-07', '2028-03-08']]);
          return reopened;
        },
        async publish(condition) {
          assert.equal(condition.mode, 'separate');
          assert.equal(condition.revision, current.revision);
          assert.equal(condition.session, current.session);
          assert.equal(condition.snapshotHash, canonicalJsonSha256(current.snapshot));
          assert.equal(condition.checkpoint, undefined);
          published++;
          return { workspaceId: 'separate' };
        },
        async discard() { discarded++; },
      };
    },
  };
  try {
    const review = previewV2(json, owner, current);
    await assert.rejects(restoreV2(review, { ...owner, workspace: 'wrong' }, store), /different workspace owner/u);
    assert.deepEqual(await restoreV2(review, owner, store), { workspaceId: 'separate' });
    await assert.rejects(restoreV2(review, owner, store), /changed after/u);
    const stale = previewV2(json, owner, current);
    current.revision++;
    await assert.rejects(restoreV2(stale, owner, store), /changed after/u);
    const switched = previewV2(json, owner, current);
    const idle = async () => {};
    const hooks = { stopJobs: idle, clearViews: idle, flush: idle, close: idle };
    await sessions.leave(current.session, hooks);
    await sessions.leave(sessions.open({ ...identity, uid: 'other' }), hooks);
    current.session = sessions.open(identity);
    await assert.rejects(restoreV2(switched, owner, store), /changed after/u);
    alter = true;
    await assert.rejects(restoreV2(previewV2(json, owner, current), owner, store), /did not match/u);
    assert.deepEqual({ writes, reads, published, discarded }, { writes: 2, reads: 1, published: 1, discarded: 1 });
    assert.deepEqual(current.snapshot, base());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('replacement blocks active Focus and empty input, and hands off a private undo checkpoint to atomic publish', async () => {
  const json = createV2(fixture(), owner, source);
  const current = { snapshot: base(), revision: 1, session: new Sessions().open(identity) };
  const store: PortableV2RestoreStore = {
    fresh: base,
    async current() { return current; },
    async stage(destination) {
      return {
        async close() {},
        async reopen() { return destination; },
        async publish(condition) {
          assert.equal(condition.mode, 'replace');
          assert.deepEqual(condition.checkpoint, current.snapshot);
          assert.notEqual(condition.checkpoint, current.snapshot);
          return { workspaceId: 'active', undoId: 'checkpoint-a' };
        },
        async discard() { assert.fail('Stage unexpectedly discarded'); },
      };
    },
  };
  current.snapshot.focusClock = { at: source.createdAt, timer: {
    running: true, mode: 'Custom', phase: 'focus', secondsLeft: 900, totalSeconds: 900, elapsedSeconds: 0,
    subjectId: '', calendarSessionId: null, taskTitle: '', miniVisible: false, cycleCount: 0,
    completionModalOpen: false, lastCompletedMinutes: 0,
  } };
  await assert.rejects(restoreV2(previewV2(json, owner, current), owner, store, 'replace'), /Finish or reset/u);
  delete current.snapshot.focusClock;
  await assert.rejects(restoreV2(previewV2(createV2(base(), owner, source), owner, current), owner, store, 'replace'), /empty backup/u);
  assert.deepEqual(await restoreV2(previewV2(json, owner, current), owner, store, 'replace'),
    { workspaceId: 'active', undoId: 'checkpoint-a' });
});
