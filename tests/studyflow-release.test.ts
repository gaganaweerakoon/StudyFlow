import { hasOverlaySession, overlayDisplay } from '../src/utils/focusOverlay';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';

import {
  DEFAULT_PIP_PRIVACY,
  captureComposerSubmission,
  effectiveExcludedChannels,
  isImeComposingEvent,
  normalizePipPrivacy,
  planFailedDraftRestore,
} from '../src/assistant/pipComposerLogic';
import {
  MAX_FOCUS_SECONDS,
  createFocusRunId,
  endFocusBreakState,
  reconcileFocusTimer,
  recordFocusCompletionOnce,
  stampRunningWallClock,
  takeFocusBreakState,
} from '../src/utils/focusTimerLogic';
import {
  applyNoteEditAction,
  createNoteHistory,
  detectActiveFormats,
  pushNoteHistory,
  redoNoteHistory,
  undoNoteHistory,
} from '../src/components/notes/noteEditorLogic';
import {
  executeSafeDatabaseImport,
  hasSqliteMagicHeader,
  inspectSqliteDatabaseBytes,
  normalizeOvernightSleepSessions,
} from '../src/desktop/databaseImport';
import {
  APP_VERSION,
  RELEASE_CHANGELOG,
  buildUpdateNotificationId,
  compareSemver,
  formatBytes,
  formatDownloadSpeed,
  isAllowedGitHubUrl,
  isNewerVersion,
  nextUpdateBackoffMs,
  parseLatestJsonMetadata,
} from '../src/updater/updateLogic';
import type { FocusTimerState } from '../src/context/AppContext';
import type { StudySession } from '../src/types/studyflow';

// ---------------------------------------------------------------------------
// 1. Pip Composer & Inline Privacy
// ---------------------------------------------------------------------------
test('Pip composer captures draft synchronously, blocks duplicates and empty sends', () => {
  const captured = captureComposerSubmission({
    draft: '  Summarize chapter 4  ',
    attachments: [{ id: 'a1', name: 'notes.pdf', type: 'application/pdf', size: 1024 } as never],
    pinnedMentions: {},
    dismissedChannels: [],
    skipScopeForTurn: false,
    busy: false,
    locked: false,
  });
  assert.ok(captured);
  assert.equal(captured.text, 'Summarize chapter 4');
  assert.equal(captured.attachments.length, 1);

  assert.equal(
    captureComposerSubmission({
      draft: '   ',
      attachments: [],
      pinnedMentions: {},
      dismissedChannels: [],
      skipScopeForTurn: false,
      busy: false,
      locked: false,
    }),
    null,
  );
  assert.equal(
    captureComposerSubmission({
      draft: 'Duplicate send',
      attachments: [],
      pinnedMentions: {},
      dismissedChannels: [],
      skipScopeForTurn: false,
      busy: true,
      locked: false,
    }),
    null,
  );
});

test('Pip IME guard detects active composition across browsers', () => {
  assert.equal(isImeComposingEvent({ nativeEvent: { isComposing: true }, key: 'Enter' }), true);
  assert.equal(isImeComposingEvent({ nativeEvent: { isComposing: false }, keyCode: 229, key: 'Enter' }), true);
  assert.equal(isImeComposingEvent({ nativeEvent: { isComposing: false }, key: 'Process' }), true);
  assert.equal(isImeComposingEvent({ nativeEvent: { isComposing: false }, keyCode: 13, key: 'Enter' }), false);
});

test('Pip failed message restore never overwrites newer typed draft', () => {
  const emptyDraft = planFailedDraftRestore({ currentDraft: '   ', failedPrompt: 'Original question' });
  assert.equal(emptyDraft.mode, 'replace_composer');
  assert.equal(emptyDraft.nextComposerDraft, 'Original question');

  const newerDraft = planFailedDraftRestore({
    currentDraft: 'Next question I started typing',
    failedPrompt: 'Original question',
  });
  assert.equal(newerDraft.mode, 'inline_edit');
  assert.equal(newerDraft.nextComposerDraft, 'Next question I started typing');
});

