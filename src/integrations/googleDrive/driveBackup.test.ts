import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceSnapshot } from '../../context/AppContext';
import {
  canonicalJsonSha256,
  computeDeterministicPdfNoteId,
  computePdfNoteContentHash,
  matchesCommittedPdfNote,
  PDF_NOTE_SCHEMA_VERSION,
  type PdfNoteRecoveryJournal,
} from '../../assistant/pdfNoteContinuation';
import { snapshotWriter } from '../../desktop/storage';
import { MockGoogleCalendarAdapter } from '../googleCalendar/mockAdapter';
import { createDefaultCalendarSyncLedger, executeCalendarSync } from '../googleCalendar/syncEngine';
import { GOOGLE_CALENDAR_APP_CREATED_SCOPE } from '../googleCalendar/types';
import { MOCK_GOOGLE_WORKSPACE_ACCOUNT, setMockGoogleWorkspaceConnection } from '../mockGoogleWorkspaceSession';
import {
  assertAppDataSpace,
  assertLeastPrivilegeDriveAuth,
  confirmDriveRestore,
  createAtomicExactWriterRestoreHandler,
  createDriveBackupVersion,
  listDriveBackups,
  prepareDriveRestorePreview,
} from './backupEngine';
import { MockGoogleDriveAppDataAdapter } from './mockAdapter';
import {
  buildRestoredWorkspaceSnapshot,
  computeAccountSubHash,
  serializeWorkspaceBackup,
} from './serializer';
import {
  DriveBackupError,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_DRIVE_APPDATA_SPACE,
} from './types';
import { parseAndValidateDriveBackup } from './validator';

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function fromBase64(b64: string): Buffer {
  return Buffer.from(b64, 'base64');
}

const SINHALA_PDF_RAW =
  '%PDF-1.4\n%StudyFlow Synthetic Sinhala Physics PDF\n1 0 obj << /Type /Catalog /Title (Waves) >> endobj\nstream\n0123456789ABCDEF-SINHALA-FIXTURE-BYTES\nendstream\n%%EOF\n';
const SINHALA_PDF_BASE64 = toBase64(SINHALA_PDF_RAW);

const JAPANESE_GERMAN_PDF_RAW =
  '%PDF-1.7\n%StudyFlow Synthetic World History & German Lit PDF\n2 0 obj << /Type /Catalog /Title (ModernHistory) >> endobj\nstream\nFEDCBA9876543210-WORLD-HISTORY-BYTES\nendstream\n%%EOF\n';
const JAPANESE_GERMAN_PDF_BASE64 = toBase64(JAPANESE_GERMAN_PDF_RAW);

