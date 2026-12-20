import type { CalendarEventPayload, CalendarSyncErrorInfo } from './types';

export type NativeCalendarConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'denied'
  | 'revoked';

export type NativeCalendarConflictReason =
  | 'remote_modified'
  | 'remote_deleted'
  | 'foreign_event_collision'
  | 'calendar_deleted';

export interface NativeComparableEventFields {
  summary: string;
  description: string;
  location: string;
  startDateTime: string;
  startTimeZone: string;
  endDateTime: string;
  endTimeZone: string;
}

export interface NativeSyncedBlockRecord {
  sourceId: string;
  sessionId: string;
  eventId: string;
  etag: string;
  payloadHash: string;
  lastSyncedPayload: NativeComparableEventFields;
  syncedAt: string;
}

export interface NativePendingCalendarOp {
  ownerKey?: string;
  opRevision: number;
  workspaceId: string;
  accountSub: string;
  sourceId: string;
  sessionId: string;
  eventId: string;
  kind: 'create' | 'update';
  expectedEtag: string | null;
  payload: CalendarEventPayload;
  queuedAt: string;
}

export interface NativePausedBlockConflict {
  sourceId: string;
  sessionId: string;
  eventId: string;
  reason: NativeCalendarConflictReason;
  message: string;
  detectedAt: string;
  remoteEtag?: string;
}

export interface NativeCalendarAccountState {
  accountSub: string;
  connectionStatus: NativeCalendarConnectionStatus;
  publishOptIn: boolean;
  calendarId: string | null;
  calendarName: string;
  timeZone: string;
  calendarDeletedPaused: boolean;
  calendarCreatePending?: boolean;
  preparedOps?: Record<string, NativePendingCalendarOp>;
  retryAtMs?: number;
  retryCount?: number;
  nextOpRevision: number;
  syncedBlocks: Record<string, NativeSyncedBlockRecord>;
  pendingOps: Record<string, NativePendingCalendarOp>;
  pausedConflicts: Record<string, NativePausedBlockConflict>;
  lastSyncedAt: string | null;
  lastError: CalendarSyncErrorInfo | null;
}

export interface NativeCalendarConsentFeedback {
  status: 'denied' | 'error';
  message: string;
  occurredAt: string;
}

/**
 * Durable, non-secret native Windows Planner -> Google Calendar outbox state.
 * Persisted inside WorkspaceSnapshot alongside Planner sessions so local edits
 * and pending calendar operations commit atomically in SQLite with zero network
 * inside the save lock. Never holds OAuth access or refresh tokens.
 */
export interface NativeCalendarWorkspaceState {
  ownerKey?: string;
  version: 1;
  workspaceId: string;
  activeAccountSub: string | null;
  accounts: Record<string, NativeCalendarAccountState>;
  lastConsentFeedback: NativeCalendarConsentFeedback | null;
}

export interface NativeRemoteEvent {
  id?: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

export type NativeCalendarUiStatusKind =
  | 'disconnected'
  | 'denied'
  | 'revoked'
  | 'connected_not_publishing'
  | 'conflict'
  | 'pending'
  | 'synced'
  | 'ready';

export interface NativeCalendarUiStatus {
  kind: NativeCalendarUiStatusKind;
  label: string;
  detail: string;
  pendingCount: number;
  conflictCount: number;
  syncedCount: number;
}
