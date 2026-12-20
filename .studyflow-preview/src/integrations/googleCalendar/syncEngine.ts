import { isValidGoogleCalendarEventId } from './eventId';
import { resolveScheduleTimeZone } from './projector';
import {
  CalendarSyncError,
  DEDICATED_CALENDAR_DEFAULT_NAME,
  DEFAULT_CALENDAR_SYNC_CATEGORIES,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  type CalendarAuthContext,
  type CalendarEventPayload,
  type CalendarSyncCategories,
  type CalendarSyncErrorCode,
  type CalendarSyncErrorInfo,
  type CalendarSyncExcludedCounts,
  type CalendarSyncLedger,
  type CalendarSyncLedgerEntry,
  type CalendarSyncPlan,
  type CalendarSyncResult,
  type CalendarTransport,
} from './types';

const FORBIDDEN_BROAD_CALENDAR_SCOPES = new Set([
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.calendars',
]);

export function createDefaultCalendarSyncLedger(timeZone?: string): CalendarSyncLedger {
  return {
    enabled: false,
    accountSub: null,
    accountLabel: undefined,
    calendarId: null,
    calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
    timeZone: resolveScheduleTimeZone(timeZone),
    categories: { ...DEFAULT_CALENDAR_SYNC_CATEGORIES },
    syncedItems: {},
    lastSyncedAt: null,
    lastError: null,
  };
}

export function normalizeCalendarSyncLedger(
  raw: Partial<CalendarSyncLedger> | undefined,
  fallbackTimeZone?: string,
): CalendarSyncLedger {
  const base = createDefaultCalendarSyncLedger(fallbackTimeZone);
  if (!raw) return base;
  const categories: CalendarSyncCategories = {
    studyBlocks: raw.categories?.studyBlocks ?? DEFAULT_CALENDAR_SYNC_CATEGORIES.studyBlocks,
    exams: raw.categories?.exams ?? DEFAULT_CALENDAR_SYNC_CATEGORIES.exams,
    sleepBlocks: raw.categories?.sleepBlocks ?? DEFAULT_CALENDAR_SYNC_CATEGORIES.sleepBlocks,
    freeBlocks: raw.categories?.freeBlocks ?? DEFAULT_CALENDAR_SYNC_CATEGORIES.freeBlocks,
    focusLogs: raw.categories?.focusLogs ?? DEFAULT_CALENDAR_SYNC_CATEGORIES.focusLogs,
  };
  return {
    enabled: Boolean(raw.enabled),
    accountSub: typeof raw.accountSub === 'string' && raw.accountSub.trim() ? raw.accountSub.trim() : null,
    accountLabel: typeof raw.accountLabel === 'string' && raw.accountLabel.trim() ? raw.accountLabel.trim() : undefined,
    calendarId: typeof raw.calendarId === 'string' && raw.calendarId.trim() ? raw.calendarId.trim() : null,
    calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
    timeZone: resolveScheduleTimeZone(raw.timeZone ?? fallbackTimeZone),
    categories,
    syncedItems:
      raw.syncedItems && typeof raw.syncedItems === 'object'
        ? { ...raw.syncedItems }
        : {},
    lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
    lastError: raw.lastError ?? null,
  };
}

export function selectCalendarSyncLedger(
  accountSub: string | null,
  savedByAccount: Readonly<Record<string, CalendarSyncLedger>> | undefined,
  legacy: CalendarSyncLedger | undefined,
  fallbackTimeZone?: string,
): CalendarSyncLedger {
  const selected = accountSub && savedByAccount && Object.hasOwn(savedByAccount, accountSub)
    ? savedByAccount[accountSub]
    : legacy?.accountSub === accountSub ? legacy : undefined;
  return normalizeCalendarSyncLedger(selected?.accountSub === accountSub ? selected : undefined, fallbackTimeZone);
}