function createSinhalaWorkspaceFixture(): WorkspaceSnapshot {
  return {
    theme: 'dark',
    accentColor: 'teal',
    density: 'comfortable',
    dashboardWidgets: [
      { id: 'today_schedule', label: 'Today', visible: true },
      { id: 'quick_focus', label: 'Focus', visible: true },
    ],
    subjects: [
      {
        id: 'sub-si-phys',
        name: 'භෞතික විද්‍යාව',
        code: 'PHY-AL',
        instructor: 'ආචාර්ය පෙරේරා',
        color: '#14b8a6',
        icon: 'sigma',
        totalHours: 24,
        weeklyTargetHours: 6,
        lastStudied: '2026-06-05',
        nextExamDate: '2026-08-12',
        nextExamTitle: 'උසස් පෙළ භෞතික විද්‍යාව I',
        targetGrade: 'A',
        currentGrade: 'A-',
        chapters: [
          {
            id: 'ch-si-1',
            title: 'තරංග හා දෝලන',
            topics: [
              {
                id: 'top-1',
                title: 'සරල අනුවර්තී චලිතය',
                completed: true,
                difficulty: 'medium',
                confidence: 4,
                revisionStatus: 'mastered',
              },
            ],
          },
        ],
      },
      {
        id: 'sub-si-chem',
        name: 'රසායන විද්‍යාව',
        code: 'CHM-AL',
        instructor: 'මහාචාර්ය සිල්වා',
        color: '#f59e0b',
        icon: 'flask',
        totalHours: 18,
        weeklyTargetHours: 5,
        lastStudied: '2026-06-04',
        nextExamDate: '2026-08-15',
        nextExamTitle: 'උසස් පෙළ රසායන විද්‍යාව I',
        targetGrade: 'A',
        currentGrade: 'B+',
        chapters: [],
      },
    ],
    tasks: [
      {
        id: 'task-si-1',
        title: 'පසුගිය විභාග ප්‍රශ්න පත්‍රය 2024 විසඳන්න',
        subjectId: 'sub-si-phys',
        dueDate: '2026-06-15',
        dueLabel: 'Jun 15',
        priority: 'high',
        status: 'todo',
        estimatedMinutes: 90,
        description: 'තරංග හා දෝලන කොටස',
        subtasks: [],
      },
    ],
    sessions: [
      {
        id: 'sess-si-1',
        subjectId: 'sub-si-phys',
        title: 'තරංග සමීකරණ පුනරීක්ෂණය',
        dayIndex: 0,
        date: '2026-06-08',
        startHour: 8.5,
        durationHours: 1.5,
        status: 'upcoming',
        blockType: 'study',
      },
    ],
    legacyArchive: {
      settings: [
        { key: 'theme_hint', value: 'warm' },
        { key: 'oauth_access_token', value: 'SENSITIVE_LEGACY_TOKEN_DO_NOT_BACKUP' },
        { key: 'gemini_api_key', value: 'SENSITIVE_API_KEY_DO_NOT_BACKUP' },
        { key: 'pdf_journal_receipt', value: 'SENSITIVE_JOURNAL_DO_NOT_BACKUP' },
      ],
    },
    removedOccurrences: ['recur-1:2026-06-01'],
    goals: [
      {
        id: 'goal-si-1',
        title: 'භෞතික විද්‍යාව පළමු පත්‍රය සම්පූර්ණ කිරීම',
        subjectId: 'sub-si-phys',
        target: 10,
        current: 6,
        unit: 'පත්‍ර',
        deadline: '2026-07-01',
        category: 'revision',
        milestones: [],
      },
    ],
    folders: [
      { id: 'folder-si-1', name: 'භෞතික විද්‍යා සටහන්', subjectId: 'sub-si-phys' },
    ],
    notes: [
      {
        id: 'note-si-pdf-1',
        folderId: 'folder-si-1',
        subjectId: 'sub-si-phys',
        title: 'තරංග හා දෝලන — සාරාංශය',
        updatedAt: '2026-06-05T10:00:00.000Z',
        pinned: true,
        content: '# තරංග හා දෝලන\nසරල අනුවර්තී චලිතය: a = -ω²x',
        tags: ['තරංග', 'PDF'],
        linkedResources: [],
        attachments: [],
        pdfHighlights: [
          {
            id: 'hl-si-1',
            page: 1,
            excerpt: 'සරල අනුවර්තී චලිතය',
            note: 'ප්‍රධාන සමීකරණය',
            color: 'amber',
          },
        ],
        pdf: {
          name: 'තරංග-හා-දෝලන.pdf',
          data: SINHALA_PDF_BASE64,
          marks: [
            {
              page: 1,
              kind: 'highlight',
              points: [
                [0.1, 0.2],
                [0.6, 0.2],
              ],
              text: 'තරංග සමීකරණය',
            },
          ],
          viewer: { page: 1, zoom: 1.25, rotation: 0 },
        },
      },
    ],
    decks: [
      {
        id: 'deck-si-1',
        subjectId: 'sub-si-phys',
        title: 'භෞතික විද්‍යා සූත්‍ර',
        description: 'මූලික සූත්‍ර',
        lastReviewed: '2026-06-05',
        retentionRate: 88,
      },
    ],
    flashcards: [
      {
        id: 'fc-si-1',
        deckId: 'deck-si-1',
        front: 'තරංග වේගය සූත්‍රය?',
        back: 'v = fλ',
        intervalDays: 4,
        easeFactor: 2.5,
        dueToday: false,
        nextReviewDate: '2026-06-10',
        reviewCount: 3,
        mastery: 'learning',
      },
    ],
    cardReviews: { 'fc-si-1': 3 },
    exams: [
      {
        id: 'exam-si-1',
        subjectId: 'sub-si-phys',
        title: 'උසස් පෙළ භෞතික විද්‍යාව I',
        date: '2026-08-12',
        time: '08:30',
        room: 'ශාලාව A',
        weightPercent: 50,
        prepProgress: 72,
        targetGrade: 'A',
        syllabusTopics: ['තරංග', 'දෝලන'],
        mockHistory: [],
      },
    ],
    quizzes: [],
    focusHistory: [
      {
        id: 'fh-si-1',
        subjectId: 'sub-si-phys',
        taskTitle: 'තරංග පුනරීක්ෂණය',
        completedAt: '2026-06-04T10:00:00.000Z',
        durationMinutes: 50,
        mode: 'Pomodoro',
        qualityRating: 5,
      },
    ],
    challenges: [],
    xpPoints: 420,
    notifications: [],
    // Excluded sensitive/transient fields seeded intentionally to verify stripping:
    pipWriteReceipts: {
      'a04-receipt-1': {
        summary: 'Saved PDF note',
        noteHash: 'secret-receipt-hash',
      },
    },
    previousWorkspace: {
      xpPoints: 9999,
      notes: [],
    } as unknown as WorkspaceSnapshot,
    focusClock: {
      at: 1749117900000,
      timer: {
        mode: 'Pomodoro',
        phase: 'focus',
        secondsLeft: 1200,
        totalSeconds: 1500,
        elapsedSeconds: 300,
        running: true,
        subjectId: 'sub-si-phys',
        taskTitle: 'තරංග',
        cycleCount: 1,
        miniVisible: false,
        completionModalOpen: false,
        lastCompletedMinutes: 0,
      },
    },
    companionOutreachLedger: {
      deliveredKeys: ['outreach-secret-1'],
      deliveredBatchIds: ['batch-secret-1'],
    },
    companionFollowUps: [],
    preferences: {
      name: 'සඳුන් පෙරේරා',
      email: 'synthetic.sinhala.student@example.test',
      major: 'භෞතික විද්‍යාව',
      dailyGoalHours: 4,
      weeklyGoalHours: 24,
      pomodoroFocusMin: 25,
      pomodoroBreakMin: 5,
      autoStartBreaks: false,
      ambientSound: 'Soft Rain',
      desktopNotifications: true,
      examReminders: true,
      weeklyDigest: false,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: true,
      localBackupAuto: false,
      appLanguage: 'si',
      googleAccount: {
        id: 'raw-google-profile-id-must-not-leak',
        email: 'synthetic.sinhala.student@example.test',
        name: 'Synthetic Student',
      },
      googleCalendarSync: {
        enabled: true,
        accountSub: 'raw-google-sub-must-not-leak',
        accountLabel: 'synthetic.sinhala.student@example.test',
        calendarId: 'dedicated-cal-id-1',
        calendarName: 'StudyFlow',
        timeZone: 'Asia/Colombo',
        categories: {
          studyBlocks: true,
          exams: true,
          sleepBlocks: false,
          freeBlocks: false,
          focusLogs: false,
        },
        syncedItems: {},
        lastSyncedAt: null,
        lastError: null,
      },
      pipCheckIns: {
        enabled: true,
        deviceToken: 'SENSITIVE_RELAY_TOKEN_DO_NOT_BACKUP',
      } as never,
      offlineFocusReceipts: {
        'offline-receipt-secret-1': 'imported',
      },
    },
  };
}

