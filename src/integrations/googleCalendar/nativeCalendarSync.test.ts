import { Sessions } from '../../account/session';
import type { Publisher } from './publisher';
import { newPublisherQueue } from './nativeOutbox';

function fixturePublisher(workspace: string, sessions = new Sessions(), uid = 'A'): Publisher {
  const session = sessions.open({project:'fixture', uid, workspace, device:'pc', googleSub:TEST_ACCOUNT_SUB});
  return {platform:'windows', sessions, session, grant:{...session, service:'calendar', subject:session.googleSub, expires:Date.UTC(2099,0)}};
}
import assert from 'node:assert/strict';
import test from 'node:test';
import type { StudySession, Subject } from '../../types/studyflow';
import { computeStableCalendarEventId } from './eventId';
import {
  applyNativeCalendarOpSynced,
  deriveNativeCalendarStatus,
  enableNativeCalendarPublishOptIn,
  enqueueOrdinaryBlockMutation,
  normalizeNativeCalendarWorkspaceState,
  recordNativeCalendarConnected,
  recordNativeCalendarDenied,
  type NativeCalendarWorkspaceState,
  type NativeRemoteEvent,
} from './nativeOutbox';
import {
  flushNativeCalendarOutbox,
  NativeCalendarError,
  type NativeCalendarConnectResult,
  type NativeCalendarCredentialStatus,
  type NativeCalendarTransport,
  type NativeCreateEventResult,
  type NativeGetEventResult,
  type NativeUpdateEventResult,
} from './nativeTransport';
import { DEDICATED_CALENDAR_DEFAULT_NAME, GOOGLE_CALENDAR_APP_CREATED_SCOPE, type CalendarEventPayload } from './types';

const TEST_ACCOUNT_SUB = 'google-sub-studyflow-desktop-001';
const TEST_TIME_ZONE = 'Asia/Colombo';

const TEST_SUBJECTS: Subject[] = [
  {
    id: 'subj-phys',
    name: 'Physics',
    code: 'PHY101',
    instructor: 'Dr. Fernando (Synthetic)',
    color: '#2563EB',
    icon: 'sigma',
    totalHours: 10,
    weeklyTargetHours: 5,
    lastStudied: '2026-12-01',
    nextExamDate: '2026-12-20',
    nextExamTitle: 'Electromagnetism Quiz',
    currentGrade: 'A',
    targetGrade: 'A',
    chapters: [],
  },
];

function makeOrdinarySession(overrides: Partial<StudySession> = {}): StudySession {
  return {
    id: 'sess-ordinary-1',
    subjectId: 'subj-phys',
    title: 'Electromagnetism problem set',
    date: '2026-12-10',
    dayIndex: 3,
    startHour: 9,
    durationHours: 1.5,
    status: 'upcoming',
    location: 'Desk',
    notes: 'Focus on Gauss law derivations',
    ...overrides,
  };
}

interface StoredRemoteEvent {
  event: NativeRemoteEvent;
  version: number;
}

class FakeNativeCalendarTransport implements NativeCalendarTransport {
  offline = false;
  revoked = false;
  failNextCreateAfterRemoteWrite = false;
  onBeforeUpdate?: () => void;

  readonly calls: Array<{ method: string; args?: Record<string, unknown> }> = [];
  readonly calendars = new Map<string, { id: string; summary: string; deleted: boolean }>();
  readonly eventsByCalendar = new Map<string, Map<string, StoredRemoteEvent>>();

  private calendarCounter = 0;

  private assertOnlineAndAuthorized(): void {
    if (this.offline) {
      throw new NativeCalendarError('offline', 'Network offline.', true);
    }
    if (this.revoked) {
      throw new NativeCalendarError(
        'revoked',
        'Google Calendar permission expired or was revoked. Reconnect to resume syncing.',
        false,
      );
    }
  }

