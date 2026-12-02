import test from 'node:test';
import assert from 'node:assert/strict';
import type { LegacyArchive } from '../../desktop/legacy';
import type { ExamItem, FocusHistoryItem, StudySession, Subject } from '../../types/studyflow';
import { computeStableCalendarEventId, isValidGoogleCalendarEventId } from './eventId';
import { MockGoogleCalendarAdapter } from './mockAdapter';
import { projectStudyFlowSchedule } from './projector';
import {
  assertLeastPrivilegeCalendarAuth,
  assertSafeSecondaryCalendarId,
  buildCalendarSyncPlan,
  connectCalendarSync,
  createDefaultCalendarSyncLedger,
  disconnectCalendarSync,
  executeCalendarSync,
} from './syncEngine';
import {
  CalendarSyncError,
  DEFAULT_CALENDAR_SYNC_CATEGORIES,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
} from './types';

// Synthetic Sinhala-script academic fixture (no real user data).
const SINHALA_SUBJECTS: Subject[] = [
  {
    id: 'sub-phy-si',
    code: 'PHY-AL',
    name: 'භෞතික විද්‍යාව',
    instructor: 'Dr. Perera (Synthetic)',
    color: '#2563EB',
    icon: 'sigma',
    totalHours: 12,
    weeklyTargetHours: 6,
    lastStudied: '2026-12-01',
    nextExamDate: '2026-12-18',
    nextExamTitle: 'තාප ගති විද්‍යාව පරීක්ෂණය',
    currentGrade: 'A',
    targetGrade: 'A',
    chapters: [],
  },
  {
    id: 'sub-chem-si',
    code: 'CHE-AL',
    name: 'රසායන විද්‍යාව',
    instructor: 'Prof. Silva (Synthetic)',
    color: '#059669',
    icon: 'flask',
    totalHours: 10,
    weeklyTargetHours: 5,
    lastStudied: '2026-12-01',
    nextExamDate: '2026-12-20',
    nextExamTitle: 'කාබනික රසායනය',
    currentGrade: 'A',
    targetGrade: 'A',
    chapters: [],
  },
];

// Independent unrelated language & subject fixture (Japanese + French Economics & Organic Chemistry).
const MULTILINGUAL_SUBJECTS: Subject[] = [
  {
    id: 'sub-econ-jp',
    code: 'ECON-201',
    name: 'ミクロ経済学',
    instructor: 'Prof. Sato (Synthetic)',
    color: '#7C3AED',
    icon: 'chart',
    totalHours: 8,
    weeklyTargetHours: 4,
    lastStudied: '2026-03-01',
    nextExamDate: '2026-03-14',
    nextExamTitle: '中間試験 — 均衡分析',
    currentGrade: 'B+',
    targetGrade: 'A',
    chapters: [],
  },
  {
    id: 'sub-org-fr',
    code: 'CHM-304',
    name: 'Chimie Organique',
    instructor: 'Dr. Laurent (Synthetic)',
    color: '#EA580C',
    icon: 'flask',
    totalHours: 9,
    weeklyTargetHours: 5,
    lastStudied: '2026-03-01',
    nextExamDate: '2026-03-16',
    nextExamTitle: 'Examen — Synthèse Aromatique',
    currentGrade: 'A-',
    targetGrade: 'A',
    chapters: [],
  },
];

function makeSampleLegacyArchive(): LegacyArchive {
  return {
    recurring_events: [
      {
        id: 101,
        title: 'භෞතික විද්‍යාව — යාන්ත්‍ර විද්‍යාව පුනරීක්ෂණය',
        subject_id: null,
        studyflowSubjectId: 'sub-phy-si',
        weekdays: '0,2', // Mon, Wed
        start_time: '08:30',
        end_time: '10:00',
        valid_from: '2026-12-07',
        valid_until: '2026-12-16',
        location: 'ශාලාව B2',
        notes: 'පසුගිය විභාග ප්‍රශ්න පත්‍ර',
        blockType: 'study',
        countsTowardStudy: true,
      },
    ],
    recurrence_exceptions: [
      // Cancel Wednesday 2026-12-09 occurrence
      { series_id: 101, date: '2026-12-09' },
    ],
    recurrence_overrides: [
      // Move Monday 2026-12-14 occurrence to Tuesday 2026-12-15 14:00-15:30
      {
        series_id: 101,
        occurrence_date: '2026-12-14',
        scheduled_date: '2026-12-15',
        start_time: '14:00',
        end_time: '15:30',
      },
    ],
  };
}