function createJapaneseGermanWorkspaceFixture(): WorkspaceSnapshot {
  return {
    theme: 'light',
    accentColor: 'indigo',
    density: 'compact',
    dashboardWidgets: [{ id: 'today_schedule', label: 'Today', visible: true }],
    subjects: [
      {
        id: 'sub-jp-hist',
        name: '世界史 — 近代史',
        code: 'HIST-201',
        instructor: '佐藤教授',
        color: '#6366f1',
        icon: 'brain',
        totalHours: 16,
        weeklyTargetHours: 4,
        lastStudied: '2026-06-06',
        nextExamDate: '2026-07-04',
        nextExamTitle: '世界史中間試験',
        targetGrade: 'A',
        currentGrade: 'A',
        chapters: [
          {
            id: 'ch-jp-1',
            title: '産業革命と市民革命',
            topics: [
              {
                id: 'top-jp-1',
                title: 'イギリスの産業革命',
                completed: true,
                difficulty: 'medium',
                confidence: 5,
                revisionStatus: 'mastered',
              },
            ],
          },
        ],
      },
      {
        id: 'sub-de-lit',
        name: 'Deutsche Literatur',
        code: 'GER-304',
        instructor: 'Prof. Weber',
        color: '#ec4899',
        icon: 'chart',
        totalHours: 12,
        weeklyTargetHours: 3,
        lastStudied: '2026-06-05',
        nextExamDate: '2026-07-10',
        nextExamTitle: 'Faust Klausur',
        targetGrade: 'A-',
        currentGrade: 'B+',
        chapters: [],
      },
    ],
    tasks: [
      {
        id: 'task-jp-1',
        title: '産業革命エッセイの下書きを完成させる',
        subjectId: 'sub-jp-hist',
        dueDate: '2026-06-20',
        dueLabel: 'Jun 20',
        priority: 'medium',
        status: 'in_progress',
        estimatedMinutes: 60,
        description: '近代史ゼミ課題',
        subtasks: [],
      },
      {
        id: 'task-de-1',
        title: 'Faust Szene I Analyse schreiben',
        subjectId: 'sub-de-lit',
        dueDate: '2026-06-22',
        dueLabel: 'Jun 22',
        priority: 'high',
        status: 'todo',
        estimatedMinutes: 75,
        description: 'Goethe Seminar',
        subtasks: [],
      },
    ],
    sessions: [
      {
        id: 'sess-jp-1',
        subjectId: 'sub-jp-hist',
        title: '近代史ゼミ発表準備',
        dayIndex: 2,
        date: '2026-06-10',
        startHour: 14,
        durationHours: 1.5,
        status: 'upcoming',
        blockType: 'study',
      },
    ],
    goals: [],
    folders: [{ id: 'folder-jp-1', name: '近代史資料', subjectId: 'sub-jp-hist' }],
    notes: [
      {
        id: 'note-jp-pdf-1',
        folderId: 'folder-jp-1',
        subjectId: 'sub-jp-hist',
        title: '近代史ノート — 産業革命と啓蒙思想',
        updatedAt: '2026-06-06T09:15:00.000Z',
        pinned: false,
        content: '# 産業革命\n18世紀後半のイギリスにおける技術革新。\n\n## Aufklärung\nKant: Sapere aude!',
        tags: ['世界史', 'Aufklärung'],
        linkedResources: [],
        attachments: [],
        pdfHighlights: [],
        pdf: {
          name: '近代史ノート.pdf',
          data: JAPANESE_GERMAN_PDF_BASE64,
          marks: [],
          viewer: { page: 1, zoom: 1, rotation: 0 },
        },
      },
    ],
    decks: [],
    flashcards: [],
    exams: [
      {
        id: 'exam-jp-1',
        subjectId: 'sub-jp-hist',
        title: '世界史中間試験',
        date: '2026-07-04',
        time: '10:00',
        room: '講義室 302',
        weightPercent: 40,
        prepProgress: 81,
        targetGrade: 'A',
        syllabusTopics: ['産業革命', '市民革命'],
        mockHistory: [],
      },
    ],
    quizzes: [],
    focusHistory: [],
    challenges: [],
    xpPoints: 185,
    notifications: [],
    preferences: {
      name: '高橋 陽菜',
      email: 'synthetic.jp.student@example.test',
      major: '人文学 / Geisteswissenschaften',
      dailyGoalHours: 3,
      weeklyGoalHours: 18,
      pomodoroFocusMin: 30,
      pomodoroBreakMin: 10,
      autoStartBreaks: true,
      ambientSound: 'None',
      desktopNotifications: false,
      examReminders: true,
      weeklyDigest: false,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: true,
      localBackupAuto: false,
      appLanguage: 'en',
      googleAccount: {
        id: 'local-device-profile-jp',
        email: 'synthetic.jp.student@example.test',
        name: 'Haruna Takahashi',
      },
    },
  };
}

test('shared mock connection only authorizes both services and preserves manual data on disconnect', async () => {
  const calendar = new MockGoogleCalendarAdapter(null);
  const drive = new MockGoogleDriveAppDataAdapter(null);
  const { accountSub, accountLabel } = MOCK_GOOGLE_WORKSPACE_ACCOUNT;

  setMockGoogleWorkspaceConnection(true, calendar, drive);
  assert.equal(calendar.hasMockSession(accountSub), true);
  assert.equal(drive.hasMockSession(accountSub), true);
  assert.deepEqual(calendar.getCallLog(), []);
  assert.deepEqual(drive.getCallLog(), []);
  assert.equal(drive.getStoredVersionCount(), 0);
  assert.deepEqual(await calendar.getAuthContext(), {
    accountSub, accountLabel, grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
  });
  assert.deepEqual(await drive.getAuthContext(), {
    accountSub, accountLabel, grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });

  const synced = await executeCalendarSync({
    transport: calendar,
    ledger: createDefaultCalendarSyncLedger('Asia/Colombo'),
    projected: [],
    excludedCounts: { sleep: 0, free: 0, nonStudy: 0, focusLogs: 0, cancelledOccurrences: 0 },
    timeZone: 'Asia/Colombo',
  });
  assert.equal(synced.ok, true);
  assert.ok(synced.ledger.calendarId);
  const manualBackup = await createDriveBackupVersion({
    transport: drive,
    expectedAccountSub: accountSub,
    workspace: createSinhalaWorkspaceFixture(),
  });
  assert.equal(manualBackup.ok, true);
  assert.equal(drive.getStoredVersionCount(accountSub), 1);
  calendar.clearCallLog();
  drive.clearCallLog();

  setMockGoogleWorkspaceConnection(false, calendar, drive);
  assert.equal(calendar.hasMockSession(accountSub), false);
  assert.equal(drive.hasMockSession(accountSub), false);
  assert.deepEqual(calendar.getCallLog(), []);
  assert.deepEqual(drive.getCallLog(), []);
  assert.ok(calendar.getCalendar(synced.ledger.calendarId));
  assert.equal(drive.getStoredVersionCount(accountSub), 1);
});