test('Pip privacy defaults disable recurring send modal and enforce persistent exclusions', () => {
  const defaults = normalizePipPrivacy(undefined);
  assert.deepEqual(defaults, DEFAULT_PIP_PRIVACY);
  assert.equal(defaults.confirmBeforeSend, false);

  const restricted = normalizePipPrivacy({ study: false, notes: false, files: true });
  // History must automatically disable when another group is excluded
  assert.equal(restricted.history, false);
  const excluded = effectiveExcludedChannels(['focus'], restricted);
  assert.ok(excluded.includes('calendar'));
  assert.ok(excluded.includes('tasks'));
  assert.ok(excluded.includes('syllabus'));
  assert.ok(excluded.includes('notes'));
  assert.ok(excluded.includes('focus'));
});

// ---------------------------------------------------------------------------
// 2. Focus Timer Authoritative Wall-Clock Engine
// ---------------------------------------------------------------------------
function makeRunningTimer(overrides: Partial<FocusTimerState> = {}): FocusTimerState {
  return {
    mode: 'Pomodoro',
    phase: 'focus',
    running: true,
    secondsLeft: 25 * 60,
    totalSeconds: 25 * 60,
    elapsedSeconds: 0,
    subjectId: 'subj-1',
    taskTitle: 'Physics revision',
    cycleCount: 1,
    miniVisible: false,
    completionModalOpen: false,
    lastCompletedMinutes: 0,
    ...overrides,
  };
}

test('Focus timer reconciles wall-clock time accurately across sleep/resume and restarts', () => {
  const t0 = 1_700_000_000_000;
  const started = stampRunningWallClock(
    makeRunningTimer({ runId: createFocusRunId(t0) }),
    t0,
  );
  // Simulate 5-minute sleep with zero JS interval ticks
  const tSleepWake = t0 + 300_000;
  const reconciled = reconcileFocusTimer(started, tSleepWake);
  assert.equal(reconciled.secondsLeft, 20 * 60);
  assert.equal(reconciled.elapsedSeconds, 300);
  assert.equal(reconciled.running, true);

  // A late wake-up must never count the Pomodoro break as study time.
  const tOvertime = t0 + 27 * 60_000;
  const finished = reconcileFocusTimer(reconciled, tOvertime);
  assert.equal(finished.secondsLeft, 0);
  assert.equal(finished.elapsedSeconds, 25 * 60);
  assert.equal(finished.running, false);
  assert.equal(finished.completionModalOpen, true);
  assert.deepEqual(reconcileFocusTimer(finished, tOvertime + 60_000), finished);
  for (const mode of ['Countdown', 'Custom'] as const) {
    const overtime = reconcileFocusTimer({ ...reconciled, mode }, tOvertime);
    assert.equal(overtime.secondsLeft, 0);
    assert.equal(overtime.elapsedSeconds, 27 * 60);
    assert.equal(overtime.running, true);
  }
});

test('Focus break expiry restores paused focus session without silently auto-starting', () => {
  const t0 = 1_700_000_000_000;
  const running = stampRunningWallClock(makeRunningTimer({ secondsLeft: 900, elapsedSeconds: 600 }), t0);
  const onBreak = takeFocusBreakState(running, 5, t0);
  assert.equal(onBreak.phase, 'break');
  assert.equal(onBreak.running, true);
  assert.equal(onBreak.secondsLeft, 300);

  // 6 minutes later, break expired -> restores paused focus
  const afterBreak = reconcileFocusTimer(onBreak, t0 + 360_000);
  assert.equal(afterBreak.phase, 'focus');
  assert.equal(afterBreak.running, false);
  assert.equal(afterBreak.secondsLeft, 900);

  // Manual early end of break also preserves focus timer cleanly
  const manualEnd = endFocusBreakState(onBreak, 1500, t0 + 60_000);
  assert.equal(manualEnd.phase, 'focus');
  assert.equal(manualEnd.running, false);
  assert.equal(manualEnd.secondsLeft, 900);
});

test('Stopwatch caps at MAX_FOCUS_SECONDS (10 hours)', () => {
  const t0 = 1_700_000_000_000;
  const sw = stampRunningWallClock(
    makeRunningTimer({ mode: 'Stopwatch', secondsLeft: 0, totalSeconds: 0, elapsedSeconds: 0 }),
    t0,
  );
  const after12h = reconcileFocusTimer(sw, t0 + 12 * 3600 * 1000);
  assert.equal(after12h.elapsedSeconds, MAX_FOCUS_SECONDS);
  assert.equal(after12h.running, false);
});

