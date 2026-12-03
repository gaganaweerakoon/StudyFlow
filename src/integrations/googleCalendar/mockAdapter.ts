import { assertSafeSecondaryCalendarId } from './syncEngine';
import {
  CalendarSyncError,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  type CalendarAuthContext,
  type CalendarEventPayload,
  type CalendarSyncErrorCode,
  type CalendarTransport,
  type CalendarUpsertResult,
} from './types';

export interface MockRemoteCalendar {
  id: string;
  accountSub: string;
  summary: string;
  timeZone: string;
  isPrimary: boolean;
  deleted: boolean;
  events: Map<string, { payload: CalendarEventPayload; deleted: boolean; revisions: number }>;
}

export interface MockCalendarCall {
  method:
    | 'getAuthContext'
    | 'ensureDedicatedCalendar'
    | 'upsertEvent'
    | 'cancelEvent'
    | 'deleteDedicatedCalendar'
    | 'revokeLocalSession';
  calendarId?: string;
  eventId?: string;
  detail?: string;
}

export interface MockCalendarFaultConfig {
  offline: boolean;
  failNextWriteAfter: number | null;
  failNextWriteCode: CalendarSyncErrorCode;
}

/**
 * Deterministic in-memory mock Google Calendar transport for browser preview and
 * automated acceptance testing. Never contacts live Google APIs or uses real credentials.
 */
export class MockGoogleCalendarAdapter implements CalendarTransport {
  readonly mode = 'mock' as const;

  private auth: CalendarAuthContext | null;
  private calendars = new Map<string, MockRemoteCalendar>();
  private callLog: MockCalendarCall[] = [];
  private writesSinceFaultArmed = 0;
  private nextCalendarSeq = 1;
  private fault: MockCalendarFaultConfig = {
    offline: false,
    failNextWriteAfter: null,
    failNextWriteCode: 'offline',
  };

  constructor(initialAuth?: CalendarAuthContext | null) {
    this.auth =
      initialAuth === undefined
        ? {
            accountSub: 'mock-student-sub-001',
            accountLabel: 'preview.student@example.test',
            grantedScopes: [GOOGLE_CALENDAR_APP_CREATED_SCOPE],
          }
        : initialAuth;

    // Seed an untouched synthetic primary calendar to verify StudyFlow NEVER reads or modifies it.
    this.calendars.set('primary', {
      id: 'primary',
      accountSub: this.auth?.accountSub ?? 'mock-student-sub-001',
      summary: 'Personal Primary Calendar',
      timeZone: 'UTC',
      isPrimary: true,
      deleted: false,
      events: new Map(),
    });
  }

  getCallLog(): readonly MockCalendarCall[] {
    return this.callLog;
  }

  clearCallLog(): void {
    this.callLog = [];
  }

  getPrimaryCalendarAccessCount(): number {
    return this.callLog.filter((c) => c.calendarId === 'primary').length;
  }

  getCalendar(calendarId: string): MockRemoteCalendar | undefined {
    return this.calendars.get(calendarId);
  }

  getActiveEvents(calendarId: string): CalendarEventPayload[] {
    const cal = this.calendars.get(calendarId);
    if (!cal || cal.deleted) return [];
    const out: CalendarEventPayload[] = [];
    for (const record of cal.events.values()) {
      if (!record.deleted) out.push(record.payload);
    }
    return out;
  }

  setOffline(offline: boolean): void {
    this.fault.offline = offline;
  }

  failAfterNWrites(successfulWritesBeforeFail: number | null, code: CalendarSyncErrorCode = 'offline'): void {
    this.fault.failNextWriteAfter = successfulWritesBeforeFail;
    this.fault.failNextWriteCode = code;
    this.writesSinceFaultArmed = 0;
  }

  setAuthContext(next: CalendarAuthContext | null): void {
    this.auth = next;
  }

  revokeAuth(): void {
    this.auth = null;
  }

  switchAccount(accountSub: string, accountLabel?: string, grantedScopes: readonly string[] = [GOOGLE_CALENDAR_APP_CREATED_SCOPE]): void {
    this.auth = { accountSub, accountLabel, grantedScopes };
  }

  simulateRemoteDeleteEvent(calendarId: string, eventId: string): boolean {
    const cal = this.calendars.get(calendarId);
    const existing = cal?.events.get(eventId);
    if (!existing) return false;
    existing.deleted = true;
    return true;
  }

  simulateRemoteDeleteCalendar(calendarId: string): boolean {
    const cal = this.calendars.get(calendarId);
    if (!cal || cal.isPrimary) return false;
    cal.deleted = true;
    return true;
  }