test('enforces least-privilege drive.appdata scope and appDataFolder space only', () => {
  assert.doesNotThrow(() =>
    assertLeastPrivilegeDriveAuth({
      accountSub: 'sub-valid-1',
      grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
    }),
  );

  for (const forbiddenScope of [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive.metadata.readonly',
  ]) {
    assert.throws(
      () =>
        assertLeastPrivilegeDriveAuth({
          accountSub: 'sub-valid-1',
          grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE, forbiddenScope],
        }),
      (err: unknown) => err instanceof DriveBackupError && err.code === 'scope_violation',
    );
  }

  assert.throws(
    () =>
      assertLeastPrivilegeDriveAuth({
        accountSub: 'sub-valid-1',
        grantedScopes: ['https://www.googleapis.com/auth/calendar.app.created'],
      }),
    (err: unknown) => err instanceof DriveBackupError && err.code === 'scope_violation',
  );

  assert.doesNotThrow(() => assertAppDataSpace(GOOGLE_DRIVE_APPDATA_SPACE));
  assert.throws(
    () => assertAppDataSpace('drive'),
    (err: unknown) => err instanceof DriveBackupError && err.code === 'space_violation',
  );
});

test('strictly excludes tokens, secrets, Pip chats/receipts, recovery journals, and Google identifiers while preserving Sinhala & Japanese/German PDF bytes', () => {
  const accountSub = 'synthetic-sub-exclusion-check';
  const sinhala = createSinhalaWorkspaceFixture();
  const serializedSi = serializeWorkspaceBackup({
    workspace: sinhala,
    accountSub,
    createdAt: '2026-06-07T08:00:00.000Z',
  });

  // Sensitive values & excluded keys must NEVER appear in serialized Drive backup JSON.
  for (const forbiddenSubstring of [
    accountSub,
    'raw-google-sub-must-not-leak',
    'synthetic.sinhala.student@example.test',
    'SENSITIVE_LEGACY_TOKEN_DO_NOT_BACKUP',
    'SENSITIVE_API_KEY_DO_NOT_BACKUP',
    'SENSITIVE_JOURNAL_DO_NOT_BACKUP',
    'SENSITIVE_RELAY_TOKEN_DO_NOT_BACKUP',
    'secret-receipt-hash',
    'outreach-secret-1',
    'batch-secret-1',
    'offline-receipt-secret-1',
    '"pipWriteReceipts"',
    '"previousWorkspace"',
    '"focusClock"',
    '"googleAccount"',
    '"googleCalendarSync"',
    '"pipCheckIns"',
    '"offlineFocusReceipts"',
    '"companionOutreachLedger"',
    '"companionFollowUps"',
  ]) {
    assert.equal(
      serializedSi.serialized.includes(forbiddenSubstring),
      false,
      `Serialized backup must NOT contain excluded token/identifier: ${forbiddenSubstring}`,
    );
  }

  // Safe legacy setting and hashed account binding must be present.
  assert.equal(serializedSi.envelope.accountBinding.subHash, computeAccountSubHash(accountSub));
  assert.deepEqual(serializedSi.envelope.payload.legacyArchive?.settings, [
    { key: 'theme_hint', value: 'warm' },
  ]);

  // Sinhala Unicode + PDF bytes preserved verbatim.
  const siNote = serializedSi.envelope.payload.notes[0];
  assert.equal(siNote.title, 'තරංග හා දෝලන — සාරාංශය');
  assert.equal(siNote.pdf?.data, SINHALA_PDF_BASE64);
  assert.equal(fromBase64(siNote.pdf!.data).toString('utf8'), SINHALA_PDF_RAW);
  assert.equal(serializedSi.envelope.stats.pdfNotes, 1);
  assert.equal(serializedSi.envelope.stats.pdfTotalBytes, Buffer.byteLength(SINHALA_PDF_RAW, 'utf8'));

  // Unrelated Japanese/German fixture also preserves Unicode + PDF bytes verbatim.
  const jp = createJapaneseGermanWorkspaceFixture();
  const serializedJp = serializeWorkspaceBackup({
    workspace: jp,
    accountSub,
    createdAt: '2026-06-07T08:05:00.000Z',
  });
  assert.equal(serializedJp.serialized.includes('synthetic.jp.student@example.test'), false);
  const jpNote = serializedJp.envelope.payload.notes[0];
  assert.equal(jpNote.title, '近代史ノート — 産業革命と啓蒙思想');
  assert.equal(jpNote.pdf?.data, JAPANESE_GERMAN_PDF_BASE64);
  assert.equal(fromBase64(jpNote.pdf!.data).toString('utf8'), JAPANESE_GERMAN_PDF_RAW);
});

test('rejects oversized backup before upload with zero transport upload calls', async () => {
  const accountSub = 'sub-oversize-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });

  const result = await createDriveBackupVersion({
    transport: adapter,
    workspace: createSinhalaWorkspaceFixture(),
    expectedAccountSub: accountSub,
    maxBytes: 512,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'size_limit_exceeded');
  }
  assert.equal(adapter.getStoredVersionCount(), 0);
  assert.equal(
    adapter.getCallLog().filter((c) => c.method === 'uploadVersion').length,
    0,
  );

  // Validator also rejects oversized downloaded payloads before parsing.
  assert.throws(
    () =>
      parseAndValidateDriveBackup({
        rawContent: 'x'.repeat(2048),
        expectedAccountSub: accountSub,
        maxBytes: 1024,
      }),
    (err: unknown) => err instanceof DriveBackupError && err.code === 'size_limit_exceeded',
  );
});

test('rejects upload receipt checksum/size mismatch and preserves retry idempotency key', async () => {
  const accountSub = 'sub-receipt-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });
  adapter.simulateReceiptMismatchOnNextUpload();

  const res = await createDriveBackupVersion({
    transport: adapter,
    workspace: createSinhalaWorkspaceFixture(),
    expectedAccountSub: accountSub,
  });

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.error.code, 'receipt_mismatch');
    assert.ok(res.retryIdempotencyKey);
  }
});