test('Focus completion is recorded strictly once per authoritative runId', () => {
  const runId = 'focus-run-unique-1';
  const first = recordFocusCompletionOnce([], { runId, completedRunIds: [] }, { id: runId, minutes: 25 });
  assert.equal(first.recorded, true);
  assert.equal(first.history.length, 1);
  assert.ok(first.completedRunIds.includes(runId));

  const duplicate = recordFocusCompletionOnce(
    first.history,
    { runId, completedRunIds: first.completedRunIds },
    { id: runId, minutes: 25 },
  );
  assert.equal(duplicate.recorded, false);
  assert.equal(duplicate.history.length, 1);
});

// ---------------------------------------------------------------------------
// 3. Notes Office/Paint-Style Ribbon Logic
// ---------------------------------------------------------------------------
test('Notes editor supports undo/redo history and preserves Sinhala & English text', () => {
  let hist = createNoteHistory('Initial note — සිංහල සටහන්');
  hist = pushNoteHistory(hist, 'Updated note — සිංහල සටහන්');
  hist = pushNoteHistory(hist, 'Third edit — සිංහල සටහන්');
  assert.equal(hist.present, 'Third edit — සිංහල සටහන්');

  hist = undoNoteHistory(hist);
  assert.equal(hist.present, 'Updated note — සිංහල සටහන්');

  hist = undoNoteHistory(hist);
  assert.equal(hist.present, 'Initial note — සිංහල සටහන්');

  hist = redoNoteHistory(hist);
  assert.equal(hist.present, 'Updated note — සිංහල සටහන්');
});

test('Notes ribbon transforms apply formatting, headings, alignment, tables, equations, and detect active state', () => {
  const base = 'Hello සිංහල world';
  const bolded = applyNoteEditAction(base, 6, 11, { type: 'bold' });
  assert.equal(bolded.content, 'Hello **සිංහල** world');

  const activeBold = detectActiveFormats(bolded.content, bolded.selectionStart, bolded.selectionEnd);
  assert.equal(activeBold.bold, true);

  const colored = applyNoteEditAction('Term', 0, 4, { type: 'textColor', color: '#e11d48' });
  assert.equal(colored.content, '[color=#e11d48]Term[/color]');

  const highlighted = applyNoteEditAction('Key', 0, 3, { type: 'highlight', color: '#fef08a' });
  assert.equal(highlighted.content, '[hl=#fef08a]Key[/hl]');

  const underlined = applyNoteEditAction('Focus', 0, 5, { type: 'underline' });
  assert.equal(underlined.content, '++Focus++');

  const aligned = applyNoteEditAction('Centered title', 0, 14, { type: 'align', align: 'center' });
  assert.equal(aligned.content, '[align=center] Centered title');

  const heading = applyNoteEditAction('Chapter One', 0, 11, { type: 'style', style: 'h2' });
  assert.equal(heading.content, '## Chapter One');
  assert.equal(detectActiveFormats(heading.content, 5, 5).style, 'h2');

  const table = applyNoteEditAction('', 0, 0, { type: 'insertTable', rows: 2, cols: 3 });
  assert.ok(table.content.includes('| Column 1 | Column 2 | Column 3 |'));

  const eq = applyNoteEditAction('', 0, 0, { type: 'insertEquation', latex: 'E = mc^2', display: 'block' });
  assert.ok(eq.content.includes('$$\nE = mc^2\n$$'));

  const callout = applyNoteEditAction('', 0, 0, { type: 'insertCallout', kind: 'tip', text: 'Check units' });
  assert.ok(callout.content.includes('Check units'));
});