  async connect(input?: {
    expectedAccountSub?: string | null;
    loginHint?: string | null;
  }): Promise<NativeCalendarConnectResult> {
    this.calls.push({ method: 'connect', args: input });
    this.revoked = false;
    return {
      accountSub: input?.expectedAccountSub ?? TEST_ACCOUNT_SUB,
      grantedScopes: ['openid', GOOGLE_CALENDAR_APP_CREATED_SCOPE],
    };
  }

  async getCredentialStatus(accountSub: string): Promise<NativeCalendarCredentialStatus> {
    this.calls.push({ method: 'getCredentialStatus', args: { accountSub } });
    return {
      available: true,
      connected: !this.revoked,
      accountSub,
      grantedScopes: this.revoked ? [] : [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
    };
  }

  async disconnect(accountSub: string): Promise<void> {
    this.calls.push({ method: 'disconnect', args: { accountSub } });
    this.revoked = true;
  }

  async ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    timeZone: string;
  }): Promise<{ calendarId: string; created: boolean }> {
    this.calls.push({ method: 'ensureDedicatedCalendar', args: input });
    if (!input.existingCalendarId && this.offline) {
      throw new NativeCalendarError('calendar_create_not_sent', 'Device is offline.', true);
    }
    this.assertOnlineAndAuthorized();

    if (input.existingCalendarId) {
      const existing = this.calendars.get(input.existingCalendarId);
      if (!existing || existing.deleted) {
        throw new NativeCalendarError(
          'calendar_deleted',
          'Dedicated StudyFlow calendar was deleted in Google Calendar.',
          false,
        );
      }
      return { calendarId: existing.id, created: false };
    }

    this.calendarCounter += 1;
    const id = `studyflow-cal-${this.calendarCounter}@group.calendar.google.com`;
    this.calendars.set(id, { id, summary: DEDICATED_CALENDAR_DEFAULT_NAME, deleted: false });
    this.eventsByCalendar.set(id, new Map());
    return { calendarId: id, created: true };
  }

  private toRemoteEvent(event: CalendarEventPayload, version: number): NativeRemoteEvent {
    return {
      id: event.eventId,
      etag: `"etag-v${version}"`,
      status: 'confirmed',
      summary: event.summary,
      description: event.description,
      location: event.location,
      start: { dateTime: `${event.start.dateTime}+05:30`, timeZone: event.start.timeZone },
      end: { dateTime: `${event.end.dateTime}+05:30`, timeZone: event.end.timeZone },
      extendedProperties: {
        private: { ...event.extendedProperties.private },
      },
    };
  }

  async createEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
  }): Promise<NativeCreateEventResult> {
    this.calls.push({ method: 'createEvent', args: { calendarId: input.calendarId, eventId: input.event.eventId } });
    this.assertOnlineAndAuthorized();

    const cal = this.calendars.get(input.calendarId);
    if (!cal || cal.deleted) {
      throw new NativeCalendarError('calendar_deleted', 'Dedicated calendar was deleted.', false);
    }
    const store = this.eventsByCalendar.get(input.calendarId)!;
    if (store.has(input.event.eventId)) {
      return { outcome: 'already_exists', eventId: input.event.eventId };
    }

    const stored: StoredRemoteEvent = {
      event: this.toRemoteEvent(input.event, 1),
      version: 1,
    };
    store.set(input.event.eventId, stored);

    if (this.failNextCreateAfterRemoteWrite) {
      this.failNextCreateAfterRemoteWrite = false;
      throw new NativeCalendarError('offline', 'Connection dropped before create response arrived.', true);
    }

    return {
      outcome: 'created',
      eventId: input.event.eventId,
      etag: stored.event.etag!,
    };
  }

  async getEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<NativeGetEventResult> {
    this.calls.push({ method: 'getEvent', args: { calendarId: input.calendarId, eventId: input.eventId } });
    this.assertOnlineAndAuthorized();

    const store = this.eventsByCalendar.get(input.calendarId);
    const stored = store?.get(input.eventId);
    if (!stored) {
      return { found: false, status: 'deleted' };
    }
    return {
      found: true,
      event: JSON.parse(JSON.stringify(stored.event)) as NativeRemoteEvent,
    };
  }

  async updateEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
    expectedEtag: string;
    event: CalendarEventPayload;
  }): Promise<NativeUpdateEventResult> {
    this.calls.push({
      method: 'updateEvent',
      args: {
        calendarId: input.calendarId,
        eventId: input.eventId,
        expectedEtag: input.expectedEtag,
      },
    });
    this.onBeforeUpdate?.();
    this.assertOnlineAndAuthorized();

    const store = this.eventsByCalendar.get(input.calendarId);
    const stored = store?.get(input.eventId);
    if (!stored || stored.event.status === 'cancelled') {
      return { outcome: 'remote_deleted', eventId: input.eventId };
    }
    if (stored.event.etag !== input.expectedEtag) {
      return { outcome: 'precondition_failed', eventId: input.eventId };
    }

    const nextVersion = stored.version + 1;
    const updated: StoredRemoteEvent = {
      event: this.toRemoteEvent(input.event, nextVersion),
      version: nextVersion,
    };
    store!.set(input.eventId, updated);
    return {
      outcome: 'updated',
      eventId: input.eventId,
      etag: updated.event.etag!,
    };
  }

  simulateGoogleEdit(calendarId: string, eventId: string, newSummary: string): void {
    const store = this.eventsByCalendar.get(calendarId)!;
    const stored = store.get(eventId)!;
    stored.version += 1;
    stored.event.summary = newSummary;
    stored.event.etag = `"etag-remote-v${stored.version}"`;
  }

  simulateGoogleDelete(calendarId: string, eventId: string, cancelledTombstone = false): void {
    const store = this.eventsByCalendar.get(calendarId)!;
    if (cancelledTombstone) {
      const stored = store.get(eventId)!;
      stored.version += 1;
      stored.event.status = 'cancelled';
      stored.event.etag = `"etag-cancelled-v${stored.version}"`;
    } else {
      store.delete(eventId);
    }
  }

  insertForeignEvent(calendarId: string, event: NativeRemoteEvent): void {
    const store = this.eventsByCalendar.get(calendarId)!;
    store.set(event.id!, { event, version: 1 });
  }
}