test('handles offline and revoked auth cleanly and recovers on reconnect', async () => {
  const accountSub = 'sub-offline-revoke-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });
  const ws = createSinhalaWorkspaceFixture();

  // Offline blocks backup and listing.
  adapter.setOffline(true);
  const offlineBackup = await createDriveBackupVersion({
    transport: adapter,
    workspace: ws,
    expectedAccountSub: accountSub,
  });
  assert.equal(offlineBackup.ok, false);
  if (!offlineBackup.ok) {
    assert.equal(offlineBackup.error.code, 'offline');
    assert.equal(offlineBackup.error.retryable, true);
  }
  const offlineList = await listDriveBackups({ transport: adapter, expectedAccountSub: accountSub });
  assert.equal(offlineList.ok, false);
  if (!offlineList.ok) assert.equal(offlineList.error.code, 'offline');

  // Reconnect online succeeds.
  adapter.setOffline(false);
  const onlineBackup = await createDriveBackupVersion({
    transport: adapter,
    workspace: ws,
    expectedAccountSub: accountSub,
  });
  assert.equal(onlineBackup.ok, true);

  // Revoke token -> fails cleanly with 'revoked'.
  adapter.revokeAuth();
  const revokedList = await listDriveBackups({ transport: adapter, expectedAccountSub: accountSub });
  assert.equal(revokedList.ok, false);
  if (!revokedList.ok) assert.equal(revokedList.error.code, 'revoked');

  // Reconnect with drive.appdata -> recovers existing version without data loss.
  adapter.switchAccount(accountSub, 'reconnected@example.test', [GOOGLE_DRIVE_APPDATA_SCOPE]);
  const recoveredList = await listDriveBackups({ transport: adapter, expectedAccountSub: accountSub });
  assert.equal(recoveredList.ok, true);
  if (recoveredList.ok) {
    assert.equal(recoveredList.versions.length, 1);
  }
});

test('retries the original Drive upload after local edits and a lost provider response', async () => {
  const accountSub = 'sub-lost-response-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });
  const ws = createSinhalaWorkspaceFixture();

  // Simulate upload succeeding on server then network dropping before receipt returns.
  adapter.simulateLostResponseOnNextUpload();
  const firstAttempt = await createDriveBackupVersion({
    transport: adapter,
    workspace: ws,
    expectedAccountSub: accountSub,
    createdAt: '2026-06-07T09:00:00.000Z',
  });
  assert.equal(firstAttempt.ok, false);
  assert.equal(adapter.getStoredVersionCount(accountSub), 1);
  if (firstAttempt.ok) return;
  assert.equal(firstAttempt.error.code, 'offline');
  assert.ok(firstAttempt.retryIdempotencyKey);
  assert.ok(firstAttempt.retryBackupId);

  assert.ok(firstAttempt.retryPrepared);
  const modifiedWs: WorkspaceSnapshot = { ...ws, xpPoints: ws.xpPoints + 50 };

  // The provider saved the original bytes. Local edits occurred while the receipt was lost.
  const retryAttempt = await createDriveBackupVersion({
    transport: adapter,
    workspace: modifiedWs,
    expectedAccountSub: accountSub,
    retryPrepared: firstAttempt.retryPrepared,
  });
  assert.equal(retryAttempt.ok, true);
  if (!retryAttempt.ok) return;
  assert.equal(retryAttempt.receipt.deduplicated, true);
  assert.equal(adapter.getStoredVersionCount(accountSub), 1);

  assert.equal(retryAttempt.payloadSha256, firstAttempt.retryPrepared.envelope.payloadSha256);

  // A later explicit backup saves the changed workspace as its own version.
  const secondVersion = await createDriveBackupVersion({
    transport: adapter,
    workspace: modifiedWs,
    expectedAccountSub: accountSub,
    createdAt: '2026-06-07T09:10:00.000Z',
  });
  assert.equal(secondVersion.ok, true);
  assert.equal(adapter.getStoredVersionCount(accountSub), 2);

  const listed = await listDriveBackups({ transport: adapter, expectedAccountSub: accountSub });
  assert.equal(listed.ok, true);
  if (listed.ok) {
    assert.equal(listed.versions.length, 2);
    assert.ok(listed.versions[0].createdAt >= listed.versions[1].createdAt);
  }
});

test('blocks wrong-account backup at preview and blocks account switch between preview and confirm (0 local writes)', async () => {
  const accountA = 'sub-account-alpha';
  const accountB = 'sub-account-beta';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub: accountA,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });

  const wsA = createSinhalaWorkspaceFixture();
  const wsB = createJapaneseGermanWorkspaceFixture();

  // Create valid backup bound to Account A.
  const backupA = await createDriveBackupVersion({
    transport: adapter,
    workspace: wsA,
    expectedAccountSub: accountA,
  });
  assert.equal(backupA.ok, true);
  if (!backupA.ok) return;

  // Even if Account A's serialized envelope somehow lands in Account B's appDataFolder,
  // Account B cannot preview or restore it because accountBinding.subHash fails.
  const serializedA = serializeWorkspaceBackup({ workspace: wsA, accountSub: accountA });
  const smuggledFileId = adapter.injectRawFile({
    accountSub: accountB,
    content: serializedA.serialized,
  });
  adapter.switchAccount(accountB, 'beta@example.test', [GOOGLE_DRIVE_APPDATA_SCOPE]);
  const wrongAccountPreview = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: smuggledFileId,
    expectedAccountSub: accountB,
    currentWorkspace: wsB,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(wrongAccountPreview.ok, false);
  if (!wrongAccountPreview.ok) {
    assert.equal(wrongAccountPreview.error.code, 'wrong_account');
  }

  // Switch back to Account A, open valid preview, then switch to Account B before confirm.
  adapter.switchAccount(accountA, 'alpha@example.test', [GOOGLE_DRIVE_APPDATA_SCOPE]);
  const previewA = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: backupA.receipt.driveFileId,
    expectedAccountSub: accountA,
    currentWorkspace: wsB,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(previewA.ok, true);
  if (!previewA.ok) return;

  adapter.switchAccount(accountB, 'beta@example.test', [GOOGLE_DRIVE_APPDATA_SCOPE]);
  let restoreCalls = 0;
  const confirmResult = await confirmDriveRestore({
    preview: previewA.preview,
    transport: adapter,
    currentAccountSub: accountB,
    currentWorkspace: wsB,
    currentRevision: 1,
    activeFocusRunning: false,
    applyAtomicRestore: async () => {
      restoreCalls += 1;
    },
  });
  assert.equal(confirmResult.ok, false);
  if (!confirmResult.ok) {
    assert.equal(confirmResult.error.code, 'wrong_account');
  }
  assert.equal(restoreCalls, 0);
});