// ---------------------------------------------------------------------------
// 4. SQLite Database Import Validation, Migration & Rollback
// ---------------------------------------------------------------------------
test('SQLite import validates real v2 database, strips cloud sync, and normalizes overnight sleep', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const sampleWorkspace = {
    subjects: [{ id: 's1', code: 'CS101', name: 'Algorithms', instructor: '', color: '#e11d48', icon: 'code', totalHours: 2, weeklyTargetHours: 4, lastStudied: 'Today', nextExamDate: '', nextExamTitle: '', currentGrade: 'A', targetGrade: 'A', chapters: [] }],
    tasks: [{ id: 't1', title: 'Lab 1', subjectId: 's1', dueDate: '2026-12-20', dueLabel: 'Dec 20', priority: 'high', status: 'todo', estimatedMinutes: 45, description: '', subtasks: [] }],
    goals: [],
    notes: [{ id: 'n1', folderId: 'f1', subjectId: 's1', title: 'සිංහල Note', updatedAt: 'Today', pinned: false, content: 'Hello', tags: [], linkedResources: [], attachments: [], pdfHighlights: [] }],
    flashcards: [],
    exams: [],
    focusHistory: [],
    nativeCalendarSync: { enabled: true },
    preferences: {
      name: 'Gagana',
      googleAccount: { email: 'user@example.com' },
      pipCheckIns: { enabled: true, phoneDelivery: true },
    },
    sessions: [
      { id: 'am', date: '2026-12-17', dayIndex: 3, title: 'Sleep', status: 'upcoming', startHour: 0, durationHours: 5, blockType: 'sleep', subjectId: '', countsTowardStudy: false },
      { id: 'pm', date: '2026-12-17', dayIndex: 3, title: 'Sleep', status: 'upcoming', startHour: 23, durationHours: 1, blockType: 'sleep', subjectId: '', countsTowardStudy: false },
    ],
  };

  db.run('CREATE TABLE documents (name TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL)');
  db.run('INSERT INTO documents VALUES (?, ?, ?)', ['workspace', 3, JSON.stringify(sampleWorkspace)]);
  const bytes = db.export();
  db.close();

  assert.equal(hasSqliteMagicHeader(bytes), true);
  const inspected = await inspectSqliteDatabaseBytes(bytes, 'backup.studyflow.sqlite');
  assert.equal(inspected.format, 'studyflow-v2');
  assert.equal(inspected.integrityStatus, 'ok');
  assert.equal(inspected.counts.subjects, 1);
  assert.equal(inspected.counts.tasks, 1);
  assert.equal(inspected.counts.notes, 1);
  assert.equal(inspected.counts.sessions, 1);
  assert.equal(inspected.mergedSleepPairs, 1);
  assert.equal(inspected.workspace.sessions[0].startHour, 23);
  assert.equal(inspected.workspace.sessions[0].durationHours, 6);
  // Cloud/Google fields stripped cleanly
  assert.equal('googleAccount' in (inspected.workspace.preferences as unknown as Record<string, unknown>), false);
  assert.equal('nativeCalendarSync' in (inspected.workspace as unknown as Record<string, unknown>), false);
  assert.equal((inspected.workspace.preferences.pipCheckIns as { phoneDelivery?: boolean }).phoneDelivery, false);
});