interface DurableDiskWorkspace {
  sessions: StudySession[];
  nativeCalendarSync?: NativeCalendarWorkspaceState;
}

class SimulatedDurableWorkspace {
  private diskJson: string;
  private saveLockHeld = false;
  sessions: StudySession[];
  nativeCalendarSync?: NativeCalendarWorkspaceState;

  constructor(initial: DurableDiskWorkspace) {
    this.sessions = initial.sessions;
    this.nativeCalendarSync = initial.nativeCalendarSync;
    this.diskJson = JSON.stringify(initial);
  }

  saveAtomically(mutator: () => void, transport: FakeNativeCalendarTransport): void {
    const callsBefore = transport.calls.length;
    this.saveLockHeld = true;
    try {
      mutator();
      this.diskJson = JSON.stringify({
        sessions: this.sessions,
        nativeCalendarSync: this.nativeCalendarSync,
      });
      assert.equal(
        transport.calls.length,
        callsBefore,
        'No network call may occur inside the durable local save lock',
      );
    } finally {
      this.saveLockHeld = false;
    }
  }

  async commitState(
    updater: (
      current: NativeCalendarWorkspaceState | undefined,
    ) => NativeCalendarWorkspaceState | undefined,
  ): Promise<void> {
    assert.equal(this.saveLockHeld, false, 'commitState must not re-enter an active save lock');
    this.nativeCalendarSync = updater(this.nativeCalendarSync);
    this.diskJson = JSON.stringify({
      sessions: this.sessions,
      nativeCalendarSync: this.nativeCalendarSync,
    });
  }