const SAMPLE_SESSIONS: StudySession[] = [
  {
    id: 'sess-study-1',
    title: 'රසායන විද්‍යාව — ඒකක 03 සටහන්',
    subjectId: 'sub-chem-si',
    dayIndex: 0,
    date: '2026-12-07',
    startHour: 16.5,
    durationHours: 1.5,
    status: 'upcoming',
    blockType: 'study',
    countsTowardStudy: true,
    location: 'Library Room 4',
    notes: 'Review reaction mechanisms',
  },
  {
    id: 'sess-sleep-1',
    title: 'Night Sleep',
    subjectId: '',
    dayIndex: 0,
    date: '2026-12-07',
    startHour: 23,
    durationHours: 8,
    status: 'upcoming',
    blockType: 'sleep',
    countsTowardStudy: false,
  },
  {
    id: 'sess-free-1',
    title: 'Evening Walk',
    subjectId: '',
    dayIndex: 1,
    date: '2026-12-08',
    startHour: 18,
    durationHours: 1,
    status: 'upcoming',
    blockType: 'free',
    countsTowardStudy: false,
  },
  {
    id: 'sess-nonstudy-1',
    title: 'Club Meeting',
    subjectId: '',
    dayIndex: 2,
    date: '2026-12-09',
    startHour: 13,
    durationHours: 1,
    status: 'upcoming',
    countsTowardStudy: false,
  },
];

const SAMPLE_EXAMS: ExamItem[] = [
  {
    id: 'exam-si-1',
    title: 'තාප ගති විද්‍යාව පරීක්ෂණය',
    subjectId: 'sub-phy-si',
    date: '2026-12-18',
    time: '09:30 AM',
    room: 'Main Hall A',
    weightPercent: 30,
    prepProgress: 65,
    targetGrade: 'A',
    syllabusTopics: ['තාපය', 'එන්ට්‍රොපිය'],
    mockHistory: [],
  },
];

const SAMPLE_FOCUS_LOGS: FocusHistoryItem[] = [
  {
    id: 'focus-1',
    subjectId: 'sub-phy-si',
    taskTitle: 'Past Paper 2024 Q1',
    mode: 'Pomodoro',
    durationMinutes: 50,
    completedAt: '2026-12-07',
    qualityRating: 5,
  },
];

const PROJECTION_DATES = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-12',
  '2026-12-13',
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
];

test('least-privilege scope guard requires calendar.app.created and rejects broad/primary access', () => {
  assert.throws(
    () =>
      assertLeastPrivilegeCalendarAuth({
        accountSub: 'sub-1',
        grantedScopes: ['https://www.googleapis.com/auth/calendar'],
      }),
    (err: unknown) => err instanceof CalendarSyncError && err.code === 'scope_violation',
  );
  assert.throws(
    () =>
      assertLeastPrivilegeCalendarAuth({
        accountSub: 'sub-1',
        grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE, 'https://www.googleapis.com/auth/calendar.events'],
      }),
    (err: unknown) => err instanceof CalendarSyncError && err.code === 'scope_violation',
  );
  assert.throws(
    () => assertSafeSecondaryCalendarId('primary'),
    (err: unknown) => err instanceof CalendarSyncError && err.code === 'primary_calendar_forbidden',
  );
  assert.throws(
    () => assertSafeSecondaryCalendarId('student@gmail.com'),
    (err: unknown) => err instanceof CalendarSyncError && err.code === 'primary_calendar_forbidden',
  );
  assert.doesNotThrow(() => assertSafeSecondaryCalendarId('sf-cal-1@group.calendar.google.com'));
});

test('stable per-account event IDs are RFC-valid, deterministic, and isolated per account', () => {
  const idA1 = computeStableCalendarEventId('account-alpha', 'study_session', 'session:sess-1');
  const idA2 = computeStableCalendarEventId('account-alpha', 'study_session', 'session:sess-1');
  const idB = computeStableCalendarEventId('account-beta', 'study_session', 'session:sess-1');
  assert.equal(idA1, idA2);
  assert.notEqual(idA1, idB);
  assert.ok(isValidGoogleCalendarEventId(idA1));
  assert.ok(isValidGoogleCalendarEventId(idB));
});

