import { GoogleWorkspaceApiError, type GoogleWorkspaceClient } from '../googleWorkspaceClient';
import { assertSafeSecondaryCalendarId } from './syncEngine';
import {
  CalendarSyncError,
  type CalendarAuthContext,
  type CalendarEventPayload,
  type CalendarSyncErrorCode,
  type CalendarSyncLedger,
  type CalendarTransport,
  type CalendarUpsertResult,
} from './types';

function toCalendarError(err: unknown): CalendarSyncError {
  if (err instanceof CalendarSyncError) return err;
  if (err instanceof GoogleWorkspaceApiError) {
    const codeMap: Record<string, CalendarSyncErrorCode> = {
      offline: 'offline',
      revoked: 'revoked',
      wrong_account: 'wrong_account',
      scope_violation: 'scope_violation',
      primary_calendar_forbidden: 'primary_calendar_forbidden',
      calendar_deleted: 'calendar_deleted',
      rate_limited: 'rate_limited',
      disabled: 'revoked',
    };
    const code = codeMap[err.code] ?? 'transport_error';
    return new CalendarSyncError(code, err.message, err.retryable);
  }
  return new CalendarSyncError(
    'transport_error',
    err instanceof Error ? err.message : String(err),
    false,
  );
}

/**
 * Narrow client CalendarTransport backed exclusively by StudyFlow's
 * server-side OAuth + `/api/integrations/google/calendar/*` endpoints.
 * Never holds OAuth tokens in browser memory or contacts Google directly.
 */
export class ServerGoogleCalendarAdapter implements CalendarTransport {
  readonly mode = 'server' as const;
  private readonly client: GoogleWorkspaceClient;

  constructor(client: GoogleWorkspaceClient) {
    this.client = client;
  }

  hasActiveSession(accountSub: string | null): boolean {
    if (!accountSub) return false;
    const status = this.client.getCachedStatus();
    return Boolean(status?.enabled && status.connected && status.accountSub === accountSub);
  }

  verifySyncedState(input: {
    accountSub: string;
    ledger: CalendarSyncLedger;
    projected: CalendarEventPayload[];
  }): boolean {
    if (!this.hasActiveSession(input.accountSub)) return false;
    const binding = this.client.getCachedStatus()?.calendarBinding;
    if (!binding || !binding.calendarId || binding.calendarId !== input.ledger.calendarId) {
      return false;
    }
    return binding.ownedEventCount === input.projected.length;
  }

  async getAuthContext(): Promise<CalendarAuthContext | null> {
    try {
      const status = await this.client.getStatus();
      if (!status.enabled || !status.connected || !status.accountSub) {
        return null;
      }
      return {
        accountSub: status.accountSub,
        accountLabel: 'Google account verified',
        grantedScopes: status.grantedScopes,
      };
    } catch (err) {
      throw toCalendarError(err);
    }
  }

  async ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    summary: string;
    timeZone: string;
  }): ReturnType<CalendarTransport['ensureDedicatedCalendar']> {
    if (input.existingCalendarId) {
      assertSafeSecondaryCalendarId(input.existingCalendarId);
    }
    try {
      const res = await this.client.post<{
        calendarId: string;
        created: boolean;
        recreatedFromDeleted: boolean;
        ownedEventIds?: string[];
      }>('/api/integrations/google/calendar/ensure', input);
      assertSafeSecondaryCalendarId(res.calendarId);
      await this.client.getStatus().catch(() => undefined);
      return res;
    } catch (err) {
      throw toCalendarError(err);
    }
  }

  async upsertEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
    mode: 'create' | 'update';
  }): Promise<CalendarUpsertResult> {
    assertSafeSecondaryCalendarId(input.calendarId);
    try {
      const res = await this.client.post<CalendarUpsertResult & { ownedEventCount?: number }>(
        '/api/integrations/google/calendar/upsert',
        input,
      );
      if (typeof res.ownedEventCount === 'number') {
        this.client.updateCachedCalendarBinding({
          calendarId: input.calendarId,
          ownedEventCount: res.ownedEventCount,
        });
      }
      return { eventId: res.eventId, status: res.status };
    } catch (err) {
      throw toCalendarError(err);
    }
  }

  async cancelEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<{ status: 'deleted' | 'already_gone' }> {
    assertSafeSecondaryCalendarId(input.calendarId);
    try {
      const res = await this.client.post<{
        status: 'deleted' | 'already_gone';
        ownedEventCount?: number;
      }>('/api/integrations/google/calendar/cancel', input);
      if (typeof res.ownedEventCount === 'number') {
        this.client.updateCachedCalendarBinding({
          calendarId: input.calendarId,
          ownedEventCount: res.ownedEventCount,
        });
      }
      return { status: res.status };
    } catch (err) {
      throw toCalendarError(err);
    }
  }

  async revokeLocalSession(): Promise<void> {
    try {
      await this.client.disconnect();
    } catch (err) {
      throw toCalendarError(err);
    }
  }
}