test('SQLite import migrates legacy v1 relational tables safely', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE subjects (id TEXT PRIMARY KEY, name TEXT, code TEXT, color TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, subject_id TEXT, status TEXT, due_date TEXT);
    CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, content TEXT, subject_id TEXT);
    INSERT INTO subjects VALUES ('math', 'Calculus', 'MATH201', '#3b82f6');
    INSERT INTO tasks VALUES ('tk1', 'Problem Set 2', 'math', 'todo', '2026-12-22');
    INSERT INTO notes VALUES ('nt1', 'Limits', 'Limit definition', 'math');
  `);
  const bytes = db.export();
  db.close();

  const inspected = await inspectSqliteDatabaseBytes(bytes, 'legacy.sqlite');
  assert.equal(inspected.format, 'studyflow-legacy-v1');
  assert.equal(inspected.counts.subjects, 1);
  assert.equal(inspected.counts.tasks, 1);
  assert.equal(inspected.counts.notes, 1);
});

test('SQLite import rejects corrupt bytes and non-StudyFlow schemas', async () => {
  const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(hasSqliteMagicHeader(garbage), false);
  await assert.rejects(() => inspectSqliteDatabaseBytes(garbage, 'corrupt.sqlite'), /not a valid SQLite/i);

  const SQL = await initSqlJs();
  const unrelated = new SQL.Database();
  unrelated.run('CREATE TABLE random_unrelated_table (id INTEGER PRIMARY KEY, label TEXT)');
  unrelated.run('INSERT INTO random_unrelated_table VALUES (1, "not studyflow")');
  const unrelatedBytes = unrelated.export();
  unrelated.close();

  await assert.rejects(
    () => inspectSqliteDatabaseBytes(unrelatedBytes, 'other.sqlite'),
    /Incompatible SQLite schema/i,
  );
});

test('SQLite safe import executes atomic replacement and rolls back cleanly on commit failure', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE documents (name TEXT PRIMARY KEY, revision INTEGER, data TEXT)');
  db.run('INSERT INTO documents VALUES (?, ?, ?)', [
    'workspace',
    1,
    JSON.stringify({ subjects: [], tasks: [{ id: 'new', title: 'Imported', subjectId: '', dueDate: '', dueLabel: '', priority: 'medium', status: 'todo', estimatedMinutes: 30, description: '', subtasks: [] }], goals: [], notes: [], sessions: [], preferences: { name: 'Imported User' } }),
  ]);
  const bytes = db.export();
  db.close();
  const inspected = await inspectSqliteDatabaseBytes(bytes, 'new.studyflow.sqlite');

  // 1. Happy path
  let storedData: unknown = { preferences: { name: 'Original User' }, tasks: [] };
  let revision = 4;
  const stages: string[] = [];
  const okResult = await executeSafeDatabaseImport({
    inspected,
    host: {
      flush: async () => {},
      getRevision: () => revision,
      hasPending: () => false,
      isBusy: () => false,
      saveExact: async (next) => {
        storedData = next;
        revision += 1;
        return revision;
      },
      inspect: async () => ({ revision, data: storedData as never }),
    },
    createRollbackBackup: async (rev) => `/backups/StudyFlow-rollback-rev${rev}.studyflow.sqlite`,
    onStage: (stage) => stages.push(stage),
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.rollbackBackupPath, '/backups/StudyFlow-rollback-rev4.studyflow.sqlite');
  assert.equal(okResult.newRevision, 5);
  assert.ok(stages.includes('backing_up') && stages.includes('committing') && stages.includes('complete'));

  // 2. Simulated failure during commit -> verifies automatic rollback restores original workspace
  const originalSnapshot = { preferences: { name: 'Safe Original' }, tasks: [{ id: 'keep' }] };
  let liveStore: unknown = originalSnapshot;
  let saveAttempts = 0;
  const failedResult = await executeSafeDatabaseImport({
    inspected,
    host: {
      flush: async () => {},
      getRevision: () => 10,
      hasPending: () => false,
      isBusy: () => false,
      inspect: async () => ({ revision: 10, data: originalSnapshot as never }),
      saveExact: async (next) => {
        saveAttempts += 1;
        if (saveAttempts === 1) {
          throw new Error('Simulated disk I/O failure during switch');
        }
        liveStore = next;
        return 11;
      },
    },
    createRollbackBackup: async () => '/backups/StudyFlow-rollback-10.studyflow.sqlite',
  });

  assert.equal(failedResult.ok, false);
  assert.equal(failedResult.rolledBack, true);
  assert.match(failedResult.error ?? '', /Simulated disk I\/O failure/);
  assert.deepEqual(liveStore, originalSnapshot);
});

test('Overnight sleep normalizer is idempotent', () => {
  const rows: StudySession[] = [
    { id: 'am', date: '2026-12-31', dayIndex: 3, title: 'Sleep', status: 'upcoming', startHour: 0, durationHours: 5, blockType: 'sleep', subjectId: '' },
    { id: 'pm', date: '2026-12-31', dayIndex: 3, title: 'Sleep', status: 'upcoming', startHour: 23, durationHours: 1, blockType: 'sleep', subjectId: '' },
  ];
  const once = normalizeOvernightSleepSessions(rows);
  assert.equal(once.sessions.length, 1);
  assert.equal(once.sessions[0].durationHours, 6);
  assert.equal(once.mergedPairs, 1);
  const twice = normalizeOvernightSleepSessions(once.sessions);
  assert.deepEqual(twice.sessions, once.sessions);
  assert.equal(twice.mergedPairs, 0);
});

// ---------------------------------------------------------------------------
// 5. Signed Updater, Semver, Backoff & Strict GitHub URL Policy
// ---------------------------------------------------------------------------
test('Updater, desktop builds and changelog agree on the release version', () => {
  assert.equal(APP_VERSION, '2.5.1');
  for (const v of ['2.2.1','2.2.2','2.2.3','2.2.4','2.2.5','2.2.6','2.2.7','2.3.0','2.4.0','2.4.1','2.5.0']) assert.equal(isNewerVersion(APP_VERSION, v), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.2.0'), true);
  assert.equal(readFileSync('.studyflow-preview/src/updater/updateLogic.ts', 'utf8'), readFileSync('src/updater/updateLogic.ts', 'utf8'));
  assert.equal(RELEASE_CHANGELOG[0].version, APP_VERSION);
  for (const file of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/tauri.offline.conf.json']) {
    const manifest = JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
    assert.equal(manifest.version, APP_VERSION, file);
  }
  for (const file of ['Cargo.toml', 'Cargo.lock']) {
    const cargo = readFileSync(new URL('../src-tauri/' + file, import.meta.url), 'utf8');
    assert.equal(cargo.match(/^name = "studyflow"\r?\nversion = "([^"]+)"/m)?.[1], APP_VERSION, file);
  }
});

test('Updater semver comparison handles prereleases and versions accurately', () => {
  assert.equal(isNewerVersion(APP_VERSION, '2.1.6'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.5'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.4'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.3'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.2'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.1'), true);
  assert.equal(isNewerVersion(APP_VERSION, APP_VERSION), false);
  assert.equal(isNewerVersion(APP_VERSION, '2.1.0'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.0.2'), true);
  assert.equal(isNewerVersion(APP_VERSION, '2.0.1'), true);
  assert.equal(compareSemver('2.0.0', '2.0.0-alpha.4'), 1);
  assert.equal(compareSemver('2.0.1', '2.0.0'), 1);
  assert.equal(compareSemver('2.0.0', '2.0.0'), 0);
  assert.equal(compareSemver('1.9.9', '2.0.0'), -1);
  assert.equal(isNewerVersion('2.0.1', '2.0.0'), true);
  assert.equal(isNewerVersion('2.0.0-rc.1', '2.0.0'), false);
});

test('Updater backoff grows exponentially and caps cleanly', () => {
  const b1 = nextUpdateBackoffMs(1);
  const b2 = nextUpdateBackoffMs(2);
  const b10 = nextUpdateBackoffMs(10);
  assert.ok(b2 > b1);
  assert.ok(b10 <= 6 * 60 * 60 * 1000);
  assert.equal(buildUpdateNotificationId('2.1.0'), 'studyflow-update-2.1.0');
});

test('Updater manifest parser enforces HTTPS and non-empty Ed25519 signature', () => {
  const valid = parseLatestJsonMetadata({
    version: '2.1.0',
    notes: 'Bug fixes',
    pub_date: '2026-12-20T00:00:00Z',
    platforms: {
      'windows-x86_64': {
        url: 'https://github.com/gaganaweerakoon/StudyFlow/releases/download/v2.1.0/StudyFlow-Offline_2.1.0_x64-setup.exe',
        signature: 'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZQ==',
        size: 18_450_123,
      },
    },
  });
  assert.equal(valid.version, '2.1.0');
  assert.equal(valid.sizeBytes, 18_450_123);

  // Must reject insecure HTTP URL
  assert.throws(
    () =>
      parseLatestJsonMetadata({
        version: '2.1.0',
        platforms: {
          'windows-x86_64': {
            url: 'http://github.com/gaganaweerakoon/StudyFlow/releases/download/v2.1.0/setup.exe',
            signature: 'sig',
          },
        },
      }),
    /HTTPS/i,
  );

  // Must reject unsigned manifest
  assert.throws(
    () =>
      parseLatestJsonMetadata({
        version: '2.1.0',
        platforms: {
          'windows-x86_64': {
            url: 'https://github.com/gaganaweerakoon/StudyFlow/releases/download/v2.1.0/setup.exe',
            signature: '   ',
          },
        },
      }),
    /signature/i,
  );
});

test('External GitHub URL allowlist blocks non-StudyFlow, HTTP, and lookalike URLs', () => {
  assert.equal(isAllowedGitHubUrl('https://github.com/gaganaweerakoon/StudyFlow'), true);
  assert.equal(isAllowedGitHubUrl('https://github.com/gaganaweerakoon/StudyFlow/releases/latest'), true);
  assert.equal(isAllowedGitHubUrl('http://github.com/gaganaweerakoon/StudyFlow'), false);
  assert.equal(isAllowedGitHubUrl('https://github.com/gaganaweerakoon/StudyFlowEvil'), false);
  assert.equal(isAllowedGitHubUrl('https://evil.example.com/gaganaweerakoon/StudyFlow'), false);
  assert.equal(isAllowedGitHubUrl('javascript:alert(1)'), false);
  assert.equal(formatBytes(15 * 1024 * 1024), '15.0 MB');
  assert.equal(formatDownloadSpeed(2 * 1024 * 1024), '2.0 MB/s');
});

test('Overlay follows the session through immediate pause, break, sleep, overtime and review', () => {
  const at = 1700000000000;
  const running = stampRunningWallClock(makeRunningTimer(), at);
  assert.equal(hasOverlaySession(makeRunningTimer({running:false})), false);
  assert.equal(hasOverlaySession({...running, running:false}), true);
  assert.equal(overlayDisplay(running, at).value, '25:00');
  const paused = stampRunningWallClock({...reconcileFocusTimer(running, at + 42000), running:false}, at + 42000);
  assert.equal(hasOverlaySession(paused), true);
  assert.equal(overlayDisplay(paused, at + 74000).value, '24:18');
  assert.equal(overlayDisplay(paused, at + 74000).label, 'Paused');
  const rest = takeFocusBreakState(paused, 5, at + 74000);
  assert.equal(overlayDisplay(rest, at + 84000).value, '04:50');
  const pausedBreak = stampRunningWallClock({...reconcileFocusTimer(rest, at+84000),running:false}, at+84000);
  assert.equal(hasOverlaySession(pausedBreak),true);
  assert.equal(overlayDisplay(pausedBreak, at+124000).label, 'Break paused');
  assert.equal(overlayDisplay(pausedBreak, at+124000).value, '04:50');
  const resumed = stampRunningWallClock({...endFocusBreakState(pausedBreak),running:true}, at+124000);
  const afterSleep = at+124000+1962000;
  assert.equal(overlayDisplay(resumed, afterSleep).value, '00:00');
  assert.equal(overlayDisplay(resumed, afterSleep).label, 'Completed');
  assert.equal(overlayDisplay(resumed, afterSleep).elapsed, reconcileFocusTimer(resumed,afterSleep).elapsedSeconds);
  for (const mode of ['Countdown', 'Custom'] as const) {
    const clock = { ...resumed, mode };
    assert.equal(overlayDisplay(clock, afterSleep).value, '+08:24');
    assert.equal(overlayDisplay(clock, afterSleep).elapsed, reconcileFocusTimer(clock, afterSleep).elapsedSeconds);
  }
  assert.equal(overlayDisplay({...paused,completionModalOpen:true},afterSleep).label,'Completed');
  assert.equal(overlayDisplay({...running,mode:'Stopwatch'},at+5130000).value,'01:25:30');
});

test('restore refuses a missing safety copy and checks the reopened content',async()=>{
  const sample = {subjects:[],tasks:[],goals:[],notes:[],sessions:[],preferences:{name:'fixture'}};
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE documents(name text, data text)');
  db.run("INSERT INTO documents VALUES('workspace',?)",[JSON.stringify(sample)]);
  const inspected = await inspectSqliteDatabaseBytes(db.export(),'qa.sqlite');
  db.close();
  let writes=0;
  const host = {flush:async()=>{}, getRevision:()=>1, hasPending:()=>false, isBusy:()=>false,
    saveExact:async()=>{writes++;return 2;},inspect:async()=>({revision:2,data:{...sample,tasks:[{}]} as never})};
  for (const createRollbackBackup of [async()=>null,async()=>{throw Error('access denied');}]) {
    assert.equal((await executeSafeDatabaseImport({inspected,host,createRollbackBackup})).ok,false);
    assert.equal(writes,0);
  }
  const result=await executeSafeDatabaseImport({inspected,host,createRollbackBackup:async()=>'safety.sqlite'});
  assert.equal(writes,1);
  assert.equal(result.ok,false);
  assert.match(result.error!,/verification failed/);
});