  readDiskJson(): string {
    return this.diskJson;
  }

  restartFromDisk(): SimulatedDurableWorkspace {
    const parsed = JSON.parse(this.diskJson) as DurableDiskWorkspace;
    return new SimulatedDurableWorkspace({
      sessions: parsed.sessions,
      nativeCalendarSync: parsed.nativeCalendarSync
        ? normalizeNativeCalendarWorkspaceState(parsed.nativeCalendarSync)
        : undefined,
    });
  }
}

test('sign-in/connect alone writes zero Calendar data, denied consent reports Denied, and offline Planner works without Google', async () => {
  const transport = new FakeNativeCalendarTransport();
  const workspace = new SimulatedDurableWorkspace({ sessions: [] });

  // Offline Planner works with Google completely absent.
  const offlineBlock = makeOrdinarySession();
  workspace.saveAtomically(() => {
    workspace.sessions = [...workspace.sessions, offlineBlock];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      session: offlineBlock,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  assert.equal(workspace.sessions.length, 1);
  assert.equal(deriveNativeCalendarStatus({ state: workspace.nativeCalendarSync }).kind, 'disconnected');

  // Denied Calendar consent reports Denied and writes nothing.
  workspace.nativeCalendarSync = recordNativeCalendarDenied(workspace.nativeCalendarSync, {
    message: 'Google Calendar permission was denied in the browser.',
  });
  const deniedStatus = deriveNativeCalendarStatus({ state: workspace.nativeCalendarSync });
  assert.equal(deniedStatus.kind, 'denied');
  assert.equal(deniedStatus.label, 'Denied');
  assert.equal(transport.calls.length, 0);

  // Connecting Calendar-only consent alone MUST NOT opt-in or write any Calendar data.
  const conn = await transport.connect();
  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: conn.accountSub,
    timeZone: TEST_TIME_ZONE,
  });

  const connectedStatus = deriveNativeCalendarStatus({
    state: workspace.nativeCalendarSync,
    credentialConnected: true,
  });
  assert.equal(connectedStatus.kind, 'connected_not_publishing');
  assert.equal(connectedStatus.label, 'Connected (publishing off)');

  const flushRes = await flushNativeCalendarOutbox({
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(flushRes.stoppedReason, 'not_ready');
  assert.equal(transport.calendars.size, 0);
  assert.deepEqual(
    transport.calls.map((c) => c.method),
    ['connect'],
  );
});

test('offline create -> restart -> reconnect yields exactly one deterministic event in dedicated StudyFlow calendar', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-offline-1');
  let workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  // Go offline, create one ordinary Planner block, save edit + pending op atomically with zero network in save lock.
  transport.offline = true;
  const block = makeOrdinarySession();
  workspace.saveAtomically(() => {
    workspace.sessions = [...workspace.sessions, block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
      nowIso: '2026-12-06T08:00:00.000Z',
    });
  }, transport);

  const offlineFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(offlineFlush.stoppedReason, 'offline');
  const pendingStatus = deriveNativeCalendarStatus({
    state: workspace.nativeCalendarSync,
    credentialConnected: true,
    offline: true,
  });
  assert.equal(pendingStatus.kind, 'pending');
  assert.equal(pendingStatus.label, 'Pending (offline)');
  assert.equal(pendingStatus.pendingCount, 1);

  // Verify zero credentials/tokens exist anywhere in durable disk JSON.
  const persistedJson = workspace.readDiskJson();
  assert.doesNotMatch(persistedJson, /refresh_token|access_token|id_token/i);

  // Simulate full app restart from durable storage.
  workspace = workspace.restartFromDisk();
  assert.equal(workspace.sessions.length, 1);
  assert.equal(
    deriveNativeCalendarStatus({ state: workspace.nativeCalendarSync, credentialConnected: true }).pendingCount,
    1,
  );

  // Reconnect and flush outside save lock.
  transport.offline = false;
  const reconnectFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
    nowIso: () => '2026-12-06T08:05:00.000Z',
  });
  assert.equal(reconnectFlush.synced, 1);
  assert.equal(reconnectFlush.pausedConflicts, 0);

  const syncedStatus = deriveNativeCalendarStatus({
    state: workspace.nativeCalendarSync,
    credentialConnected: true,
    offline: false,
  });
  assert.equal(syncedStatus.kind, 'synced');
  assert.equal(syncedStatus.pendingCount, 0);
  assert.equal(syncedStatus.syncedCount, 1);

  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  assert.notEqual(calendarId, 'primary');
  const remoteEvents = transport.eventsByCalendar.get(calendarId)!;
  assert.equal(remoteEvents.size, 1);

  const expectedEventId = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${block.id}`);
  assert.ok(remoteEvents.has(expectedEventId), 'Event must use deterministic StudyFlow event ID');

  // Re-flushing again produces zero additional writes and still exactly 1 event.
  const secondFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(secondFlush.processed, 0);
  assert.equal(remoteEvents.size, 1);
});

test('lost create acknowledgement (409) reconciles existing event via GET without blindly PUTting', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-lost-ack');
  const workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  const block = makeOrdinarySession({ id: 'sess-lost-ack' });
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  // Google writes the event, then the HTTP response drops before StudyFlow receives ACK.
  transport.failNextCreateAfterRemoteWrite = true;
  const firstAttempt = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(firstAttempt.stoppedReason, 'offline');
  assert.equal(firstAttempt.synced, 0);

  // Retry after reconnect: POST gets 409 already_exists -> GET reconciles without any PUT.
  const retryAttempt = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(retryAttempt.synced, 1);
  assert.equal(retryAttempt.reconciled, 1);
  assert.equal(retryAttempt.pausedConflicts, 0);

  const methods = transport.calls.map((c) => c.method);
  assert.ok(methods.includes('getEvent'), 'Must inspect existing remote event via GET on 409');
  assert.equal(
    methods.includes('updateEvent'),
    false,
    'Must NOT blindly PUT on a lost create acknowledgement',
  );

  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  assert.equal(transport.eventsByCalendar.get(calendarId)!.size, 1);
  assert.equal(
    deriveNativeCalendarStatus({ state: workspace.nativeCalendarSync, credentialConnected: true }).kind,
    'synced',
  );
});

test('repeated reschedule updates the single event in place with If-Match etags and exact opRevision ACKs', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-reschedule');
  const workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  let block = makeOrdinarySession({ id: 'sess-resched-1', date: '2026-12-10', startHour: 9, durationHours: 1 });
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  const expectedEventId = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${block.id}`);
  assert.equal(transport.eventsByCalendar.get(calendarId)!.size, 1);

  // Reschedule #1
  block = { ...block, startHour: 11, durationHours: 2 };
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  // Simulate Reschedule #2 arriving locally WHILE Reschedule #1's PUT is in flight!
  let injectedInFlightEdit = false;
  transport.onBeforeUpdate = () => {
    if (injectedInFlightEdit) return;
    injectedInFlightEdit = true;
    block = { ...block, date: '2026-12-11', startHour: 14, durationHours: 1.5 };
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  };

  const res = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(res.synced, 2, 'Both in-flight reschedule #1 and superseding reschedule #2 must sync cleanly');
  assert.equal(res.pausedConflicts, 0);

  const remoteEvents = transport.eventsByCalendar.get(calendarId)!;
  assert.equal(remoteEvents.size, 1, 'Repeated reschedules must update the single event in place');
  const finalRemote = remoteEvents.get(expectedEventId)!.event;
  assert.equal(finalRemote.start?.dateTime, '2026-12-11T14:00:00+05:30');
  assert.equal(finalRemote.end?.dateTime, '2026-12-11T15:30:00+05:30');
  assert.equal(finalRemote.etag, '"etag-v3"');

  // Verify ACK guard rejects mismatched workspaceId / accountSub.
  const beforeWrongAck = workspace.nativeCalendarSync;
  const afterWrongWorkspaceAck = applyNativeCalendarOpSynced(beforeWrongAck, {
    workspaceId: 'ws-other',
    accountSub: TEST_ACCOUNT_SUB,
    sourceId: `session:${block.id}`,
    opRevision: 99,
    sessionId: block.id,
    eventId: expectedEventId,
    etag: '"etag-bad"',
    payload: {
      sourceId: `session:${block.id}`,
      eventId: expectedEventId,
      kind: 'study_session',
      summary: 'wrong',
      description: '',
      start: { dateTime: '2026-12-11T14:00:00', timeZone: TEST_TIME_ZONE },
      end: { dateTime: '2026-12-11T15:30:00', timeZone: TEST_TIME_ZONE },
      payloadHash: 'bad',
      extendedProperties: {
        private: {
          studyflowManaged: 'true',
          studyflowSourceId: `session:${block.id}`,
          studyflowKind: 'study_session',
          studyflowHash: 'bad',
        },
      },
    },
    syncedAt: '2026-12-06T09:00:00.000Z',
  });
  assert.equal(afterWrongWorkspaceAck, beforeWrongAck);
});