test('keeps existing Pip memory local when backing up and restoring older mock Drive snapshots', async () => {
  const accountSub = 'synthetic-pip-memory';
  const workspace = createSinhalaWorkspaceFixture();
  const localMemory = { general: 'Synthetic preference kept on this device' };
  workspace.preferences.pipMemory = localMemory;
  workspace.preferences.pipMemoryEnabled = false;
  workspace.legacyArchive!.settings.push({ key: 'pip_memory', value: 'Synthetic legacy memory' });
  const backup = serializeWorkspaceBackup({ workspace, accountSub });
  assert.doesNotMatch(backup.serialized, /pipMemory|pip_memory|Synthetic preference|Synthetic legacy memory/);

  const olderEnvelope = structuredClone(backup.envelope);
  olderEnvelope.payload.preferences.pipMemory = { general: 'Synthetic incoming memory' };
  olderEnvelope.payload.preferences.pipMemoryEnabled = true;
  olderEnvelope.payload.legacyArchive!.settings.push({ key: 'pip_memory', value: 'Synthetic incoming legacy memory' });
  olderEnvelope.payloadSha256 = canonicalJsonSha256(olderEnvelope.payload);
  const downloaded = parseAndValidateDriveBackup({ rawContent: JSON.stringify(olderEnvelope), expectedAccountSub: accountSub });
  const restored = buildRestoredWorkspaceSnapshot(downloaded.envelope.payload, workspace);
  assert.equal(restored.preferences.pipMemoryEnabled, false);
  assert.deepEqual(restored.preferences.pipMemory, localMemory);
  assert.deepEqual(restored.legacyArchive?.settings, [{ key: 'theme_hint', value: 'warm' }]);

  const clean = createSinhalaWorkspaceFixture();
  const restoredWithoutMemory = buildRestoredWorkspaceSnapshot(downloaded.envelope.payload, clean);
  assert.equal(restoredWithoutMemory.preferences.pipMemory, undefined);
  assert.equal(restoredWithoutMemory.preferences.pipMemoryEnabled, undefined);
});

test('rejects malformed nested task, session, and recurrence records before any restore write', async () => {
  const accountSub = 'synthetic-nested-validation';
  const workspace = createSinhalaWorkspaceFixture();
  workspace.legacyArchive = {
    recurring_events: [{
      id: 4, title: 'Synthetic overnight lesson', weekdays: '0,2', valid_from: '2026-06-08',
      valid_until: null, start_time: '23:00', end_time: '01:00',
    }],
    recurrence_exceptions: [{ series_id: 4, date: '2026-06-10' }],
    recurrence_overrides: [{
      series_id: 4, occurrence_date: '2026-06-15', scheduled_date: '2026-06-16',
      start_time: '22:30', end_time: '00:30',
    }],
  };
  const transport = new MockGoogleDriveAppDataAdapter({ accountSub, grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE] });
  const valid = serializeWorkspaceBackup({ workspace, accountSub });
  const current = { transport, currentWorkspace: workspace, currentRevision: 1, activeFocusRunning: false };
  const prepare = (content: string) => prepareDriveRestorePreview({
    ...current, expectedAccountSub: accountSub, driveFileId: transport.injectRawFile({ accountSub, content }),
  });
  const validPreview = await prepare(valid.serialized);
  assert.equal(validPreview.ok, true);
  if (!validPreview.ok) return;

  const faults: Array<[string, (payload: typeof valid.envelope.payload) => void]> = [
    ['task status', payload => Object.assign(payload.tasks[0], { status: 'complete' })],
    ['subtask', payload => Object.assign(payload.tasks[0], { subtasks: [{ id: 'synthetic-subtask', done: 'yes' }] })],
    ['session time', payload => Object.assign(payload.sessions[0], { startHour: '23:00' })],
    ['session alarm', payload => Object.assign(payload.sessions[0], { alarms: { advanceNoticeMin: 20 } })],
    ['legacy task', payload => { payload.legacyArchive!.tasks = [{ id: 'invalid' }]; }],
    ['recurrence rule', payload => { payload.legacyArchive!.recurring_events[0].weekdays = '0,9'; }],
    ['recurrence exception', payload => { payload.legacyArchive!.recurrence_exceptions[0].date = '2026-06-31'; }],
    ['recurrence override', payload => { payload.legacyArchive!.recurrence_overrides[0].end_time = '25:00'; }],
    ['removed occurrence', payload => Object.assign(payload, { removedOccurrences: [42] })],
  ];
  let writes = 0;
  for (const [label, mutate] of faults) {
    const invalid = structuredClone(valid.envelope);
    mutate(invalid.payload);
    invalid.payloadSha256 = canonicalJsonSha256(invalid.payload);
    const preview = await prepare(JSON.stringify(invalid));
    assert.equal(preview.ok, false, label);
    if (!preview.ok) assert.equal(preview.error.code, 'corrupt_payload', label);

    const confirmed = await confirmDriveRestore({
      ...current, currentAccountSub: accountSub,
      preview: { ...validPreview.preview, envelope: invalid },
      applyAtomicRestore: async () => { writes += 1; },
    });
    assert.equal(confirmed.ok, false, label);
    if (!confirmed.ok) assert.equal(confirmed.error.code, 'corrupt_payload', label);
  }
  assert.equal(writes, 0);
});