  /** Simulates an earlier unacknowledged create already existing remotely (triggers 409 conflict recovery). */
  injectPreExistingEvent(calendarId: string, event: CalendarEventPayload): void {
    const cal = this.calendars.get(calendarId);
    if (!cal || cal.deleted) {
      throw new Error(`Mock calendar ${calendarId} does not exist.`);
    }
    cal.events.set(event.eventId, { payload: event, deleted: false, revisions: 1 });
  }

  private assertOnlineAndAuthed(): CalendarAuthContext {
    if (this.fault.offline) {
      throw new CalendarSyncError('offline', 'Network offline. Reconnect and retry syncing.', true);
    }
    if (!this.auth) {
      throw new CalendarSyncError('revoked', 'Google Calendar access was revoked (401). Please reconnect.', false);
    }
    return this.auth;
  }

  private maybeInjectWriteFault(): void {
    if (this.fault.failNextWriteAfter === null) return;
    if (this.writesSinceFaultArmed >= this.fault.failNextWriteAfter) {
      const code = this.fault.failNextWriteCode;
      this.fault.failNextWriteAfter = null;
      if (code === 'revoked') {
        this.auth = null;
        throw new CalendarSyncError('revoked', 'Google Calendar token was revoked mid-sync (401).', false);
      }
      throw new CalendarSyncError(
        code,
        code === 'offline'
          ? 'Connection dropped mid-sync. Retry when back online.'
          : `Simulated calendar transport failure (${code}).`,
        code === 'offline' || code === 'rate_limited',
      );
    }
    this.writesSinceFaultArmed += 1;
  }

  hasMockSession(accountSub: string | null): boolean {
    return this.auth !== null && this.auth.accountSub === accountSub;
  }

  hasActiveSession(accountSub: string | null): boolean {
    return this.hasMockSession(accountSub);
  }

  verifySyncedState(input: {
    accountSub: string;
    ledger: { calendarId: string | null; syncedItems: Record<string, { eventId: string; payloadHash: string }> };
    projected: CalendarEventPayload[];
  }): boolean {
    if (!this.hasMockSession(input.accountSub) || !input.ledger.calendarId) return false;
    const remoteCalendar = this.getCalendar(input.ledger.calendarId);
    if (!remoteCalendar || remoteCalendar.deleted || remoteCalendar.isPrimary) return false;
    if (remoteCalendar.accountSub !== input.accountSub) return false;

    const remoteEvents = this.getActiveEvents(input.ledger.calendarId);
    if (remoteEvents.length !== input.projected.length) return false;

    const remoteByEventId = new Map(remoteEvents.map((evt) => [evt.eventId, evt]));
    for (const event of input.projected) {
      const ledgerEntry = input.ledger.syncedItems[event.sourceId];
      if (!ledgerEntry || ledgerEntry.eventId !== event.eventId || ledgerEntry.payloadHash !== event.payloadHash) {
        return false;
      }
      const remote = remoteByEventId.get(event.eventId);
      if (!remote || remote.sourceId !== event.sourceId || remote.payloadHash !== event.payloadHash) {
        return false;
      }
    }
    return true;
  }

  async getAuthContext(): Promise<CalendarAuthContext | null> {
    this.callLog.push({ method: 'getAuthContext' });
    if (this.fault.offline) {
      throw new CalendarSyncError('offline', 'Network offline. Cannot verify Google Calendar connection.', true);
    }
    return this.auth ? { ...this.auth, grantedScopes: [...this.auth.grantedScopes] } : null;
  }

