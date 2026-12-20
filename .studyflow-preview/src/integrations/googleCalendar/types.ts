export const GOOGLE_CALENDAR_APP_CREATED_SCOPE =
  'https://www.googleapis.com/auth/calendar.app.created' as const;

export const DEDICATED_CALENDAR_DEFAULT_NAME = 'StudyFlow' as const;

export type CalendarSyncItemKind =
  | 'study_session'
  | 'recurring_occurrence'
  | 'exam'
  | 'sleep_block'
  | 'free_block'
  | 'focus_log';

export interface CalendarSyncCategories {
  /** Classes, revision blocks, and scheduled study sessions. Default: true. */
  studyBlocks: boolean;
  /** Scheduled exams from the Exams view. Default: true. */
  exams: boolean;
  /** Sleep blocks. Default: false. */
  sleepBlocks: boolean;
  /** Free time and non-study blocks. Default: false. */
  freeBlocks: boolean;
  /** Completed focus timer logs. Default: false. */
  focusLogs: boolean;
}

export const DEFAULT_CALENDAR_SYNC_CATEGORIES: CalendarSyncCategories = {
  studyBlocks: true,
  exams: true,
  sleepBlocks: false,
  freeBlocks: false,
  focusLogs: false,
};

export interface CalendarDateTime {
  /** Wall-clock local date-time formatted as YYYY-MM-DDTHH:mm:ss (no Z offset so IANA TZ rules apply across DST). */
  dateTime: string;
  /** IANA time zone identifier, e.g. Asia/Colombo or America/New_York. */
  timeZone: string;
}

export interface CalendarEventPayload {
  /** Deterministic per-account Google Calendar event ID ([a-v0-9], 5..1024 chars). */
  eventId: string;
  /** Stable StudyFlow item key used to correlate updates and cancellations. */
  sourceId: string;
  kind: CalendarSyncItemKind;
  summary: string;
  description: string;
  location?: string;
  start: CalendarDateTime;
  end: CalendarDateTime;
  payloadHash: string;
  extendedProperties: {
    private: {
      studyflowManaged: 'true';
      studyflowSourceId: string;
      studyflowKind: CalendarSyncItemKind;
      studyflowHash: string;
    };
  };
  subjectName?: string;
  recurringSeriesId?: string;
  isOverride?: boolean;
}

export interface CalendarSyncLedgerEntry {
  sourceId: string;
  eventId: string;
  payloadHash: string;
  summary: string;
  kind: CalendarSyncItemKind;
  startDateTime: string;
  timeZone: string;
  syncedAt: string;
}

export type CalendarSyncErrorCode =
  | 'offline'
  | 'revoked'
  | 'wrong_account'
  | 'scope_violation'
  | 'primary_calendar_forbidden'
  | 'calendar_deleted'
  | 'review_required'
  | 'event_deleted'
  | 'conflict'
  | 'rate_limited'
  | 'transport_error';

export interface CalendarSyncErrorInfo {
  code: CalendarSyncErrorCode;
  message: string;
  occurredAt: string;
  retryable: boolean;
}

export class CalendarSyncError extends Error {
  readonly code: CalendarSyncErrorCode;
  readonly retryable: boolean;

  constructor(code: CalendarSyncErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'CalendarSyncError';
    this.code = code;
    this.retryable = retryable;
  }
}

/**
 * Non-secret per-account sync ledger persisted in workspace preferences.
 * OAuth access/refresh tokens are NEVER stored in this structure.
 */
export interface CalendarSyncLedger {
  enabled: boolean;
  accountSub: string | null;
  accountLabel?: string;
  calendarId: string | null;
  calendarName: string;
  timeZone: string;
  categories: CalendarSyncCategories;
  syncedItems: Record<string, CalendarSyncLedgerEntry>;
  lastSyncedAt: string | null;
  lastError: CalendarSyncErrorInfo | null;
}

export interface CalendarSyncExcludedCounts {
  sleep: number;
  free: number;
  nonStudy: number;
  focusLogs: number;
  cancelledOccurrences: number;
}

export interface CalendarSyncPlan {
  accountSub: string;
  calendarName: string;
  timeZone: string;
  create: CalendarEventPayload[];
  update: CalendarEventPayload[];
  cancel: CalendarSyncLedgerEntry[];
  unchangedCount: number;
  excludedCounts: CalendarSyncExcludedCounts;
}

export interface CalendarAuthContext {
  accountSub: string;
  accountLabel?: string;
  grantedScopes: readonly string[];
}

export interface CalendarUpsertResult {
  eventId: string;
  status: 'created' | 'updated' | 'recovered_conflict' | 'recreated_after_remote_delete';
}

export interface CalendarTransport {
  readonly mode: 'mock' | 'server' | 'tauri_native';
  hasActiveSession?(accountSub: string | null): boolean;
  verifySyncedState?(input: {
    accountSub: string;
    ledger: CalendarSyncLedger;
    projected: CalendarEventPayload[];
  }): boolean;
  getAuthContext(): Promise<CalendarAuthContext | null>;
  ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    summary: string;
    timeZone: string;
  }): Promise<{
    calendarId: string;
    created: boolean;
    recreatedFromDeleted: boolean;
    ownedEventIds?: string[];
  }>;
  upsertEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
    mode: 'create' | 'update';
  }): Promise<CalendarUpsertResult>;
  cancelEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<{ status: 'deleted' | 'already_gone' }>;
  /**
   * Optional remote calendar deletion. NEVER invoked during default disconnect;
   * only used when the user explicitly opts in and confirms deletion.
   */
  deleteDedicatedCalendar?(input: {
    accountSub: string;
    calendarId: string;
  }): Promise<void>;
  revokeLocalSession(): Promise<void>;
}

export interface CalendarSyncResult {
  ok: boolean;
  ledger: CalendarSyncLedger;
  created: number;
  updated: number;
  cancelled: number;
  unchanged: number;
  recoveredConflicts: number;
  recreatedEvents: number;
  recreatedCalendar: boolean;
  focusProtected: boolean;
  error?: CalendarSyncErrorInfo;
}