test('rejects corrupt JSON, tampered checksum, invalid PDF base64, and unsupported newer schema with zero local writes', async () => {
  const accountSub = 'sub-corrupt-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });
  const localWs = createSinhalaWorkspaceFixture();
  const valid = serializeWorkspaceBackup({ workspace: localWs, accountSub });

  // 1. Corrupt JSON
  const corruptJsonId = adapter.injectRawFile({ accountSub, content: '{"format": "broken' });
  const r1 = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: corruptJsonId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.error.code, 'corrupt_json');

  // 2. Tampered payload (SHA-256 checksum mismatch)
  const tamperedEnvelope = structuredClone(valid.envelope);
  tamperedEnvelope.payload.xpPoints = 999999;
  const tamperedId = adapter.injectRawFile({
    accountSub,
    content: JSON.stringify(tamperedEnvelope),
  });
  const r2 = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: tamperedId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.error.code, 'checksum_mismatch');

  // 3. Invalid / corrupted PDF base64 inside payload (even with recomputed payloadSha256)
  const badPdfEnvelope = structuredClone(valid.envelope);
  badPdfEnvelope.payload.notes[0].pdf!.data = '%%%NOT_VALID_BASE64%%%';
  badPdfEnvelope.payloadSha256 = canonicalJsonSha256(badPdfEnvelope.payload);
  const badPdfId = adapter.injectRawFile({
    accountSub,
    content: JSON.stringify(badPdfEnvelope),
  });
  const r3 = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: badPdfId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(r3.ok, false);
  if (!r3.ok) assert.equal(r3.error.code, 'corrupt_payload');

  // 4. Unsupported newer schema version
  const futureSchemaEnvelope = {
    ...structuredClone(valid.envelope),
    schemaVersion: 99,
  };
  const futureId = adapter.injectRawFile({
    accountSub,
    content: JSON.stringify(futureSchemaEnvelope),
    schemaVersion: 99,
  });
  const r4 = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: futureId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: 1,
    activeFocusRunning: false,
  });
  assert.equal(r4.ok, false);
  if (!r4.ok) assert.equal(r4.error.code, 'unsupported_schema');
});

test('preview/cancel makes zero local writes; blocks stale preview, changed local workspace, active focus, and atomic storage failure', async () => {
  const accountSub = 'sub-guards-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });

  const backupWs = createSinhalaWorkspaceFixture();
  let localWs = createJapaneseGermanWorkspaceFixture();
  let storedSnapshot: WorkspaceSnapshot = structuredClone(localWs);
  let storedRevision = 4;
  let saveCalls = 0;
  let failNextSave = false;

  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', storedRevision, {
    load: async () => ({ revision: storedRevision, data: storedSnapshot }),
    save: async (_doc, rev, data) => {
      saveCalls += 1;
      if (failNextSave) {
        failNextSave = false;
        throw new Error('SIMULATED_ATOMIC_WRITE_FAILURE');
      }
      if (rev !== storedRevision) {
        throw new Error(`CAS_CONFLICT: expected ${storedRevision}, got ${rev}`);
      }
      storedRevision += 1;
      storedSnapshot = structuredClone(data);
      return storedRevision;
    },
  });

  let activeFocus = false;
  const applyAtomicRestore = createAtomicExactWriterRestoreHandler({
    exactWriter: writer,
    getCurrentWorkspace: () => localWs,
    isActiveFocusRunning: () => activeFocus,
    onCommitted: (restored) => {
      localWs = restored;
    },
  });

  const uploaded = await createDriveBackupVersion({
    transport: adapter,
    workspace: backupWs,
    expectedAccountSub: accountSub,
  });
  assert.equal(uploaded.ok, true);
  if (!uploaded.ok) return;

  // 1. Preview & Cancel -> 0 local writes.
  const previewRes = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: uploaded.receipt.driveFileId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
  });
  assert.equal(previewRes.ok, true);
  if (!previewRes.ok) return;
  assert.equal(previewRes.preview.hasUnsyncedLocalChanges, true);
  assert.equal(previewRes.preview.remoteStats.pdfNotes, 1);
  assert.equal(previewRes.preview.localStats.pdfNotes, 1);
  // Cancel: do nothing.
  assert.equal(saveCalls, 0);
  assert.equal(writer.getRevision(), 4);
  assert.equal(localWs.subjects[0].id, 'sub-jp-hist');

  // 2. Active focus timer running at confirm -> blocked, 0 local writes.
  activeFocus = true;
  const focusBlocked = await confirmDriveRestore({
    preview: previewRes.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: activeFocus,
    applyAtomicRestore,
  });
  assert.equal(focusBlocked.ok, false);
  if (!focusBlocked.ok) assert.equal(focusBlocked.error.code, 'active_focus_blocked');
  assert.equal(saveCalls, 0);
  activeFocus = false;

  // 3. Stale preview (local workspace content changed after preview opened) -> blocked, 0 local writes.
  const mutatedLocal: WorkspaceSnapshot = {
    ...localWs,
    tasks: [
      ...localWs.tasks,
      {
        id: 'task-unsaved-edit',
        title: '新しいタスク',
        subjectId: 'sub-jp-hist',
        priority: 'low',
        dueDate: '2026-06-25',
        dueLabel: 'Jun 25',
        status: 'todo',
        estimatedMinutes: 30,
        description: 'ローカル編集',
        subtasks: [],
      },
    ],
  };
  const staleContent = await confirmDriveRestore({
    preview: previewRes.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: mutatedLocal,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
    applyAtomicRestore,
  });
  assert.equal(staleContent.ok, false);
  if (!staleContent.ok) assert.equal(staleContent.error.code, 'stale_preview');
  assert.equal(saveCalls, 0);

  // 4. Stale preview (revision advanced after preview opened) -> blocked, 0 local writes.
  const staleRev = await confirmDriveRestore({
    preview: previewRes.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision() + 1,
    activeFocusRunning: false,
    applyAtomicRestore,
  });
  assert.equal(staleRev.ok, false);
  if (!staleRev.ok) assert.equal(staleRev.error.code, 'stale_preview');
  assert.equal(saveCalls, 0);

  // 5. Atomic write failure during saveExact -> returns restore_failed and preserves original local state 100%.
  failNextSave = true;
  const failedWrite = await confirmDriveRestore({
    preview: previewRes.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
    applyAtomicRestore,
  });
  assert.equal(failedWrite.ok, false);
  if (!failedWrite.ok) assert.equal(failedWrite.error.code, 'restore_failed');
  assert.equal(saveCalls, 1);
  assert.equal(writer.getRevision(), 4);
  assert.equal(localWs.subjects[0].id, 'sub-jp-hist');
  assert.equal(storedSnapshot.subjects[0].id, 'sub-jp-hist');
});