test('preview excludes sleep, free, non-study, and focus logs by default and preserves Sinhala UTF-8, exceptions, and overrides', () => {
  const projected = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: SAMPLE_SESSIONS,
    legacyArchive: makeSampleLegacyArchive(),
    removedOccurrences: ['legacy-series-101-2026-12-16'],
    exams: SAMPLE_EXAMS,
    focusHistory: SAMPLE_FOCUS_LOGS,
    projectionDates: PROJECTION_DATES,
  });

  assert.equal(projected.timeZone, 'Asia/Colombo');
  assert.equal(projected.excludedCounts.sleep, 1);
  assert.equal(projected.excludedCounts.free, 1);
  assert.equal(projected.excludedCounts.nonStudy, 1);
  assert.equal(projected.excludedCounts.focusLogs, 1);
  // 1 legacy recurrence_exception (Dec 9) + 1 removedOccurrence (Dec 16) = 2 cancelled occurrences
  assert.equal(projected.excludedCounts.cancelledOccurrences, 2);

  const sourceIds = projected.events.map((e) => e.sourceId);
  // Included: sess-study-1, recurring Mon Dec 7, overridden Mon Dec 14 -> Tue Dec 15, exam-si-1
  assert.deepEqual(sourceIds.sort(), [
    'exam:exam-si-1',
    'session:legacy-series-101-2026-12-07',
    'session:legacy-series-101-2026-12-14',
    'session:sess-study-1',
  ]);

  // Verify cancelled Dec 9 and Dec 16 occurrences are excluded
  assert.ok(!sourceIds.includes('session:legacy-series-101-2026-12-09'));
  assert.ok(!sourceIds.includes('session:legacy-series-101-2026-12-16'));

  // Verify override moved Dec 14 to Dec 15 14:00-15:30 while keeping stable sourceId
  const overridden = projected.events.find((e) => e.sourceId === 'session:legacy-series-101-2026-12-14');
  assert.ok(overridden);
  assert.equal(overridden.start.dateTime, '2026-12-15T14:00:00');
  assert.equal(overridden.end.dateTime, '2026-12-15T15:30:00');
  assert.equal(overridden.start.timeZone, 'Asia/Colombo');
  assert.equal(overridden.summary, 'භෞතික විද්‍යාව — යාන්ත්‍ර විද්‍යාව පුනරීක්ෂණය');
  assert.equal(overridden.isOverride, true);

  // Verify buildCalendarSyncPlan is pure and makes zero network calls
  const adapter = new MockGoogleCalendarAdapter();
  const ledger = createDefaultCalendarSyncLedger('Asia/Colombo');
  const plan = buildCalendarSyncPlan({
    accountSub: 'mock-student-sub-001',
    ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(plan.create.length, 4);
  assert.equal(plan.update.length, 0);
  assert.equal(plan.cancel.length, 0);
  assert.equal(adapter.getCallLog().length, 0);
});

test('unrelated multilingual fixture preserves DST wall-clock time zone and overnight duration', async () => {
  const adapter = new MockGoogleCalendarAdapter({
    accountSub: 'mock-intl-sub-99',
    accountLabel: 'intl.student@example.test',
    grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
  });
  const connected = await connectCalendarSync({
    transport: adapter,
    ledger: createDefaultCalendarSyncLedger('America/New_York'),
    timeZone: 'America/New_York',
  });
  assert.equal(connected.ok, true);

  // 2026-03-08 is US DST spring-forward day in America/New_York
  const intlSessions: StudySession[] = [
    {
      id: 'intl-1',
      title: 'ミクロ経済学 — 演習',
      subjectId: 'sub-econ-jp',
      dayIndex: 6,
      date: '2026-03-08',
      startHour: 10,
      durationHours: 1.5,
      status: 'upcoming',
      blockType: 'study',
      location: 'Salle 204',
    },
    {
      id: 'intl-overnight',
      title: 'Chimie Organique — Synthèse tardive',
      subjectId: 'sub-org-fr',
      dayIndex: 0,
      date: '2026-03-09',
      startHour: 23,
      durationHours: 2,
      status: 'upcoming',
      blockType: 'study',
    },
  ];
  const intlExams: ExamItem[] = [
    {
      id: 'intl-exam-1',
      title: 'Examen — Synthèse Aromatique',
      subjectId: 'sub-org-fr',
      date: '2026-03-16',
      time: '14:15',
      room: 'Amphithéâtre Curie',
      weightPercent: 40,
      prepProgress: 50,
      targetGrade: 'A',
      syllabusTopics: ['Benzène', 'Substitution électrophile'],
      mockHistory: [],
    },
  ];

  const projected = projectStudyFlowSchedule({
    accountSub: 'mock-intl-sub-99',
    timeZone: 'America/New_York',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: MULTILINGUAL_SUBJECTS,
    savedSessions: intlSessions,
    exams: intlExams,
    projectionDates: ['2026-03-08', '2026-03-09', '2026-03-16'],
  });

  const syncRes = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
    activeFocusRunning: true,
  });

  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.created, 3);
  assert.equal(syncRes.focusProtected, true);
  assert.equal(adapter.getPrimaryCalendarAccessCount(), 0);

  const remoteEvents = adapter.getActiveEvents(syncRes.ledger.calendarId!);
  assert.equal(remoteEvents.length, 3);
  const dstEvent = remoteEvents.find((e) => e.sourceId === 'session:intl-1');
  assert.ok(dstEvent);
  assert.equal(dstEvent.start.dateTime, '2026-03-08T10:00:00');
  assert.equal(dstEvent.start.timeZone, 'America/New_York');
  assert.equal(dstEvent.summary, 'ミクロ経済学 — 演習');

  const overnight = remoteEvents.find((e) => e.sourceId === 'session:intl-overnight');
  assert.ok(overnight);
  assert.equal(overnight.start.dateTime, '2026-03-09T23:00:00');
  assert.equal(overnight.end.dateTime, '2026-03-10T01:00:00');
});