test('remote Google-side edit (412) and remote deletion (404/410) pause the event without overwriting or losing local work', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-conflict');
  const workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  const blockA = makeOrdinarySession({ id: 'sess-remote-edit', title: 'Optics Review' });
  const blockB = makeOrdinarySession({ id: 'sess-remote-del', title: 'Mechanics Drill', startHour: 13 });
  workspace.saveAtomically(() => {
    workspace.sessions = [blockA, blockB];
    for (const s of workspace.sessions) {
      workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
    publisher,
        session: s,
        subjects: TEST_SUBJECTS,
        timeZone: TEST_TIME_ZONE,
      });
    }
  }, transport);

  await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  const eventIdA = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${blockA.id}`);
  const eventIdB = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${blockB.id}`);

  // Simulate Android Google Calendar editing block A and deleting block B.
  transport.simulateGoogleEdit(calendarId, eventIdA, 'Edited on Android Phone');
  transport.simulateGoogleDelete(calendarId, eventIdB, false);

  // User makes local Planner edits on Windows.
  const editedA: StudySession = { ...blockA, title: 'Optics Review (Local Desktop Edit)', startHour: 10 };
  const editedB: StudySession = { ...blockB, title: 'Mechanics Drill (Local Desktop Edit)', startHour: 15 };
  workspace.saveAtomically(() => {
    workspace.sessions = [editedA, editedB];
    for (const s of workspace.sessions) {
      workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
    publisher,
        session: s,
        subjects: TEST_SUBJECTS,
        timeZone: TEST_TIME_ZONE,
      });
    }
  }, transport);

  const createCallsBefore = transport.calls.filter((c) => c.method === 'createEvent').length;
  const conflictFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  assert.equal(conflictFlush.pausedConflicts, 2);
  assert.equal(conflictFlush.synced, 0);

  // Google-side edit on A MUST NOT be overwritten.
  assert.equal(
    transport.eventsByCalendar.get(calendarId)!.get(eventIdA)!.event.summary,
    'Edited on Android Phone',
  );
  // Google-side deletion on B MUST NOT be recreated.
  assert.equal(transport.eventsByCalendar.get(calendarId)!.has(eventIdB), false);
  assert.equal(
    transport.calls.filter((c) => c.method === 'createEvent').length,
    createCallsBefore,
    'Must not recreate remotely deleted event',
  );

  // Local Planner work is completely preserved.
  assert.equal(workspace.sessions[0].title, 'Optics Review (Local Desktop Edit)');
  assert.equal(workspace.sessions[1].title, 'Mechanics Drill (Local Desktop Edit)');

  // Settings accurately reports Conflict with exact reasons.
  const status = deriveNativeCalendarStatus({
    state: workspace.nativeCalendarSync,
    credentialConnected: true,
  });
  assert.equal(status.kind, 'conflict');
  assert.equal(status.label, 'Conflict');
  assert.equal(status.conflictCount, 2);
  const paused = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].pausedConflicts;
  assert.equal(paused[`session:${blockA.id}`].reason, 'remote_modified');
  assert.equal(paused[`session:${blockB.id}`].reason, 'remote_deleted');
});