export function assertLeastPrivilegeCalendarAuth(
  auth: CalendarAuthContext | null,
  expectedAccountSub?: string | null,
): CalendarAuthContext {
  if (!auth || !auth.accountSub.trim()) {
    throw new CalendarSyncError(
      'revoked',
      'Google Calendar authorization is missing or was revoked. Reconnect Google Calendar to continue.',
      false,
    );
  }
  if (!auth.grantedScopes.includes(GOOGLE_CALENDAR_APP_CREATED_SCOPE)) {
    throw new CalendarSyncError(
      'scope_violation',
      `Google Calendar sync requires only ${GOOGLE_CALENDAR_APP_CREATED_SCOPE}.`,
      false,
    );
  }
  for (const scope of auth.grantedScopes) {
    if (FORBIDDEN_BROAD_CALENDAR_SCOPES.has(scope)) {
      throw new CalendarSyncError(
        'scope_violation',
        `Refusing over-broad Calendar scope (${scope}); StudyFlow only uses calendar.app.created.`,
        false,
      );
    }
  }
  if (expectedAccountSub && auth.accountSub !== expectedAccountSub) {
    throw new CalendarSyncError(
      'wrong_account',
      'The signed-in Google account does not match the account bound to StudyFlow Calendar sync. Switch back or disconnect before syncing.',
      false,
    );
  }
  return auth;
}

export function assertSafeSecondaryCalendarId(calendarId: string): void {
  const trimmed = calendarId.trim();
  if (!trimmed) {
    throw new CalendarSyncError(
      'primary_calendar_forbidden',
      'Dedicated Google Calendar ID is missing.',
      false,
    );
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === 'primary' ||
    (lower.includes('@') && !lower.endsWith('@group.calendar.google.com'))
  ) {
    throw new CalendarSyncError(
      'primary_calendar_forbidden',
      'StudyFlow refuses to read or modify a personal or primary Google Calendar.',
      false,
    );
  }
}