test('reconnects a reloaded mock Calendar ledger without recreating a cancelled overnight lesson', async () => {
  const auth = {
    accountSub: 'synthetic-overnight',
    accountLabel: 'overnight@example.test',
    grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
  };
  const timeZone = 'Asia/Colombo';
  const archive: LegacyArchive = {
    recurring_events: [{
      id: 91, title: 'Synthetic overnight lesson', weekdays: '0,2,4', start_time: '23:00',
      end_time: '01:00', valid_from: '2026-12-07', valid_until: '2026-12-11',
    }],
    recurrence_exceptions: [{ series_id: 91, date: '2026-12-09' }],
    recurrence_overrides: [{
      series_id: 91, occurrence_date: '2026-12-11', scheduled_date: '2026-12-12',
      start_time: '22:30', end_time: '00:30',
    }],
  };
  const project = (legacyArchive: LegacyArchive) => projectStudyFlowSchedule({
    accountSub: auth.accountSub, timeZone, categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: [], savedSessions: [], exams: [], legacyArchive,
    projectionDates: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'],
  });
  const projected = project(archive);
  assert.equal(projected.excludedCounts.cancelledOccurrences, 1);
  assert.deepEqual(projected.events.map(event => [event.sourceId, event.start.dateTime, event.end.dateTime]), [
    ['session:legacy-series-91-2026-12-07', '2026-12-07T23:00:00', '2026-12-08T01:00:00'],
    ['session:legacy-series-91-2026-12-11', '2026-12-12T22:30:00', '2026-12-13T00:30:00'],
  ]);
  const original = new MockGoogleCalendarAdapter(auth);
  const first = await connectCalendarSync({ transport: original, ledger: createDefaultCalendarSyncLedger(timeZone), timeZone });
  assert.equal(first.ok, true);
  const sync = (transport: MockGoogleCalendarAdapter, ledger: typeof first.ledger) => executeCalendarSync({
    transport, ledger, projected: projected.events, excludedCounts: projected.excludedCounts, timeZone,
  });
  const initialSync = await sync(original, first.ledger);
  assert.equal(initialSync.ok, true);
  assert.equal(initialSync.created, 2);

  const reloaded = JSON.parse(JSON.stringify({ archive, ledger: initialSync.ledger }));
  assert.deepEqual(project(reloaded.archive), projected);
  const fresh = new MockGoogleCalendarAdapter(null);
  assert.equal(reloaded.ledger.enabled, true);
  assert.equal(fresh.hasMockSession(reloaded.ledger.accountSub), false);
  fresh.setAuthContext(auth);
  const reconnected = await connectCalendarSync({ transport: fresh, ledger: reloaded.ledger, timeZone });
  assert.equal(reconnected.ok, true);
  assert.equal(fresh.hasMockSession(reconnected.ledger.accountSub), true);
  const resynced = await sync(fresh, reconnected.ledger);
  assert.equal(resynced.ok, true);
  assert.equal(resynced.created, 2);
  assert.deepEqual(fresh.getActiveEvents(resynced.ledger.calendarId!).map(event => event.eventId),
    projected.events.map(event => event.eventId));
  assert.equal(fresh.getPrimaryCalendarAccessCount(), 0);
});