test('confirmed atomic restore round-trips Sinhala and Japanese/German workspaces with verbatim PDF bytes and zero A04 journal interference', async () => {
  const accountSub = 'sub-roundtrip-test';
  const adapter = new MockGoogleDriveAppDataAdapter({
    accountSub,
    grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
  });

  const sinhalaWs = createSinhalaWorkspaceFixture();
  const jpDeWs = createJapaneseGermanWorkspaceFixture();

  // Independent A04 PDF-note recovery journal (must remain untouched by Drive backup/restore).
  const siNote = sinhalaWs.notes[0];
  const a04OpId = 'a04-op-sinhala-1';
  const a04NoteId = computeDeterministicPdfNoteId(a04OpId);
  const a04NoteHash = computePdfNoteContentHash({
    subjectId: siNote.subjectId,
    title: siNote.title,
    content: siNote.content,
  });
  const a04Journal: PdfNoteRecoveryJournal = {
    version: PDF_NOTE_SCHEMA_VERSION,
    operationId: a04OpId,
    noteId: a04NoteId,
    noteHash: a04NoteHash,
    accountScope: 'local',
    workspaceScope: 'desktop-sqlite',
    chatId: 'chat-a04-1',
    userTurnId: 'turn-1',
    messageId: 'msg-1',
    status: 'pending_commit',
    subjectId: siNote.subjectId,
    title: siNote.title,
    content: siNote.content,
    tags: siNote.tags,
    summary: 'Saved Sinhala PDF note',
    originalPrompt: 'Make notes from this PDF',
    originalRoutingText: 'Make notes from this PDF',
    attachments: [],
    createdAt: 1749117900000,
    expiresAt: 1749722700000,
  };
  const a04JournalBefore = structuredClone(a04Journal);

  // Upload both synthetic language fixtures to mock appDataFolder.
  const siUpload = await createDriveBackupVersion({
    transport: adapter,
    workspace: sinhalaWs,
    expectedAccountSub: accountSub,
    createdAt: '2026-06-07T10:00:00.000Z',
  });
  assert.equal(siUpload.ok, true);
  if (!siUpload.ok) return;

  const jpUpload = await createDriveBackupVersion({
    transport: adapter,
    workspace: jpDeWs,
    expectedAccountSub: accountSub,
    createdAt: '2026-06-07T10:05:00.000Z',
  });
  assert.equal(jpUpload.ok, true);
  if (!jpUpload.ok) return;

  // Start local device on Japanese/German workspace, restore Sinhala backup atomically.
  let localWs: WorkspaceSnapshot = structuredClone(jpDeWs);
  let persistedData: WorkspaceSnapshot = structuredClone(jpDeWs);
  let persistedRev = 1;

  const writer = snapshotWriter<WorkspaceSnapshot>('workspace', persistedRev, {
    load: async () => ({ revision: persistedRev, data: persistedData }),
    save: async (_doc, rev, data) => {
      assert.equal(rev, persistedRev);
      persistedRev += 1;
      persistedData = structuredClone(data);
      return persistedRev;
    },
  });

  const applyAtomicRestore = createAtomicExactWriterRestoreHandler({
    exactWriter: writer,
    getCurrentWorkspace: () => localWs,
    isActiveFocusRunning: () => false,
    onCommitted: (restored) => {
      localWs = restored;
    },
  });

  const previewSi = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: siUpload.receipt.driveFileId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
  });
  assert.equal(previewSi.ok, true);
  if (!previewSi.ok) return;

  const restoredSi = await confirmDriveRestore({
    preview: previewSi.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
    applyAtomicRestore,
  });
  assert.equal(restoredSi.ok, true);
  assert.equal(writer.getRevision(), 2);
  assert.equal(localWs.subjects[0].name, 'භෞතික විද්‍යාව');
  assert.equal(localWs.notes[0].pdf?.data, SINHALA_PDF_BASE64);
  assert.equal(fromBase64(localWs.notes[0].pdf!.data).toString('utf8'), SINHALA_PDF_RAW);
  // Prior local workspace kept as rollback copy; local session identity preserved; transient state cleared.
  assert.equal(localWs.previousWorkspace?.subjects[0].id, 'sub-jp-hist');
  assert.equal(localWs.preferences.googleAccount?.email, 'synthetic.jp.student@example.test');
  assert.deepEqual(localWs.pipWriteReceipts, {});
  assert.equal(localWs.focusClock, undefined);

  // Now restore Japanese/German backup back onto Sinhala workspace.
  const previewJp = await prepareDriveRestorePreview({
    transport: adapter,
    driveFileId: jpUpload.receipt.driveFileId,
    expectedAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
  });
  assert.equal(previewJp.ok, true);
  if (!previewJp.ok) return;

  const restoredJp = await confirmDriveRestore({
    preview: previewJp.preview,
    transport: adapter,
    currentAccountSub: accountSub,
    currentWorkspace: localWs,
    currentRevision: writer.getRevision(),
    activeFocusRunning: false,
    applyAtomicRestore,
  });
  assert.equal(restoredJp.ok, true);
  assert.equal(writer.getRevision(), 3);
  assert.equal(localWs.subjects[0].name, '世界史 — 近代史');
  assert.equal(localWs.subjects[1].name, 'Deutsche Literatur');
  assert.equal(localWs.notes[0].pdf?.data, JAPANESE_GERMAN_PDF_BASE64);
  assert.equal(fromBase64(localWs.notes[0].pdf!.data).toString('utf8'), JAPANESE_GERMAN_PDF_RAW);
  assert.equal(localWs.previousWorkspace?.subjects[0].name, 'භෞතික විද්‍යාව');

  // Verify A04 journal object and helper remain completely untouched and functional.
  assert.deepEqual(a04Journal, a04JournalBefore);
  assert.equal(
    matchesCommittedPdfNote(
      { ...siNote, id: a04NoteId },
      { noteId: a04NoteId, noteHash: a04NoteHash },
    ),
    true,
  );
});
