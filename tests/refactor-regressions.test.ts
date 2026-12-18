import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import {
  executeSafeDatabaseImport,
  inspectSqliteDatabaseBytes,
  type DatabaseImportHost,
} from '../src/desktop/databaseImport';
import { snapshotWriter, WorkspaceFencedError } from '../src/desktop/storage';
import { validateWorkspaceStructure } from '../src/domain/workspaceValidation';
import { hydrateFocusClock, hydrateWorkspaceSubjects } from '../src/domain/workspaceHydration';
import { resolveWorkspaceCapabilities } from '../src/domain/capabilities';
import { buildFocusInterval, buildLiveFocusMetricEntry, buildSwitchHistoryEntry } from '../src/domain/focusLifecycle';
import {
  companionSwitchCalendarFingerprint,
  companionSwitchCalendarTime,
  planCompanionFocusSwitch,
} from '../src/companion/focusSwitch';
import { studyRecord } from '../src/utils/studyRecords';
import { focusCredits } from '../src/utils/focusCredits';
import { activeIntervals } from '../src/study/intervals';
import { studyChart } from '../src/utils/workspaceMetrics';
import { computeWorkspaceDiagnostics } from '../src/assistant/workspaceDiagnostics';
import { collectRewards, rewardLedgerPoints } from '../src/utils/rewards';
import { recordFocusCompletionOnce } from '../src/utils/focusTimerLogic';
import type { FocusTimerState, WorkspaceSnapshot } from '../src/domain/workspaceTypes';
import type { FocusHistoryItem, StudySession, Subject, TaskItem } from '../src/types/studyflow';

function sumDaySeconds(log: FocusHistoryItem, zone: string): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const part of focusCredits(log, zone)) {
    totals[part.day] = Math.round(((totals[part.day] ?? 0) + part.seconds) * 1000) / 1000;
  }
  return totals;
}

async function buildV2SqliteBytes(payload: Record<string, unknown>, revision = 1): Promise<Uint8Array> {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('CREATE TABLE documents (name TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL);');
  db.run('INSERT INTO documents (name, revision, data) VALUES (?, ?, ?);', ['workspace', revision, JSON.stringify(payload)]);
  const bytes = db.export();
  db.close();
  return bytes;
}

function makeSubject(id = 'sub-math'): Subject {
  return {
    id,
    name: 'Combined Mathematics',
    code: 'MATH',
    color: '#4F46E5',
    icon: 'sigma',
    instructor: 'Synth Instructor',
    totalHours: 0,
    weeklyTargetHours: 6,
    lastStudied: '2026-04-10',
    nextExamDate: '2026-06-01',
    nextExamTitle: 'Term Exam',
    targetGrade: 'A',
    currentGrade: 'A',
    chapters: [
      {
        id: 'ch-1',
        title: 'Calculus',
        topics: [
          {
            id: 'top-1',
            title: 'Integration',
            completed: false,
            confidence: 3,
            difficulty: 'medium',
            revisionStatus: 'in_review',
          },
        ],
      },
    ],
  };
}

function makeMinimalSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    theme: 'light',
    accentColor: '#4F46E5',
    density: 'compact',
    dashboardWidgets: [],
    subjects: [makeSubject()],
    tasks: [],
    sessions: [],
    goals: [],
    folders: [{ id: 'notes', name: 'Notes' }],
    notes: [],
    decks: [],
    flashcards: [],
    exams: [],
    quizzes: [],
    focusHistory: [],
    challenges: [],
    xpPoints: 0,
    notifications: [],
    preferences: {
      name: 'Synthetic Student',
      email: '',
      major: 'Engineering',
      pomodoroFocusMin: 25,
      pomodoroBreakMin: 5,
      breaksEnabled: true,
      autoStartBreaks: false,
      ambientSound: 'None',
      desktopNotifications: false,
      examReminders: false,
      weeklyDigest: false,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: true,
      localBackupAuto: true,
      calendarZone: 'Asia/Colombo',
    },
    ...overrides,
  };
}