export function toCalendarSyncErrorInfo(error: unknown, nowIso = new Date().toISOString()): CalendarSyncErrorInfo {
  if (error instanceof CalendarSyncError) {
    return {
      code: error.code,
      message: error.message,
      occurredAt: nowIso,
      retryable: error.retryable,
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  const code: CalendarSyncErrorCode = /offline|network|fetch/i.test(message)
    ? 'offline'
    : 'transport_error';
  return {
    code,
    message,
    occurredAt: nowIso,
    retryable: code === 'offline',
  };
}

/**
 * Pure, read-only diff between projected StudyFlow events and the persisted per-account
 * sync ledger. Never invokes transport or mutates workspace state.
 */
export function buildCalendarSyncPlan(input: {
  accountSub: string;
  ledger: CalendarSyncLedger;
  projected: CalendarEventPayload[];
  excludedCounts: CalendarSyncExcludedCounts;
  timeZone: string;
}): CalendarSyncPlan {
  const sameAccount = !input.ledger.accountSub || input.ledger.accountSub === input.accountSub;
  const previousMap = sameAccount ? input.ledger.syncedItems : {};
  const projectedBySource = new Map<string, CalendarEventPayload>();

  const create: CalendarEventPayload[] = [];
  const update: CalendarEventPayload[] = [];
  let unchangedCount = 0;

  for (const event of input.projected) {
    projectedBySource.set(event.sourceId, event);
    const existing = previousMap[event.sourceId];
    if (!existing) {
      create.push(event);
    } else if (existing.payloadHash !== event.payloadHash || existing.eventId !== event.eventId) {
      update.push(event);
    } else {
      unchangedCount += 1;
    }
  }

  const cancel: CalendarSyncLedgerEntry[] = [];
  for (const [sourceId, entry] of Object.entries(previousMap)) {
    if (!projectedBySource.has(sourceId)) {
      cancel.push(entry);
    }
  }
  cancel.sort(
    (a, b) =>
      a.startDateTime.localeCompare(b.startDateTime) ||
      a.sourceId.localeCompare(b.sourceId),
  );

  return {
    accountSub: input.accountSub,
    calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
    timeZone: resolveScheduleTimeZone(input.timeZone),
    create,
    update,
    cancel,
    unchangedCount,
    excludedCounts: input.excludedCounts,
  };
}

function toLedgerEntry(event: CalendarEventPayload, syncedAt: string): CalendarSyncLedgerEntry {
  return {
    sourceId: event.sourceId,
    eventId: event.eventId,
    payloadHash: event.payloadHash,
    summary: event.summary,
    kind: event.kind,
    startDateTime: event.start.dateTime,
    timeZone: event.start.timeZone,
    syncedAt,
  };
}

export async function connectCalendarSync(input: {
  transport: CalendarTransport;
  ledger: CalendarSyncLedger;
  timeZone?: string;
}): Promise<{ ok: true; ledger: CalendarSyncLedger } | { ok: false; ledger: CalendarSyncLedger; error: CalendarSyncErrorInfo }> {
  const nowIso = new Date().toISOString();
  const timeZone = resolveScheduleTimeZone(input.timeZone ?? input.ledger.timeZone);
  try {
    const auth = assertLeastPrivilegeCalendarAuth(
      await input.transport.getAuthContext(),
      input.ledger.enabled ? input.ledger.accountSub : null,
    );
    const ensured = await input.transport.ensureDedicatedCalendar({
      accountSub: auth.accountSub,
      existingCalendarId:
        input.ledger.accountSub === auth.accountSub ? input.ledger.calendarId : null,
      summary: DEDICATED_CALENDAR_DEFAULT_NAME,
      timeZone,
    });
    assertSafeSecondaryCalendarId(ensured.calendarId);
    const sameBinding =
      input.ledger.accountSub === auth.accountSub &&
      input.ledger.calendarId === ensured.calendarId &&
      !ensured.recreatedFromDeleted;
    return {
      ok: true,
      ledger: {
        ...input.ledger,
        enabled: true,
        accountSub: auth.accountSub,
        accountLabel: auth.accountLabel,
        calendarId: ensured.calendarId,
        calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
        timeZone,
        syncedItems: sameBinding ? { ...input.ledger.syncedItems } : {},
        lastError: null,
      },
    };
  } catch (error) {
    const errInfo = toCalendarSyncErrorInfo(error, nowIso);
    return {
      ok: false,
      ledger: { ...input.ledger, lastError: errInfo },
      error: errInfo,
    };
  }
}

export async function executeCalendarSync(input: {
  transport: CalendarTransport;
  ledger: CalendarSyncLedger;
  projected: CalendarEventPayload[];
  excludedCounts: CalendarSyncExcludedCounts;
  timeZone: string;
  activeFocusRunning?: boolean;
  nowIso?: string;
}): Promise<CalendarSyncResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const timeZone = resolveScheduleTimeZone(input.timeZone);
  const focusProtected = true;

  let workingSyncedItems: Record<string, CalendarSyncLedgerEntry> = { ...input.ledger.syncedItems };
  let resolvedCalendarId = input.ledger.calendarId;
  let resolvedAccountSub = input.ledger.accountSub;
  let resolvedAccountLabel = input.ledger.accountLabel;
  let created = 0;
  let updated = 0;
  let cancelled = 0;
  let unchanged = 0;
  let recoveredConflicts = 0;
  let recreatedEvents = 0;
  let recreatedCalendar = false;

  try {
    const auth = assertLeastPrivilegeCalendarAuth(
      await input.transport.getAuthContext(),
      input.ledger.accountSub,
    );
    resolvedAccountSub = auth.accountSub;
    resolvedAccountLabel = auth.accountLabel ?? resolvedAccountLabel;

    const ensured = await input.transport.ensureDedicatedCalendar({
      accountSub: auth.accountSub,
      existingCalendarId: input.ledger.calendarId,
      summary: DEDICATED_CALENDAR_DEFAULT_NAME,
      timeZone,
    });
    assertSafeSecondaryCalendarId(ensured.calendarId);
    resolvedCalendarId = ensured.calendarId;
    recreatedCalendar = ensured.recreatedFromDeleted;

    if (recreatedCalendar) {
      // Dedicated calendar was remotely deleted; reset stale ledger so all current items recreate cleanly.
      workingSyncedItems = {};
    }

    const ownedEventIds = ensured.ownedEventIds ? new Set(ensured.ownedEventIds) : undefined;
    if (ownedEventIds) {
      for (const [sourceId, entry] of Object.entries(workingSyncedItems)) {
        if (!ownedEventIds.has(entry.eventId)) delete workingSyncedItems[sourceId];
      }
    }

    const effectiveLedger: CalendarSyncLedger = {
      ...input.ledger,
      enabled: true,
      accountSub: auth.accountSub,
      accountLabel: resolvedAccountLabel,
      calendarId: resolvedCalendarId,
      timeZone,
      syncedItems: workingSyncedItems,
    };

    const plan = buildCalendarSyncPlan({
      accountSub: auth.accountSub,
      ledger: effectiveLedger,
      projected: input.projected,
      excludedCounts: input.excludedCounts,
      timeZone,
    });
    unchanged = plan.unchangedCount;

    for (const event of plan.create) {
      if (!isValidGoogleCalendarEventId(event.eventId)) {
        throw new CalendarSyncError('transport_error', `Invalid deterministic event ID for ${event.sourceId}.`);
      }
      const res = await input.transport.upsertEvent({
        accountSub: auth.accountSub,
        calendarId: resolvedCalendarId,
        event,
        mode: 'create',
      });
      if (res.status === 'recovered_conflict') recoveredConflicts += 1;
      created += 1;
      workingSyncedItems[event.sourceId] = toLedgerEntry(event, nowIso);
    }

    for (const event of plan.update) {
      if (!isValidGoogleCalendarEventId(event.eventId)) {
        throw new CalendarSyncError('transport_error', `Invalid deterministic event ID for ${event.sourceId}.`);
      }
      const res = await input.transport.upsertEvent({
        accountSub: auth.accountSub,
        calendarId: resolvedCalendarId,
        event,
        mode: 'update',
      });
      if (res.status === 'recreated_after_remote_delete') recreatedEvents += 1;
      updated += 1;
      workingSyncedItems[event.sourceId] = toLedgerEntry(event, nowIso);
    }

    const desiredIds = new Set(input.projected.map(event => event.eventId));
    const eventIdsToCancel = new Map<string, string>();
    for (const entry of plan.cancel) {
      if (desiredIds.has(entry.eventId)) {
        delete workingSyncedItems[entry.sourceId];
      } else {
        eventIdsToCancel.set(entry.eventId, entry.sourceId);
      }
    }

    if (input.transport.mode === 'mock') {
      for (const [eventId, sourceId] of eventIdsToCancel) {
        await input.transport.cancelEvent({ accountSub: auth.accountSub, calendarId: resolvedCalendarId, eventId });
        delete workingSyncedItems[sourceId];
        cancelled += 1;
      }
    } else if (
      eventIdsToCancel.size > 0 ||
      Array.from(ownedEventIds ?? []).some(id => !desiredIds.has(id))
    ) {
      // Server ownership authenticates an event, not the device's schedule lineage.
      // A fresh or stale device cannot distinguish a removed lesson from a lesson
      // it never loaded. Keep those events and persist any successful upserts.
      throw new CalendarSyncError(
        'review_required',
        'Events missing from this device were kept in the dedicated StudyFlow calendar. Review them in Google Calendar before syncing again.',
        false,
      );
    }

    return {
      ok: true,
      ledger: {
        ...input.ledger,
        enabled: true,
        accountSub: auth.accountSub,
        accountLabel: resolvedAccountLabel,
        calendarId: resolvedCalendarId,
        calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
        timeZone,
        syncedItems: workingSyncedItems,
        lastSyncedAt: nowIso,
        lastError: null,
      },
      created,
      updated,
      cancelled,
      unchanged,
      recoveredConflicts,
      recreatedEvents,
      recreatedCalendar,
      focusProtected,
    };
  } catch (error) {
    const errInfo = toCalendarSyncErrorInfo(error, nowIso);
    return {
      ok: false,
      ledger: {
        ...input.ledger,
        accountSub: resolvedAccountSub,
        accountLabel: resolvedAccountLabel,
        calendarId: resolvedCalendarId,
        timeZone,
        // Persist incremental progress made before the failure so retries never duplicate events.
        syncedItems: workingSyncedItems,
        lastError: errInfo,
      },
      created,
      updated,
      cancelled,
      unchanged,
      recoveredConflicts,
      recreatedEvents,
      recreatedCalendar,
      focusProtected,
      error: errInfo,
    };
  }
}

export async function disconnectCalendarSync(input: {
  transport: CalendarTransport;
  ledger: CalendarSyncLedger;
  /** Default false: disconnecting NEVER bulk-deletes events or deletes the dedicated calendar unless explicitly requested. */
  deleteRemoteCalendar?: boolean;
}): Promise<{ ok: true; ledger: CalendarSyncLedger; deletedRemoteCalendar: boolean }> {
  const shouldDeleteRemote = Boolean(input.deleteRemoteCalendar);
  let deletedRemoteCalendar = false;

  if (
    shouldDeleteRemote &&
    input.ledger.accountSub &&
    input.ledger.calendarId &&
    typeof input.transport.deleteDedicatedCalendar === 'function'
  ) {
    assertSafeSecondaryCalendarId(input.ledger.calendarId);
    await input.transport.deleteDedicatedCalendar({
      accountSub: input.ledger.accountSub,
      calendarId: input.ledger.calendarId,
    });
    deletedRemoteCalendar = true;
  }

  await input.transport.revokeLocalSession();

  return {
    ok: true,
    deletedRemoteCalendar,
    ledger: {
      ...createDefaultCalendarSyncLedger(input.ledger.timeZone),
      categories: { ...input.ledger.categories },
    },
  };
}