test('revoked permission halts cleanly without losing local work and resumes after reconnect', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-revoked');
  const workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  let block = makeOrdinarySession({ id: 'sess-rev-1' });
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  // Revoke permission externally in Google Account settings, then reschedule locally.
  transport.revoked = true;
  block = { ...block, startHour: 16 };
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  const revokedFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(revokedFlush.stoppedReason, 'revoked');

  const revokedStatus = deriveNativeCalendarStatus({
    state: workspace.nativeCalendarSync,
    credentialConnected: false,
  });
  assert.equal(revokedStatus.kind, 'revoked');
  assert.equal(revokedStatus.label, 'Revoked');
  assert.equal(revokedStatus.pendingCount, 1);
  assert.equal(workspace.sessions[0].startHour, 16, 'Local Planner work must not be lost');

  // Reconnect restores sync and updates the single event in place.
  const conn = await transport.connect({ expectedAccountSub: TEST_ACCOUNT_SUB });
  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: conn.accountSub,
    timeZone: TEST_TIME_ZONE,
  });

  const resumedFlush = await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });
  assert.equal(resumedFlush.synced, 1);
  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  const eventId = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${block.id}`);
  assert.equal(
    transport.eventsByCalendar.get(calendarId)!.get(eventId)!.event.start?.dateTime,
    '2026-12-10T16:00:00+05:30',
  );
});

test('local absence does not delete remote events and phone-created Google events are never imported', async () => {
  const transport = new FakeNativeCalendarTransport();
  const publisher = fixturePublisher('ws-no-delete-no-import');
  const workspace = new SimulatedDurableWorkspace({
    sessions: [],
    nativeCalendarSync: newPublisherQueue(publisher.session),
  });

  workspace.nativeCalendarSync = recordNativeCalendarConnected(workspace.nativeCalendarSync, {
    accountSub: TEST_ACCOUNT_SUB,
    timeZone: TEST_TIME_ZONE,
  });
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: [],
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });

  const block = makeOrdinarySession({ id: 'sess-keep-remote' });
  workspace.saveAtomically(() => {
    workspace.sessions = [block];
    workspace.nativeCalendarSync = enqueueOrdinaryBlockMutation(workspace.nativeCalendarSync, {
      publisher,
      session: block,
      subjects: TEST_SUBJECTS,
      timeZone: TEST_TIME_ZONE,
    });
  }, transport);

  await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  const calendarId = workspace.nativeCalendarSync!.accounts[TEST_ACCOUNT_SUB].calendarId!;
  const eventId = computeStableCalendarEventId(TEST_ACCOUNT_SUB, 'study_session', `session:${block.id}`);

  // Add a phone-side event in Google Calendar and remove the local session from Planner.
  transport.insertForeignEvent(calendarId, {
    id: 'phonecreatedevent12345',
    etag: '"etag-phone-1"',
    status: 'confirmed',
    summary: 'Dentist appointment added on phone',
    start: { dateTime: '2026-12-12T10:00:00+05:30', timeZone: TEST_TIME_ZONE },
    end: { dateTime: '2026-12-12T11:00:00+05:30', timeZone: TEST_TIME_ZONE },
  });
  workspace.saveAtomically(() => {
    workspace.sessions = [];
  }, transport);

  // Re-enabling or flushing with the block absent locally must NOT delete the remote event or import the phone event.
  workspace.nativeCalendarSync = enableNativeCalendarPublishOptIn(workspace.nativeCalendarSync, {
    publisher,
    accountSub: TEST_ACCOUNT_SUB,
    sessions: workspace.sessions,
    subjects: TEST_SUBJECTS,
    timeZone: TEST_TIME_ZONE,
  });
  await flushNativeCalendarOutbox({
    publisher,
    transport,
    readState: () => workspace.nativeCalendarSync,
    commitState: (u) => workspace.commitState(u),
  });

  assert.equal(transport.eventsByCalendar.get(calendarId)!.has(eventId), true);
  assert.equal(transport.eventsByCalendar.get(calendarId)!.has('phonecreatedevent12345'), true);
  assert.equal(workspace.sessions.length, 0, 'Phone events must never be imported into local Planner');
});

test('SF-M0-001 / A08 verified owner only, late reply after two offline moves, restart and replay', async () => {
  const transport = new FakeNativeCalendarTransport();
  const a = fixturePublisher('W');
  const hooks = {stopJobs:async()=>{},clearViews:async()=>{},flush:async()=>{},close:async()=>{}};
  const block = makeOrdinarySession();
  const input = {publisher:a,accountSub:TEST_ACCOUNT_SUB, subjects:TEST_SUBJECTS,
    sessions:[block,makeOrdinarySession({id:'series',recurring:true}),makeOrdinarySession({id:'free',blockType:'free'})],
    timeZone:TEST_TIME_ZONE};
  let state = enableNativeCalendarPublishOptIn(recordNativeCalendarConnected(newPublisherQueue(a.session),input),input);
  const pending = () => Object.values(state.accounts[TEST_ACCOUNT_SUB].pendingOps);
  assert.equal(pending().length,1);
  assert.doesNotMatch(JSON.stringify(pending()), /Desk|Gauss|Physics|Electromagnetism/);
  const flush = (publisher?: Publisher) => flushNativeCalendarOutbox({
    publisher, transport, readState:()=>state, commitState:async update=>{state=update(state)!;},
  });
  for(const bad of [undefined,{...a,grant:{...a.grant,subject:'B'}},{...a,grant:{...a.grant,expires:1}}])
    assert.equal((await flush(bad)).stoppedReason,'not_ready');
  assert.equal(transport.calls.length,0);
  assert.equal((await flush(a)).synced,1);
  transport.offline=true;
  for(const startHour of [12,16]) state=enqueueOrdinaryBlockMutation(state,{...input,session:{...block,startHour}})!;
  state=normalizeNativeCalendarWorkspaceState(JSON.parse(JSON.stringify(state)));
  assert.equal(pending().length,1);
  transport.offline=false;
  let leaving:Promise<void>|undefined;
  transport.onBeforeUpdate=()=>{leaving=a.sessions.leave(a.session,hooks);};
  assert.equal((await flush(a)).synced,0);
  await leaving;
  assert.equal(pending().length,1);
  const b=fixturePublisher('W',a.sessions,'B');
  const count=transport.calls.length;
  assert.equal(enqueueOrdinaryBlockMutation(state,{publisher:b,subjects:[],session:makeOrdinarySession({id:'B'})}),state);
  await flush(b);
  await flush(a);
  await a.sessions.leave(b.session,hooks);
  const again=fixturePublisher('W',a.sessions);
  await flush(a);
  assert.equal(transport.calls.length,count);
  assert.equal((await flush(again)).reconciled,1);
  assert.equal((await flush(again)).processed,0);
  const events=transport.eventsByCalendar.get(state.accounts[TEST_ACCOUNT_SUB].calendarId!)!;
  assert.equal(events.size,1);
  assert.match([...events.values()][0].event.start!.dateTime!,/T16:00/);
  assert.equal(transport.calls.filter(c=>c.method==='updateEvent').length,1);
});