test('Defect 1: rejects malformed subjects without chapters and focusClock without timer before replacement; accepted data reopens safely', async () => {
  const missingChapters = {
    ...makeMinimalSnapshot(),
    subjects: [{ id: 'sub-bad', name: 'Physics', code: 'PHY', color: '#10B981' }],
  };
  assert.throws(
    () => validateWorkspaceStructure(missingChapters),
    /missing a valid chapters array/i,
  );

  const badSubjectsBytes = await buildV2SqliteBytes(missingChapters as unknown as Record<string, unknown>);
  await assert.rejects(
    () => inspectSqliteDatabaseBytes(badSubjectsBytes, 'bad-subjects.sqlite'),
    /missing a valid chapters array/i,
  );

  const missingTimer = {
    ...makeMinimalSnapshot(),
    focusClock: { at: Date.now() },
  };
  assert.throws(
    () => validateWorkspaceStructure(missingTimer),
    /focusClock is missing a valid timer/i,
  );

  const badClockBytes = await buildV2SqliteBytes(missingTimer as unknown as Record<string, unknown>);
  await assert.rejects(
    () => inspectSqliteDatabaseBytes(badClockBytes, 'bad-clock.sqlite'),
    /focusClock is missing a valid timer/i,
  );

  // Accepted valid data inspects cleanly and reopens safely via hydration helpers
  const validSnapshot = makeMinimalSnapshot({
    focusClock: {
      at: Date.parse('2026-04-10T10:00:00.000Z'),
      timer: {
        mode: 'Custom',
        phase: 'focus',
        secondsLeft: 600,
        totalSeconds: 1500,
        elapsedSeconds: 900,
        running: false,
        subjectId: 'sub-math',
        taskTitle: 'Synthetic Drills',
        cycleCount: 0,
        miniVisible: false,
        completionModalOpen: false,
        lastCompletedMinutes: 0,
      },
    },
  });
  const goodBytes = await buildV2SqliteBytes(validSnapshot as unknown as Record<string, unknown>);
  const inspected = await inspectSqliteDatabaseBytes(goodBytes, 'valid.sqlite');
  assert.equal(inspected.counts.subjects, 1);

  const reopenedSubjects = hydrateWorkspaceSubjects(inspected.workspace.subjects);
  assert.equal(reopenedSubjects.length, 1);
  assert.ok(Array.isArray(reopenedSubjects[0].chapters));

  const reopenedTimer = hydrateFocusClock(inspected.workspace.focusClock, {
    subjectId: 'sub-math',
    taskTitle: '',
    desktop: true,
    interruptedFocusRecovery: true,
  });
  assert.equal(reopenedTimer.elapsedSeconds, 900);
  assert.equal(reopenedTimer.running, false);

  // Defensive hydration also never crashes even on legacy unvalidated snapshots
  const defensiveTimer = hydrateFocusClock({ at: 1234 } as unknown as WorkspaceSnapshot['focusClock'], {
    subjectId: 'sub-math',
    taskTitle: 'Fallback',
    desktop: true,
    interruptedFocusRecovery: true,
  });
  assert.equal(defensiveTimer.phase, 'focus');
  assert.equal(defensiveTimer.running, false);
});

test('Defect 2: post-commit verification failure fences writer, blocks stale edits, preserves backup, and never claims unchanged without proof', async () => {
  let diskRevision = 5;
  let diskSnapshot = makeMinimalSnapshot({ xpPoints: 100 });
  let corruptedRead = false;

  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', diskRevision, {
    load: async () => ({
      revision: diskRevision,
      // Simulate corrupted / mismatched post-commit readback
      data: corruptedRead ? makeMinimalSnapshot({ xpPoints: 999999 }) : diskSnapshot,
    }),
    save: async (_doc, revision, data) => {
      diskRevision = revision + 1;
      diskSnapshot = data;
      return diskRevision;
    },
  });

  const incomingSnapshot = makeMinimalSnapshot({ xpPoints: 250 });
  const incomingBytes = await buildV2SqliteBytes(incomingSnapshot as unknown as Record<string, unknown>);
  const inspected = await inspectSqliteDatabaseBytes(incomingBytes, 'incoming.sqlite');

  const host: DatabaseImportHost = {
    getRevision: () => writer.getRevision(),
    flush: () => writer.flush(),
    hasPending: () => writer.hasPending(),
    isBusy: () => writer.isBusy(),
    saveExact: async (snapshot) => {
      const nextRev = await writer.saveExact(snapshot);
      corruptedRead = true;
      return nextRev;
    },
    inspect: () => writer.inspect(),
    fence: (reason) => writer.fence(reason),
    isFenced: () => writer.isFenced(),
  };

  const backupPath = '/tmp/synthetic-backups/pre-import-rev5.sqlite';
  const result = await executeSafeDatabaseImport({
    inspected,
    host,
    createRollbackBackup: async () => backupPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, false);
  assert.equal(result.requiresReload, true);
  assert.equal(result.rollbackBackupPath, backupPath);
  assert.equal(writer.isFenced(), true);

  // Stale writes from the old renderer must be blocked once fenced
  await assert.rejects(() => writer.save(makeMinimalSnapshot({ xpPoints: 101 })), WorkspaceFencedError);
  await assert.rejects(() => writer.saveExact(makeMinimalSnapshot({ xpPoints: 102 })), WorkspaceFencedError);
});