test('offline drop, reconnect retry, and 409 conflict recovery never duplicate events', async () => {
  const adapter = new MockGoogleCalendarAdapter();
  const connected = await connectCalendarSync({
    transport: adapter,
    ledger: createDefaultCalendarSyncLedger('Asia/Colombo'),
    timeZone: 'Asia/Colombo',
  });
  assert.equal(connected.ok, true);

  const projected = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: SAMPLE_SESSIONS,
    legacyArchive: makeSampleLegacyArchive(),
    removedOccurrences: ['legacy-series-101-2026-12-16'],
    exams: SAMPLE_EXAMS,
    projectionDates: PROJECTION_DATES,
  });

  // 1. Offline before sync -> fails cleanly with 0 writes
  adapter.setOffline(true);
  const offlineRes = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.error?.code, 'offline');
  assert.equal(adapter.getActiveEvents(connected.ledger.calendarId!).length, 0);

  // 2. Reconnect, pre-inject event[0] to simulate unacknowledged prior create (409 conflict),
  //    then drop network mid-sync after 2 writes.
  adapter.setOffline(false);
  adapter.injectPreExistingEvent(connected.ledger.calendarId!, projected.events[0]);
  adapter.failAfterNWrites(2, 'offline');

  const partialRes = await executeCalendarSync({
    transport: adapter,
    ledger: offlineRes.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(partialRes.ok, false);
  assert.equal(partialRes.error?.code, 'offline');
  assert.equal(partialRes.created, 2);
  assert.equal(partialRes.recoveredConflicts, 1);
  assert.equal(Object.keys(partialRes.ledger.syncedItems).length, 2);

  // 3. Retry after reconnect -> finishes remaining 2 items with ZERO duplicates
  const resumedRes = await executeCalendarSync({
    transport: adapter,
    ledger: partialRes.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(resumedRes.ok, true);
  assert.equal(resumedRes.created, 2);
  assert.equal(resumedRes.unchanged, 2);
  assert.equal(adapter.getActiveEvents(resumedRes.ledger.calendarId!).length, 4);

  // 4. Repeat sync when nothing changed -> 0 writes, 4 unchanged
  adapter.clearCallLog();
  const noopRes = await executeCalendarSync({
    transport: adapter,
    ledger: resumedRes.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(noopRes.ok, true);
  assert.equal(noopRes.created, 0);
  assert.equal(noopRes.updated, 0);
  assert.equal(noopRes.unchanged, 4);
  assert.equal(
    adapter.getCallLog().filter((c) => c.method === 'upsertEvent' || c.method === 'cancelEvent').length,
    0,
  );
  assert.equal(adapter.getPrimaryCalendarAccessCount(), 0);
});

test('wrong account blocks writes and revoked token halts cleanly without corrupting ledger', async () => {
  const adapter = new MockGoogleCalendarAdapter();
  const connected = await connectCalendarSync({
    transport: adapter,
    ledger: createDefaultCalendarSyncLedger('Asia/Colombo'),
    timeZone: 'Asia/Colombo',
  });
  assert.equal(connected.ok, true);

  const projected = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: SAMPLE_SESSIONS,
    exams: SAMPLE_EXAMS,
    projectionDates: PROJECTION_DATES,
  });

  // Wrong account signed in
  adapter.switchAccount('different-account-sub-999', 'other@example.test');
  adapter.clearCallLog();
  const wrongRes = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(wrongRes.ok, false);
  assert.equal(wrongRes.error?.code, 'wrong_account');
  assert.equal(
    adapter.getCallLog().filter((c) => c.method === 'upsertEvent' || c.method === 'cancelEvent').length,
    0,
  );

  // Switch back to correct account, revoke token mid-sync after 1 write
  adapter.switchAccount('mock-student-sub-001', 'preview.student@example.test');
  adapter.failAfterNWrites(1, 'revoked');
  const revokedRes = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(revokedRes.ok, false);
  assert.equal(revokedRes.error?.code, 'revoked');
  assert.equal(revokedRes.error?.retryable, false);
  assert.equal(Object.keys(revokedRes.ledger.syncedItems).length, 1);
});

test('handles remotely deleted event (410), remotely deleted dedicated calendar, and cancellation in StudyFlow', async () => {
  const adapter = new MockGoogleCalendarAdapter();
  const connected = await connectCalendarSync({
    transport: adapter,
    ledger: createDefaultCalendarSyncLedger('Asia/Colombo'),
    timeZone: 'Asia/Colombo',
  });
  assert.equal(connected.ok, true);

  const projected1 = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: SAMPLE_SESSIONS,
    exams: SAMPLE_EXAMS,
    projectionDates: PROJECTION_DATES,
  });

  const sync1 = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected1.events,
    excludedCounts: projected1.excludedCounts,
    timeZone: projected1.timeZone,
  });
  assert.equal(sync1.ok, true);
  assert.equal(sync1.created, 2);

  // 1. User manually deletes a synced event on Google Calendar, then edits that session in StudyFlow
  const targetEvent = projected1.events.find((e) => e.sourceId === 'session:sess-study-1')!;
  assert.equal(adapter.simulateRemoteDeleteEvent(sync1.ledger.calendarId!, targetEvent.eventId), true);

  const editedSessions = SAMPLE_SESSIONS.map((s) =>
    s.id === 'sess-study-1' ? { ...s, title: 'රසායන විද්‍යාව — යාවත්කාලීන කළ සටහන්' } : s,
  );
  const projected2 = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: editedSessions,
    exams: [], // Exam removed in StudyFlow -> should cancel remotely
    projectionDates: PROJECTION_DATES,
  });

  const sync2 = await executeCalendarSync({
    transport: adapter,
    ledger: sync1.ledger,
    projected: projected2.events,
    excludedCounts: projected2.excludedCounts,
    timeZone: projected2.timeZone,
  });
  assert.equal(sync2.ok, true);
  assert.equal(sync2.updated, 1);
  assert.equal(sync2.recreatedEvents, 1);
  assert.equal(sync2.cancelled, 1);
  assert.equal(adapter.getActiveEvents(sync2.ledger.calendarId!).length, 1);

  // 2. User deletes the entire dedicated StudyFlow calendar remotely -> next sync recreates calendar + active events cleanly
  const oldCalendarId = sync2.ledger.calendarId!;
  assert.equal(adapter.simulateRemoteDeleteCalendar(oldCalendarId), true);

  const sync3 = await executeCalendarSync({
    transport: adapter,
    ledger: sync2.ledger,
    projected: projected2.events,
    excludedCounts: projected2.excludedCounts,
    timeZone: projected2.timeZone,
  });
  assert.equal(sync3.ok, true);
  assert.equal(sync3.recreatedCalendar, true);
  assert.notEqual(sync3.ledger.calendarId, oldCalendarId);
  assert.equal(sync3.created, 1);
  assert.equal(adapter.getActiveEvents(sync3.ledger.calendarId!).length, 1);
  assert.equal(adapter.getPrimaryCalendarAccessCount(), 0);
});