  async ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    summary: string;
    timeZone: string;
  }): Promise<{ calendarId: string; created: boolean; recreatedFromDeleted: boolean }> {
    this.assertOnlineAndAuthed();
    this.callLog.push({
      method: 'ensureDedicatedCalendar',
      calendarId: input.existingCalendarId ?? undefined,
      detail: input.summary,
    });

    if (input.existingCalendarId) {
      assertSafeSecondaryCalendarId(input.existingCalendarId);
      const existing = this.calendars.get(input.existingCalendarId);
      if (existing && !existing.deleted && existing.accountSub === input.accountSub) {
        existing.timeZone = input.timeZone;
        return { calendarId: existing.id, created: false, recreatedFromDeleted: false };
      }
      // Dedicated calendar was deleted remotely — recreate a fresh dedicated secondary calendar.
      const recreatedId = `sf-cal-${this.nextCalendarSeq++}@group.calendar.google.com`;
      this.calendars.set(recreatedId, {
        id: recreatedId,
        accountSub: input.accountSub,
        summary: input.summary,
        timeZone: input.timeZone,
        isPrimary: false,
        deleted: false,
        events: new Map(),
      });
      return { calendarId: recreatedId, created: true, recreatedFromDeleted: true };
    }

    // Reuse an existing non-deleted StudyFlow secondary calendar for this account if present.
    for (const cal of this.calendars.values()) {
      if (!cal.isPrimary && !cal.deleted && cal.accountSub === input.accountSub && cal.summary === input.summary) {
        cal.timeZone = input.timeZone;
        return { calendarId: cal.id, created: false, recreatedFromDeleted: false };
      }
    }

    const calendarId = `sf-cal-${this.nextCalendarSeq++}@group.calendar.google.com`;
    this.calendars.set(calendarId, {
      id: calendarId,
      accountSub: input.accountSub,
      summary: input.summary,
      timeZone: input.timeZone,
      isPrimary: false,
      deleted: false,
      events: new Map(),
    });
    return { calendarId, created: true, recreatedFromDeleted: false };
  }

  async upsertEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
    mode: 'create' | 'update';
  }): Promise<CalendarUpsertResult> {
    this.assertOnlineAndAuthed();
    assertSafeSecondaryCalendarId(input.calendarId);
    this.callLog.push({
      method: 'upsertEvent',
      calendarId: input.calendarId,
      eventId: input.event.eventId,
      detail: input.mode,
    });
    this.maybeInjectWriteFault();

    const cal = this.calendars.get(input.calendarId);
    if (!cal || cal.deleted || cal.accountSub !== input.accountSub) {
      throw new CalendarSyncError(
        'calendar_deleted',
        'The dedicated StudyFlow calendar was deleted on Google Calendar. Re-sync to recreate it.',
        true,
      );
    }

    const existing = cal.events.get(input.event.eventId);

    if (input.mode === 'create') {
      if (existing && !existing.deleted) {
        // Idempotent 409 Conflict recovery: update deterministic event ID in place with zero duplicates.
        cal.events.set(input.event.eventId, {
          payload: input.event,
          deleted: false,
          revisions: existing.revisions + 1,
        });
        return { eventId: input.event.eventId, status: 'recovered_conflict' };
      }
      if (existing && existing.deleted) {
        // Previously deleted deterministic ID (410) — recreate cleanly in place.
        cal.events.set(input.event.eventId, {
          payload: input.event,
          deleted: false,
          revisions: existing.revisions + 1,
        });
        return { eventId: input.event.eventId, status: 'recreated_after_remote_delete' };
      }
      cal.events.set(input.event.eventId, {
        payload: input.event,
        deleted: false,
        revisions: 1,
      });
      return { eventId: input.event.eventId, status: 'created' };
    }

    // Update mode
    if (!existing || existing.deleted) {
      // Remote event was manually deleted (404/410) — cleanly restore deterministic event ID.
      cal.events.set(input.event.eventId, {
        payload: input.event,
        deleted: false,
        revisions: (existing?.revisions ?? 0) + 1,
      });
      return { eventId: input.event.eventId, status: 'recreated_after_remote_delete' };
    }

    cal.events.set(input.event.eventId, {
      payload: input.event,
      deleted: false,
      revisions: existing.revisions + 1,
    });
    return { eventId: input.event.eventId, status: 'updated' };
  }

  async cancelEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<{ status: 'deleted' | 'already_gone' }> {
    this.assertOnlineAndAuthed();
    assertSafeSecondaryCalendarId(input.calendarId);
    this.callLog.push({
      method: 'cancelEvent',
      calendarId: input.calendarId,
      eventId: input.eventId,
    });
    this.maybeInjectWriteFault();

    const cal = this.calendars.get(input.calendarId);
    if (!cal || cal.deleted || cal.accountSub !== input.accountSub) {
      return { status: 'already_gone' };
    }
    const existing = cal.events.get(input.eventId);
    if (!existing || existing.deleted) {
      return { status: 'already_gone' };
    }
    existing.deleted = true;
    return { status: 'deleted' };
  }

  async deleteDedicatedCalendar(input: {
    accountSub: string;
    calendarId: string;
  }): Promise<void> {
    this.assertOnlineAndAuthed();
    assertSafeSecondaryCalendarId(input.calendarId);
    this.callLog.push({
      method: 'deleteDedicatedCalendar',
      calendarId: input.calendarId,
    });
    const cal = this.calendars.get(input.calendarId);
    if (cal && !cal.isPrimary && cal.accountSub === input.accountSub) {
      cal.deleted = true;
    }
  }

  async revokeLocalSession(): Promise<void> {
    this.callLog.push({ method: 'revokeLocalSession' });
    this.auth = null;
  }
}

let browserPreviewAdapter: MockGoogleCalendarAdapter | null = null;

/**
 * Shared in-memory preview adapter for Settings UI testing in browser mode.
 * Uses strictly synthetic preview identity with zero live Google API calls or credentials.
 */
export function getBrowserPreviewCalendarAdapter(): MockGoogleCalendarAdapter {
  if (!browserPreviewAdapter) {
    browserPreviewAdapter = new MockGoogleCalendarAdapter(null);
  }
  return browserPreviewAdapter;
}