test('Defect 3: 23:30:00 to 00:30:59 switch in Asia/Colombo preserves 3,659 seconds as 1,800 + 1,859', () => {
  const zone = 'Asia/Colombo';
  const startedAtMs = Date.parse('2026-04-10T23:30:00+05:30');
  const endedAtMs = Date.parse('2026-04-11T00:30:59+05:30');
  const elapsedSeconds = Math.round((endedAtMs - startedAtMs) / 1000);
  assert.equal(elapsedSeconds, 3659);

  const outgoingTimer: FocusTimerState = {
    mode: 'Custom',
    phase: 'focus',
    secondsLeft: 0,
    totalSeconds: 7200,
    elapsedSeconds,
    running: true,
    startedAtMs,
    runId: 'run-colombo-switch',
    activeSpans: [{ start: startedAtMs, end: endedAtMs }],
    subjectId: 'sub-math',
    taskTitle: 'Overnight Problem Set',
    calendarSessionId: 'sess-prev',
    cycleCount: 0,
    miniVisible: false,
    completionModalOpen: false,
    lastCompletedMinutes: 0,
  };

  // Desktop switch path via buildSwitchHistoryEntry
  const desktopEntry = buildSwitchHistoryEntry({
    id: 'desktop-switch-1',
    timer: outgoingTimer,
    elapsedSeconds,
    endedAtMs,
    zone,
    localCompletedDay: '2026-04-11',
  });
  assert.ok(desktopEntry);
  assert.ok(desktopEntry.interval);
  assert.equal(Math.round(desktopEntry.durationMinutes * 60), 3659);
  assert.deepEqual(sumDaySeconds(desktopEntry, zone), {
    '2026-04-10': 1800,
    '2026-04-11': 1859,
  });

  // Companion switch path via planCompanionFocusSwitch
  const localEnd = new Date(endedAtMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const targetDate = `${localEnd.getFullYear()}-${pad(localEnd.getMonth() + 1)}-${pad(localEnd.getDate())}`;
  const targetStartHour = localEnd.getHours() + localEnd.getMinutes() / 60;
  const targetSession: StudySession = {
    id: 'sess-next',
    subjectId: 'sub-math',
    title: 'Next Block',
    date: targetDate,
    dayIndex: (localEnd.getDay() + 6) % 7,
    startHour: targetStartHour,
    durationHours: 1,
    status: 'upcoming',
    blockType: 'study',
    countsTowardStudy: true,
  };
  const targetTime = companionSwitchCalendarTime(targetSession)!;
  const fingerprint = companionSwitchCalendarFingerprint(targetSession)!;
  const plan = planCompanionFocusSwitch({
    request: {
      id: '11111111-2222-4333-8444-555555555555',
      authority: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:1',
      outgoing: {
        startedAtMs,
        calendarSessionId: 'sess-prev',
        phase: 'focus',
        running: true,
      },
      target: {
        id: targetSession.id,
        startAtMs: targetTime.startAtMs,
        durationMinutes: targetTime.durationMinutes,
        fingerprint,
      },
    },
    current: outgoingTimer,
    candidates: [targetSession],
    activeSubjectIds: new Set(['sub-math']),
    now: endedAtMs,
    localCompletedDay: '2026-04-11',
    zone,
  });

  assert.ok(plan);
  assert.ok(plan.history?.interval);
  assert.equal(Math.round(plan.history.durationMinutes * 60), 3659);
  assert.deepEqual(sumDaySeconds(plan.history, zone), {
    '2026-04-10': 1800,
    '2026-04-11': 1859,
  });
  assert.equal(plan.timer.activeSpans, undefined);
});

test('Defect 4: editing only the task on a 23:30:00.456 session with 20m work, 20m pause, 20m work preserves pause and 20/20 daily split', () => {
  const zone = 'Asia/Colombo';
  const startIso = '2026-04-10T23:30:00.456+05:30';
  const breakStartIso = '2026-04-10T23:50:00.456+05:30';
  const breakEndIso = '2026-04-11T00:10:00.456+05:30';
  const endIso = '2026-04-11T00:30:00.456+05:30';
  const startedAtMs = Date.parse(startIso);
  const endedAtMs = Date.parse(endIso);
  const now = endedAtMs + 60_000;

  const taskB: TaskItem = {
    id: 'task-b',
    subjectId: 'sub-math',
    title: 'Renamed Task B',
    status: 'todo',
    priority: 'medium',
    dueDate: '2026-04-12',
    dueLabel: 'Apr 12',
    estimatedMinutes: 60,
    description: 'Synthetic replacement task',
    subtasks: [],
  };

  const original: FocusHistoryItem = {
    id: 'fh-paused-midnight',
    subjectId: 'sub-math',
    taskId: 'task-a',
    taskTitle: 'Original Task',
    mode: 'Custom',
    source: 'pc',
    startedAtMs,
    endedAtMs,
    durationMinutes: 40,
    completedAt: '2026-04-11',
    qualityRating: 4,
    interval: {
      subjectId: 'sub-math',
      source: 'pc',
      zone,
      start: new Date(startedAtMs).toISOString(),
      end: new Date(endedAtMs).toISOString(),
      breaks: [{ start: new Date(breakStartIso).toISOString(), end: new Date(breakEndIso).toISOString() }],
    },
  };

  // Verify initial split is 20m (1200s) on 2026-04-10 and 20m (1200s) on 2026-04-11
  assert.deepEqual(sumDaySeconds(original, zone), {
    '2026-04-10': 1200,
    '2026-04-11': 1200,
  });

  // User opens StudyRecordEditor, changes ONLY the task (date/time/seconds remain untouched)
  const edited = studyRecord(
    original.id,
    {
      date: '2026-04-10',
      time: '23:30:00',
      seconds: 40 * 60,
      subjectId: 'sub-math',
      task: taskB,
      zone,
    },
    original,
    now,
  );

  assert.equal(edited.taskId, 'task-b');
  assert.equal(edited.taskTitle, 'Renamed Task B');
  assert.equal(edited.startedAtMs, startedAtMs);
  assert.equal(edited.endedAtMs, endedAtMs);
  assert.ok(edited.interval);
  assert.equal(edited.interval.breaks.length, 1);
  assert.deepEqual(edited.interval.breaks, original.interval!.breaks);
  assert.deepEqual(sumDaySeconds(edited, zone), {
    '2026-04-10': 1200,
    '2026-04-11': 1200,
  });
});

test('Defect 5: completed 150-minute plan with no logged time shows zero recorded in Pip, Analytics, and Dashboard', () => {
  const today = '2026-04-10';
  const subject = makeSubject('sub-math');
  const completedUnloggedBlock: StudySession = {
    id: 'sess-150m',
    subjectId: subject.id,
    title: 'Long Revision Block',
    date: today,
    dayIndex: 4,
    startHour: 9,
    durationHours: 2.5, // 150 minutes
    status: 'completed',
    blockType: 'study',
    countsTowardStudy: true,
  };

  // Dashboard & Analytics via studyChart(..., { creditCompletedBlocks: false })
  const dailyChart = studyChart('daily', [completedUnloggedBlock], [], {
    creditCompletedBlocks: false,
    date: new Date(today + 'T12:00:00'),
  });
  assert.equal(dailyChart[0].actual, 0);
  assert.equal(dailyChart[0].planned, 2.5);

  const weeklyChart = studyChart('weekly', [completedUnloggedBlock], [], {
    creditCompletedBlocks: false,
    date: new Date(today + 'T12:00:00'),
  });
  const totalActualHours = weeklyChart.reduce((sum, day) => sum + day.actual, 0);
  assert.equal(totalActualHours, 0);

  // Pip workspace diagnostics
  const diagnostics = computeWorkspaceDiagnostics(
    {
      subjects: [subject],
      tasks: [],
      sessions: [completedUnloggedBlock],
      goals: [],
      exams: [],
      notes: [],
      decks: [],
      flashcards: [],
      quizzes: [],
      focusHistory: [],
    },
    today,
    14,
  );
  assert.equal(diagnostics.recordedStudyHoursToday, 0);
  assert.equal(diagnostics.focusMinutesLogged, 0);
  assert.equal(diagnostics.todayPlannedHours, 2.5);
});

test('Defect 6: 23:30-00:30 live timer credits today 30 minutes before and after saving, with no duplicate rewards', () => {
  const zone = 'Asia/Colombo';
  const startedAtMs = Date.parse('2026-04-10T23:30:00+05:30');
  const nowAt0030 = Date.parse('2026-04-11T00:30:00+05:30');
  const elapsedSeconds = 3600; // 60 minutes total: 30m yesterday + 30m today
  const yesterday = '2026-04-10';
  const today = '2026-04-11';
  const todayNoon = new Date(today + 'T12:00:00');
  const yesterdayNoon = new Date(yesterday + 'T12:00:00');

  const liveTimer: FocusTimerState = {
    mode: 'Custom',
    phase: 'focus',
    secondsLeft: 0,
    totalSeconds: 3600,
    elapsedSeconds,
    running: true,
    startedAtMs,
    runId: 'run-overnight-live',
    activeSpans: [{ start: startedAtMs, end: nowAt0030 }],
    subjectId: 'sub-math',
    taskTitle: 'Overnight Study',
    calendarSessionId: null,
    cycleCount: 0,
    miniVisible: false,
    completionModalOpen: false,
    lastCompletedMinutes: 0,
  };

  // BEFORE SAVING: live metric entry splits 30m to yesterday and 30m to today
  const liveMetric = buildLiveFocusMetricEntry(liveTimer, elapsedSeconds, today, zone);
  assert.ok(liveMetric.interval);
  assert.deepEqual(sumDaySeconds(liveMetric, zone), {
    [yesterday]: 1800,
    [today]: 1800,
  });

  const beforeTodayChart = studyChart('daily', [], [], {
    creditCompletedBlocks: false,
    date: todayNoon,
    liveFocus: liveTimer,
    zone,
    precise: true,
  });
  const beforeYesterdayChart = studyChart('daily', [], [], {
    creditCompletedBlocks: false,
    date: yesterdayNoon,
    liveFocus: liveTimer,
    zone,
    precise: true,
  });
  assert.equal(beforeTodayChart[0].actual, 0.5); // 30 minutes
  assert.equal(beforeYesterdayChart[0].actual, 0.5); // 30 minutes

  // AFTER SAVING: exact same 30m / 30m split
  const savedEntry: FocusHistoryItem = {
    id: liveTimer.runId!,
    startedAtMs,
    endedAtMs: nowAt0030,
    source: 'pc',
    subjectId: liveTimer.subjectId,
    taskTitle: liveTimer.taskTitle,
    calendarSessionId: null,
    mode: liveTimer.mode,
    interval: buildFocusInterval(liveTimer, elapsedSeconds, { zone, now: nowAt0030 }),
    durationMinutes: elapsedSeconds / 60,
    completedAt: today,
    qualityRating: 5,
  };
  const afterTodayChart = studyChart('daily', [], [savedEntry], {
    creditCompletedBlocks: false,
    date: todayNoon,
    zone,
    precise: true,
  });
  assert.equal(afterTodayChart[0].actual, 0.5); // 30 minutes

  // Even if liveTimer is still briefly present alongside savedEntry with the same runId, no double counting occurs
  const dedupedTodayChart = studyChart('daily', [], [savedEntry], {
    creditCompletedBlocks: false,
    date: todayNoon,
    liveFocus: liveTimer,
    zone,
    precise: true,
  });
  assert.equal(dedupedTodayChart[0].actual, 0.5);

  // Rewards must NOT duplicate for the saved focus entry
  const ledgerOnce = collectRewards({}, [], [savedEntry], [], {}, new Date(nowAt0030).toISOString());
  const ledgerTwice = collectRewards(ledgerOnce, [], [savedEntry], [], {}, new Date(nowAt0030).toISOString());
  assert.equal(Object.keys(ledgerOnce).length, 0); // focus XP is awarded once by focusLedger, not double-granted in rewardLedger
  assert.equal(rewardLedgerPoints(ledgerOnce), 0);
  assert.equal(rewardLedgerPoints(ledgerTwice), 0);
});

test('Recovery, periodic checkpoints, and history editing are independent of offlineAchievements', () => {
  const standardCaps = resolveWorkspaceCapabilities({ offlineAchievements: false });
  assert.equal(standardCaps.offlineAchievements, false);
  assert.equal(standardCaps.interruptedFocusRecovery, true);
  assert.equal(standardCaps.periodicTimerCheckpoints, true);
  assert.equal(standardCaps.historyRecordEditing, true);
});

test('End-to-end synthetic scenario: 9,000s pending -> restart -> backup -> restore -> correct to 9,900s with one record and unchanged pending task', async () => {
  const zone = 'Asia/Colombo';
  const pendingTask: TaskItem = {
    id: 'task-synth-pending',
    subjectId: 'sub-math',
    title: 'Synthetic Calculus Problem Sheet',
    status: 'todo',
    priority: 'high',
    dueDate: '2026-04-15',
    dueLabel: 'Apr 15',
    estimatedMinutes: 180,
    description: 'Pending task that must remain todo',
    subtasks: [],
  };

  const startedAtMs = Date.parse('2026-04-10T14:00:00+05:30');
  const checkpointAtMs = startedAtMs + 9000 * 1000; // 16:30:00+05:30 (2h 30m = 9,000s)

  const runningBeforeCrash: FocusTimerState = {
    mode: 'Custom',
    phase: 'focus',
    secondsLeft: 1800,
    totalSeconds: 10800,
    elapsedSeconds: 9000,
    running: true,
    startedAtMs,
    runId: 'run-synth-9000',
    activeSpans: [{ start: startedAtMs, end: checkpointAtMs }],
    subjectId: 'sub-math',
    taskId: pendingTask.id,
    taskTitle: pendingTask.title,
    calendarSessionId: null,
    cycleCount: 0,
    miniVisible: false,
    completionModalOpen: false,
    lastCompletedMinutes: 0,
  };

  // Step 1: Restart with offlineAchievements = false — recovery must still freeze the 9,000s pending run
  const caps = resolveWorkspaceCapabilities({ offlineAchievements: false });
  const afterRestartTimer = hydrateFocusClock(
    { at: checkpointAtMs, timer: runningBeforeCrash },
    {
      subjectId: 'sub-math',
      taskTitle: '',
      desktop: true,
      interruptedFocusRecovery: caps.interruptedFocusRecovery,
      now: checkpointAtMs + 600_000,
    },
  );
  assert.equal(afterRestartTimer.running, false);
  assert.equal(afterRestartTimer.elapsedSeconds, 9000);
  assert.equal(afterRestartTimer.taskId, pendingTask.id);

  const restartedSnapshot = makeMinimalSnapshot({
    tasks: [pendingTask],
    focusClock: { at: checkpointAtMs, timer: afterRestartTimer },
  });

  // Step 2: Backup to SQLite bytes
  const backupBytes = await buildV2SqliteBytes(restartedSnapshot as unknown as Record<string, unknown>, 12);

  // Step 3: Restore into a fresh desktop store via inspectSqliteDatabaseBytes + executeSafeDatabaseImport
  let storedRev = 1;
  let storedData = makeMinimalSnapshot({ tasks: [] });
  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', storedRev, {
    load: async () => ({ revision: storedRev, data: storedData }),
    save: async (_doc, rev, data) => {
      storedRev = rev + 1;
      storedData = data;
      return storedRev;
    },
  });

  const inspected = await inspectSqliteDatabaseBytes(backupBytes, 'synth-backup.sqlite');
  const importResult = await executeSafeDatabaseImport({
    inspected,
    host: {
      getRevision: () => writer.getRevision(),
      flush: () => writer.flush(),
      hasPending: () => writer.hasPending(),
      isBusy: () => writer.isBusy(),
      saveExact: (snap) => writer.saveExact(snap),
      inspect: () => writer.inspect(),
      fence: (reason) => writer.fence(reason),
      isFenced: () => writer.isFenced(),
    },
    createRollbackBackup: async () => '/tmp/synth-rollback.sqlite',
  });
  assert.equal(importResult.ok, true);
  assert.equal(importResult.requiresReload, true);

  // Reopen restored workspace
  const restored = (await writer.inspect())!.data;
  const restoredTimer = hydrateFocusClock(restored.focusClock, {
    subjectId: 'sub-math',
    taskTitle: '',
    desktop: true,
    interruptedFocusRecovery: caps.interruptedFocusRecovery,
    now: checkpointAtMs + 900_000,
  });
  assert.equal(restoredTimer.elapsedSeconds, 9000);

  // Step 4: Log the pending 9,000s run once, then correct to 9,900s (2h 45m = 165m) without marking task done
  const initialLogged: FocusHistoryItem = {
    id: restoredTimer.runId!,
    startedAtMs,
    endedAtMs: checkpointAtMs,
    source: 'pc',
    subjectId: restoredTimer.subjectId,
    taskId: restoredTimer.taskId,
    taskTitle: restoredTimer.taskTitle,
    calendarSessionId: null,
    mode: restoredTimer.mode,
    interval: buildFocusInterval(restoredTimer, 9000, { zone, now: checkpointAtMs }),
    durationMinutes: 9000 / 60,
    completedAt: '2026-04-10',
    qualityRating: 4,
  };

  const once = recordFocusCompletionOnce(restored.focusHistory, restoredTimer, initialLogged);
  assert.equal(once.recorded, true);
  assert.equal(once.history.length, 1);

  // Correct the single record to 9,900 seconds (2 hours 45 minutes) while keeping task status unchanged ('todo')
  const correctedNow = startedAtMs + 10_000 * 1000;
  const correctedRecord = studyRecord(
    once.history[0].id,
    {
      date: '2026-04-10',
      time: '14:00:00',
      seconds: 9900,
      subjectId: 'sub-math',
      task: pendingTask,
      zone,
    },
    once.history[0],
    correctedNow,
  );

  const finalHistory = once.history.map((item) => (item.id === correctedRecord.id ? correctedRecord : item));
  const finalTasks = restored.tasks; // complete: false -> task stays pending

  assert.equal(finalHistory.length, 1);
  assert.equal(finalHistory[0].id, 'run-synth-9000');
  assert.equal(finalHistory[0].durationMinutes, 165);
  assert.ok(finalHistory[0].interval);
  const intervals = activeIntervals(finalHistory[0].interval, correctedNow)!;
  const totalSeconds = intervals.reduce((sum, span) => sum + (span.end - span.start) / 1000, 0);
  assert.equal(totalSeconds, 9900);
  assert.equal(finalTasks.length, 1);
  assert.equal(finalTasks[0].id, pendingTask.id);
  assert.equal(finalTasks[0].status, 'todo');
});