test('disconnect does NOT bulk-delete events or dedicated calendar by default', async () => {
  const adapter = new MockGoogleCalendarAdapter();
  const connected = await connectCalendarSync({
    transport: adapter,
    ledger: createDefaultCalendarSyncLedger('Asia/Colombo'),
    timeZone: 'Asia/Colombo',
  });
  assert.equal(connected.ok, true);

  const projected = projectStudyFlowSchedule({
    accountSub: 'mock-student-sub-001',
    timeZone: 'Asia/Colombo',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: SINHALA_SUBJECTS,
    savedSessions: SAMPLE_SESSIONS,
    exams: SAMPLE_EXAMS,
    projectionDates: PROJECTION_DATES,
  });

  const synced = await executeCalendarSync({
    transport: adapter,
    ledger: connected.ledger,
    projected: projected.events,
    excludedCounts: projected.excludedCounts,
    timeZone: projected.timeZone,
  });
  assert.equal(synced.ok, true);
  const calendarId = synced.ledger.calendarId!;

  adapter.clearCallLog();
  const disconnected = await disconnectCalendarSync({
    transport: adapter,
    ledger: synced.ledger,
  });
  assert.equal(disconnected.ok, true);
  assert.equal(disconnected.deletedRemoteCalendar, false);
  assert.equal(disconnected.ledger.enabled, false);
  assert.equal(disconnected.ledger.accountSub, null);
  // Zero remote delete calls by default; events remain intact on the dedicated calendar.
  assert.equal(
    adapter.getCallLog().filter((c) => c.method === 'cancelEvent' || c.method === 'deleteDedicatedCalendar').length,
    0,
  );
  assert.equal(adapter.getActiveEvents(calendarId).length, 2);
  assert.equal(adapter.getPrimaryCalendarAccessCount(), 0);
});