test('Offline import removes per-account sync data and rechecks the revision after IPC', async () => {
  const sample = makeMinimalSnapshot();
  sample.preferences.googleCalendarSyncByAccount = {};
  const bytes = await buildV2SqliteBytes({ ...sample });
  const inspected = await inspectSqliteDatabaseBytes(bytes, 'from-connected.sqlite');
  assert.equal('googleCalendarSyncByAccount' in inspected.workspace.preferences, false);
  assert.deepEqual(inspected.strippedCloudFields, ['Google Calendar sync history']);
  const connected = await inspectSqliteDatabaseBytes(bytes, 'connected.sqlite', { stripCloudIntegrations: false });
  assert.deepEqual(connected.workspace.preferences.googleCalendarSyncByAccount, {});

  let revision = 10;
  let writes = 0;
  const result = await executeSafeDatabaseImport({
    inspected,
    host: {
      flush: async () => {},
      hasPending: () => false,
      isBusy: () => false,
      getRevision: () => revision,
      inspect: async () => ({ revision: revision++, data: sample }),
      saveExact: async () => { writes++; return revision + 1; },
    },
    createRollbackBackup: async () => 'safety.sqlite',
  });
  assert.equal(writes, 0);
  assert.equal(result.proof, 'not_dispatched');
  assert.equal(result.rollbackBackupPath, 'safety.sqlite');
});
