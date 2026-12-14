import { permitted, type Publisher } from './publisher';
import { ownerKey, type Session } from '../../account/session';
import { validDay } from '../../study/intervals';
import type { StudySession, Subject } from '../../types/studyflow';
import { projectStudyFlowSchedule, resolveScheduleTimeZone } from './projector';
import {
  DEDICATED_CALENDAR_DEFAULT_NAME,
  type CalendarEventPayload,
  type CalendarSyncErrorCode,
  type CalendarSyncErrorInfo,
} from './types';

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


function generateWorkspaceId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ws-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Start an empty verified queue. Never stamp a legacy queue with a new owner. */
export function newPublisherQueue(session: Session): NativeCalendarWorkspaceState {
  return { ...createDefaultNativeCalendarWorkspaceState(session.workspace), ownerKey: ownerKey(session) };
}

export function createDefaultNativeCalendarWorkspaceState(
  workspaceId = generateWorkspaceId(),
): NativeCalendarWorkspaceState {
  return {
    version: 1,
    workspaceId,
    activeAccountSub: null,
    accounts: {},
    lastConsentFeedback: null,
  };
}

export function createDefaultNativeCalendarAccountState(
  accountSub: string,
  timeZone?: string,
): NativeCalendarAccountState {
  return {
    accountSub,
    connectionStatus: 'disconnected',
    publishOptIn: false,
    calendarId: null,
    calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
    timeZone: resolveScheduleTimeZone(timeZone),
    calendarDeletedPaused: false,
    nextOpRevision: 0,
    syncedBlocks: {},
    pendingOps: {},
    pausedConflicts: {},
    lastSyncedAt: null,
    lastError: null,
  };
}

export function normalizeNativeCalendarWorkspaceState(
  raw: Partial<NativeCalendarWorkspaceState> | undefined,
): NativeCalendarWorkspaceState {
  const workspaceId =
    typeof raw?.workspaceId === 'string' && raw.workspaceId.trim()
      ? raw.workspaceId.trim()
      : generateWorkspaceId();
  const activeAccountSub =
    typeof raw?.activeAccountSub === 'string' && raw.activeAccountSub.trim()
      ? raw.activeAccountSub.trim()
      : null;
  const accounts: Record<string, NativeCalendarAccountState> = {};
  if (raw?.accounts && typeof raw.accounts === 'object') {
    for (const [key, entry] of Object.entries(raw.accounts)) {
      if (!entry || typeof entry !== 'object') continue;
      const sub =
        typeof entry.accountSub === 'string' && entry.accountSub.trim()
          ? entry.accountSub.trim()
          : key.trim();
      if (!sub) continue;
      accounts[sub] = {
        accountSub: sub,
        connectionStatus:
          entry.connectionStatus === 'connected' ||
          entry.connectionStatus === 'denied' ||
          entry.connectionStatus === 'revoked'
            ? entry.connectionStatus
            : 'disconnected',
        publishOptIn: Boolean(entry.publishOptIn),
        calendarId:
          typeof entry.calendarId === 'string' && entry.calendarId.trim()
            ? entry.calendarId.trim()
            : null,
        calendarName: DEDICATED_CALENDAR_DEFAULT_NAME,
        timeZone: resolveScheduleTimeZone(entry.timeZone),
        calendarDeletedPaused: Boolean(entry.calendarDeletedPaused),
        calendarCreatePending: entry.calendarCreatePending === true,
        preparedOps: { ...entry.preparedOps },
        retryAtMs: Number.isFinite(entry.retryAtMs) ? entry.retryAtMs : undefined,
        retryCount: Number.isSafeInteger(entry.retryCount) ? entry.retryCount : undefined,
        nextOpRevision:
          typeof entry.nextOpRevision === 'number' &&
          Number.isSafeInteger(entry.nextOpRevision) &&
          entry.nextOpRevision >= 0
            ? entry.nextOpRevision
            : 0,
        syncedBlocks:
          entry.syncedBlocks && typeof entry.syncedBlocks === 'object'
            ? { ...entry.syncedBlocks }
            : {},
        pendingOps:
          entry.pendingOps && typeof entry.pendingOps === 'object'
            ? { ...entry.pendingOps }
            : {},
        pausedConflicts:
          entry.pausedConflicts && typeof entry.pausedConflicts === 'object'
            ? { ...entry.pausedConflicts }
            : {},
        lastSyncedAt: typeof entry.lastSyncedAt === 'string' ? entry.lastSyncedAt : null,
        lastError: entry.lastError ?? null,
      };
    }
  }
  const lastConsentFeedback =
    raw?.lastConsentFeedback &&
    (raw.lastConsentFeedback.status === 'denied' || raw.lastConsentFeedback.status === 'error') &&
    typeof raw.lastConsentFeedback.message === 'string' &&
    typeof raw.lastConsentFeedback.occurredAt === 'string'
      ? { ...raw.lastConsentFeedback }
      : null;
  return {
    version: 1,
    workspaceId,
    ...(raw?.ownerKey && {ownerKey: raw.ownerKey}),
    activeAccountSub: activeAccountSub && accounts[activeAccountSub] ? activeAccountSub : activeAccountSub,
    accounts,
    lastConsentFeedback,
  };
}

export function getActiveNativeCalendarAccount(
  state: NativeCalendarWorkspaceState | undefined,
): NativeCalendarAccountState | null {
  if (!state?.activeAccountSub) return null;
  return state.accounts[state.activeAccountSub] ?? null;
}

/**
 * Foundation scope: a single ordinary non-recurring study Planner block.
 * Sleep, free, non-study, and recurring series blocks are excluded here.
 */
export function isOrdinaryPlannerBlock(session: StudySession): boolean {
  if (!session || !session.id || session.recurring || session.id.startsWith('legacy-series-')) {
    return false;
  }
  if (
    (session.blockType && session.blockType !== 'study') ||
    'occurrence' in session || 'removed' in session ||
    session.countsTowardStudy === false
  ) {
    return false;
  }
  if (!validDay(session.date) || session.startHour < 0 || session.startHour >= 24) return false;
  if (
    !Number.isFinite(session.startHour) ||
    !Number.isFinite(session.durationHours) ||
    session.durationHours <= 0 ||
    session.durationHours > 24
  ) {
    return false;
  }
  return true;
}

/**
 * Reuses the existing StudyFlow schedule projector and deterministic per-account
 * Google Calendar event ID generator for one ordinary Planner block.
 */
export function projectOrdinaryPlannerBlock(input: {
  accountSub: string;
  session: StudySession;
  subjects: Subject[];
  timeZone?: string;
}): CalendarEventPayload | null {
  if (!input.accountSub.trim() || !isOrdinaryPlannerBlock(input.session)) {
    return null;
  }
  const projected = projectStudyFlowSchedule({
    accountSub: input.accountSub,
    timeZone: input.timeZone,
    categories: {
      studyBlocks: true,
      exams: false,
      sleepBlocks: false,
      freeBlocks: false,
      focusLogs: false,
    },
    subjects: [],
    savedSessions: [{ ...input.session, title: 'Study session', notes: undefined, location: undefined }],
    exams: [],
    focusHistory: [],
  });
  return projected.events[0] ?? null;
}

export function toComparableEventFields(
  payload: CalendarEventPayload,
): NativeComparableEventFields {
  return {
    summary: payload.summary.trim(),
    description: payload.description ?? '',
    location: payload.location?.trim() ?? '',
    startDateTime: payload.start.dateTime,
    startTimeZone: payload.start.timeZone,
    endDateTime: payload.end.dateTime,
    endTimeZone: payload.end.timeZone,
  };
}

function matchesEventInstant(actual: string | undefined, intended: string, timeZone: string): boolean {
  if (!actual || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(actual)) return false;
  const instant = Date.parse(actual);
  if (!Number.isFinite(instant)) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(intended)) {
    return Date.parse(intended) === instant;
  }
  if (instant % 1000 !== 0) return false;

  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, calendar: 'iso8601', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset',
    });
    const parts = (ms: number) => Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]));
    const local = parts(instant);
    // A wall time near a clock change may resolve to two different instants.
    // Fail closed rather than infer which occurrence Google chose for the write.
    const day = 86400000;
    if (parts(instant - day).timeZoneName !== local.timeZoneName ||
        parts(instant + day).timeZoneName !== local.timeZoneName) return false;
    return `${local.year.padStart(4, '0')}-${local.month}-${local.day}T${local.hour}:${local.minute}:${local.second}` === intended;
  } catch {
    return false;
  }
}

export function remoteEventMatchesPayload(
  remote: NativeRemoteEvent,
  intended: CalendarEventPayload,
): boolean {
  const expected = toComparableEventFields(intended);
  const remoteSummary = (remote.summary ?? '').trim();
  const remoteDescription = remote.description ?? '';
  const remoteLocation = (remote.location ?? '').trim();
  const remoteStartTz = remote.start?.timeZone?.trim();
  const remoteEndTz = remote.end?.timeZone?.trim();

  if (remoteSummary !== expected.summary) return false;
  if (remoteDescription !== expected.description) return false;
  if (remoteLocation !== expected.location) return false;
  if (!matchesEventInstant(remote.start?.dateTime, expected.startDateTime, expected.startTimeZone)) return false;
  if (!matchesEventInstant(remote.end?.dateTime, expected.endDateTime, expected.endTimeZone)) return false;
  if (remoteStartTz && remoteStartTz !== expected.startTimeZone) return false;
  if (remoteEndTz && remoteEndTz !== expected.endTimeZone) return false;
  return true;
}

export type LostCreateReconcileDecision =
  | { decision: 'reconcile_synced'; etag: string }
  | {
      decision: 'pause';
      reason: NativeCalendarConflictReason;
      message: string;
      remoteEtag?: string;
    };

/**
 * Reconciles an existing remote event encountered after a 409 Conflict on create
 * (lost create acknowledgement). Never authorizes a blind PUT.
 */
export function reconcileRemoteEventForCreate(
  intended: CalendarEventPayload,
  remote: NativeRemoteEvent | null,
): LostCreateReconcileDecision {
  if (!remote || remote.status === 'cancelled') {
    return {
      decision: 'pause',
      reason: 'remote_deleted',
      message:
        'This event was deleted in Google Calendar. StudyFlow paused syncing for this block and kept your local Planner entry unchanged.',
      remoteEtag: remote?.etag,
    };
  }
  const privateProps = remote.extendedProperties?.private;
  if (
    remote.id !== intended.eventId ||
    privateProps?.studyflowManaged !== 'true' ||
    privateProps?.studyflowSourceId !== intended.sourceId
  ) {
    return {
      decision: 'pause',
      reason: 'foreign_event_collision',
      message:
        'An unmanaged event already uses this Calendar ID. StudyFlow paused syncing for this block without overwriting Google Calendar.',
      remoteEtag: remote.etag,
    };
  }
  if (
    remote.etag &&
    privateProps.studyflowHash === intended.payloadHash &&
    remoteEventMatchesPayload(remote, intended)
  ) {
    return {
      decision: 'reconcile_synced',
      etag: remote.etag,
    };
  }
  return {
    decision: 'pause',
    reason: 'remote_modified',
    message:
      'This event differs in Google Calendar (possibly edited on another device). StudyFlow paused syncing for this block and kept your local Planner entry.',
    remoteEtag: remote.etag,
  };
}

function updateAccount(
  state: NativeCalendarWorkspaceState,
  accountSub: string,
  updater: (account: NativeCalendarAccountState) => NativeCalendarAccountState,
  fallbackTimeZone?: string,
): NativeCalendarWorkspaceState {
  const existing =
    state.accounts[accountSub] ??
    createDefaultNativeCalendarAccountState(accountSub, fallbackTimeZone);
  const nextAccount = updater(existing);
  if (nextAccount === existing) return state;
  return {
    ...state,
    accounts: {
      ...state.accounts,
      [accountSub]: nextAccount,
    },
  };
}

/**
 * Synchronous, pure outbox enqueue called alongside Planner session mutations so
 * the Planner block edit and pending operation save together in one atomic SQLite
 * snapshot write with zero network calls in the save lock.
 */
export function enqueueOrdinaryBlockMutation(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    publisher?: Publisher;
    session: StudySession;
    subjects: Subject[];
    timeZone?: string;
    nowIso?: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state?.activeAccountSub) return state;
  // Unbound v1 queues are retained for legacy recovery only. They cannot be flushed.
  if ((state.ownerKey || input.publisher) && !permitted(input.publisher, state, false)) return state;
  const account = state.accounts[state.activeAccountSub];
  if (!account || !account.publishOptIn) {
    return state;
  }
  if (!isOrdinaryPlannerBlock(input.session)) {
    return state;
  }
  const timeZone = resolveScheduleTimeZone(input.timeZone ?? account.timeZone);
  const payload = projectOrdinaryPlannerBlock({
    accountSub: account.accountSub,
    session: input.session,
    subjects: input.subjects,
    timeZone,
  });
  if (!payload) return state;

  // Never silently overwrite a block already paused due to a Google-side edit/delete.
  if (account.calendarDeletedPaused || account.pausedConflicts[payload.sourceId]) {
    return state;
  }

  const synced = account.syncedBlocks[payload.sourceId];
  const existingPending = account.pendingOps[payload.sourceId];
  if (synced && synced.payloadHash === payload.payloadHash && !existingPending) {
    return state;
  }
  if (existingPending && existingPending.payload.payloadHash === payload.payloadHash) {
    return state;
  }

  const nextOpRevision = account.nextOpRevision + 1;
  const queuedAt = input.nowIso ?? new Date().toISOString();
  const op: NativePendingCalendarOp = {
    ...(state.ownerKey && {ownerKey: state.ownerKey}),
    opRevision: nextOpRevision,
    workspaceId: state.workspaceId,
    accountSub: account.accountSub,
    sourceId: payload.sourceId,
    sessionId: input.session.id,
    eventId: payload.eventId,
    kind: synced ? 'update' : 'create',
    expectedEtag: synced ? synced.etag : null,
    payload,
    queuedAt,
  };

  return updateAccount(state, account.accountSub, (current) => ({
    ...current,
    timeZone,
    nextOpRevision,
    pendingOps: {
      ...current.pendingOps,
      [payload.sourceId]: op,
    },
  }));
}

/**
 * Records a successful Calendar-only OAuth connection without enabling publish
 * opt-in and without queueing or writing any Calendar data.
 */
export function recordNativeCalendarConnected(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    accountSub: string;
    timeZone?: string;
  },
): NativeCalendarWorkspaceState {
  const base = state ?? createDefaultNativeCalendarWorkspaceState();
  const timeZone = resolveScheduleTimeZone(input.timeZone);
  const next = updateAccount(
    base,
    input.accountSub,
    (account) => ({
      ...account,
      connectionStatus: 'connected',
      timeZone: account.calendarId ? account.timeZone : timeZone,
      lastError: account.lastError?.code === 'revoked' ? null : account.lastError,
    }),
    timeZone,
  );
  return {
    ...next,
    activeAccountSub: input.accountSub,
    lastConsentFeedback: null,
  };
}

export function recordNativeCalendarDenied(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    accountSub?: string | null;
    message: string;
    nowIso?: string;
  },
): NativeCalendarWorkspaceState {
  const base = state ?? createDefaultNativeCalendarWorkspaceState();
  const occurredAt = input.nowIso ?? new Date().toISOString();
  let next: NativeCalendarWorkspaceState = {
    ...base,
    lastConsentFeedback: {
      status: 'denied',
      message: input.message,
      occurredAt,
    },
  };
  if (input.accountSub && next.accounts[input.accountSub]) {
    next = updateAccount(next, input.accountSub, (account) => ({
      ...account,
      connectionStatus: account.connectionStatus === 'connected' ? 'connected' : 'denied',
    }));
  }
  return next;
}

export function recordNativeCalendarDisconnected(
  state: NativeCalendarWorkspaceState | undefined,
  accountSub: string,
): NativeCalendarWorkspaceState {
  const base = state ?? createDefaultNativeCalendarWorkspaceState();
  if (!base.accounts[accountSub]) {
    return {
      ...base,
      activeAccountSub: base.activeAccountSub === accountSub ? null : base.activeAccountSub,
    };
  }
  const next = updateAccount(base, accountSub, (account) => ({
    ...account,
    connectionStatus: 'disconnected',
    publishOptIn: false,
    lastError: null,
  }));
  return {
    ...next,
    activeAccountSub: next.activeAccountSub === accountSub ? null : next.activeAccountSub,
    lastConsentFeedback: null,
  };
}

/**
 * Explicit opt-in to publish ordinary Planner blocks to the dedicated StudyFlow
 * Google Calendar. Queues current unsynced ordinary blocks durably without
 * deleting any remote event merely because it is absent locally.
 */
export function enableNativeCalendarPublishOptIn(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    publisher?: Publisher;
    accountSub: string;
    sessions: StudySession[];
    subjects: Subject[];
    timeZone?: string;
    nowIso?: string;
  },
): NativeCalendarWorkspaceState {
  const base = state ?? createDefaultNativeCalendarWorkspaceState();
  if ((base.ownerKey || input.publisher) && (!permitted(input.publisher, base) ||
      input.accountSub !== base.activeAccountSub)) return base;
  const account = base.accounts[input.accountSub];
  if (!account || account.connectionStatus !== 'connected') {
    return base;
  }
  const timeZone = resolveScheduleTimeZone(input.timeZone ?? account.timeZone);
  let next: NativeCalendarWorkspaceState = {
    ...updateAccount(base, input.accountSub, (current) => ({
      ...current,
      publishOptIn: true,
      timeZone,
      lastError: null,
    })),
    activeAccountSub: input.accountSub,
    lastConsentFeedback: null,
  };
  for (const session of input.sessions) {
    next =
      enqueueOrdinaryBlockMutation(next, {
        publisher: input.publisher,
        session,
        subjects: input.subjects,
        timeZone,
        nowIso: input.nowIso,
      }) ?? next;
  }
  return next;
}

export function disableNativeCalendarPublishOptIn(
  state: NativeCalendarWorkspaceState | undefined,
  accountSub: string,
): NativeCalendarWorkspaceState {
  const base = state ?? createDefaultNativeCalendarWorkspaceState();
  if (!base.accounts[accountSub]) return base;
  return updateAccount(base, accountSub, (current) => ({
    ...current,
    publishOptIn: false,
  }));
}

export function applyNativeCalendarEnsured(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    workspaceId: string;
    accountSub: string;
    calendarId: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state || state.workspaceId !== input.workspaceId) return state;
  if (!state.accounts[input.accountSub]) return state;
  return updateAccount(state, input.accountSub, (account) => ({
    ...account,
    calendarId: input.calendarId,
    calendarCreatePending: false,
    calendarDeletedPaused: false,
    lastError: account.lastError?.code === 'calendar_deleted' ? null : account.lastError,
  }));
}

/**
 * Acknowledges a completed create/update ONLY for the exact workspace, account,
 * and operation revision. If a newer local edit superseded opRevision while the
 * network call was in flight, preserves the newer pending op and upgrades it to
 * an etag-guarded update with the newly returned remote etag.
 */
export function applyNativeCalendarOpSynced(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    workspaceId: string;
    accountSub: string;
    sourceId: string;
    opRevision: number;
    sessionId: string;
    eventId: string;
    etag: string;
    payload: CalendarEventPayload;
    syncedAt: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state || state.workspaceId !== input.workspaceId) return state;
  const account = state.accounts[input.accountSub];
  if (!account) return state;
  const pending = account.pendingOps[input.sourceId];
  if (
    !pending ||
    pending.workspaceId !== input.workspaceId ||
    pending.accountSub !== input.accountSub
  ) {
    return state;
  }
  const prepared = account.preparedOps?.[input.sourceId];
  if (!prepared || prepared.workspaceId !== input.workspaceId || prepared.accountSub !== input.accountSub ||
      prepared.opRevision !== input.opRevision || prepared.eventId !== input.eventId || prepared.sessionId !== input.sessionId ||
      prepared.payload.payloadHash !== input.payload.payloadHash || !input.etag || pending.opRevision < input.opRevision) {
    return state;
  }

  const preparedOps = { ...account.preparedOps };
  delete preparedOps[input.sourceId];
  const syncedRecord: NativeSyncedBlockRecord = {
    sourceId: input.sourceId,
    sessionId: input.sessionId,
    eventId: input.eventId,
    etag: input.etag,
    payloadHash: input.payload.payloadHash,
    lastSyncedPayload: toComparableEventFields(input.payload),
    syncedAt: input.syncedAt,
  };

  const nextPendingOps = { ...account.pendingOps };
  if (pending.opRevision === input.opRevision) {
    delete nextPendingOps[input.sourceId];
  } else {
    // A newer local edit happened while this request was in flight; keep it
    // pending and arm it with the newly confirmed remote etag.
    nextPendingOps[input.sourceId] = {
      ...pending,
      kind: 'update',
      expectedEtag: input.etag,
    };
  }

  return updateAccount(state, input.accountSub, (current) => ({
    ...current,
    preparedOps,
    retryAtMs: undefined,
    retryCount: undefined,
    syncedBlocks: {
      ...current.syncedBlocks,
      [input.sourceId]: syncedRecord,
    },
    pendingOps: nextPendingOps,
    lastSyncedAt: input.syncedAt,
    lastError: null,
  }));
}

export function applyNativeCalendarOpConflict(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    workspaceId: string;
    accountSub: string;
    sourceId: string;
    opRevision: number;
    sessionId: string;
    eventId: string;
    reason: NativeCalendarConflictReason;
    message: string;
    remoteEtag?: string;
    detectedAt: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state || state.workspaceId !== input.workspaceId) return state;
  const account = state.accounts[input.accountSub];
  if (!account) return state;

  if (input.reason === 'calendar_deleted') {
    return updateAccount(state, input.accountSub, (current) => ({
      ...current,
      calendarDeletedPaused: true,
      lastError: {
        code: 'calendar_deleted',
        message: input.message,
        occurredAt: input.detectedAt,
        retryable: false,
      },
    }));
  }

  const pending = account.pendingOps[input.sourceId];
  if (
    !pending ||
    pending.workspaceId !== input.workspaceId ||
    pending.accountSub !== input.accountSub ||
    pending.opRevision < input.opRevision
  ) {
    return state;
  }

  const nextPendingOps = { ...account.pendingOps };
  if (pending.opRevision === input.opRevision) delete nextPendingOps[input.sourceId];

  const conflict: NativePausedBlockConflict = {
    sourceId: input.sourceId,
    sessionId: input.sessionId,
    eventId: input.eventId,
    reason: input.reason,
    message: input.message,
    detectedAt: input.detectedAt,
    ...(input.remoteEtag ? { remoteEtag: input.remoteEtag } : {}),
  };

  return updateAccount(state, input.accountSub, (current) => ({
    ...current,
    pendingOps: nextPendingOps,
    pausedConflicts: {
      ...current.pausedConflicts,
      [input.sourceId]: conflict,
    },
    lastError: {
      code: 'conflict',
      message: input.message,
      occurredAt: input.detectedAt,
      retryable: false,
    },
  }));
}

export function applyNativeCalendarRevoked(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    workspaceId: string;
    accountSub: string;
    message: string;
    occurredAt: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state || state.workspaceId !== input.workspaceId) return state;
  if (!state.accounts[input.accountSub]) return state;
  return updateAccount(state, input.accountSub, (current) => ({
    ...current,
    connectionStatus: 'revoked',
    lastError: {
      code: 'revoked',
      message: input.message,
      occurredAt: input.occurredAt,
      retryable: false,
    },
  }));
}

export function applyNativeCalendarRetryableError(
  state: NativeCalendarWorkspaceState | undefined,
  input: {
    workspaceId: string;
    accountSub: string;
    code: Extract<CalendarSyncErrorCode, 'offline' | 'rate_limited' | 'transport_error'>;
    message: string;
    occurredAt: string;
  },
): NativeCalendarWorkspaceState | undefined {
  if (!state || state.workspaceId !== input.workspaceId) return state;
  if (!state.accounts[input.accountSub]) return state;
  return updateAccount(state, input.accountSub, (current) => ({
    ...current,
    retryCount: Math.min(8, (current.retryCount ?? 0) + 1),
    retryAtMs: Date.parse(input.occurredAt) + Math.min(300000, 5000 * 2 ** (current.retryCount ?? 0)),
    lastError: {
      code: input.code,
      message: input.message,
      occurredAt: input.occurredAt,
      retryable: true,
    },
  }));
}

export function listPendingOpsInOrder(
  account: NativeCalendarAccountState | null | undefined,
): NativePendingCalendarOp[] {
  if (!account) return [];
  return Object.values(account.pendingOps).filter((op) => !account.pausedConflicts[op.sourceId]).sort((a, b) => a.opRevision - b.opRevision);
}

/**
 * Computes accurate Settings status reporting across all required states:
 * usable connection, denied/revoked, pending, synced, or conflict.
 */
export function deriveNativeCalendarStatus(input: {
  state: NativeCalendarWorkspaceState | undefined;
  credentialConnected?: boolean | null;
  offline?: boolean;
}): NativeCalendarUiStatus {
  const account = getActiveNativeCalendarAccount(input.state);
  const feedback = input.state?.lastConsentFeedback;

  if (!account) {
    if (feedback?.status === 'denied') {
      return {
        kind: 'denied',
        label: 'Denied',
        detail: feedback.message,
        pendingCount: 0,
        conflictCount: 0,
        syncedCount: 0,
      };
    }
    return {
      kind: 'disconnected',
      label: 'Not connected',
      detail: 'Connect Google Calendar optionally to publish Planner blocks to a dedicated StudyFlow calendar.',
      pendingCount: 0,
      conflictCount: 0,
      syncedCount: 0,
    };
  }

  const pendingCount = Object.keys(account.pendingOps).length;
  const conflictCount =
    Object.keys(account.pausedConflicts).length + (account.calendarDeletedPaused ? 1 : 0);
  const syncedCount = Object.keys(account.syncedBlocks).length;

  if (account.connectionStatus === 'denied') {
    return {
      kind: 'denied',
      label: 'Denied',
      detail: feedback?.message ?? 'Google Calendar permission was denied.',
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (
    account.connectionStatus === 'revoked' ||
    (account.connectionStatus === 'connected' && input.credentialConnected === false)
  ) {
    return {
      kind: 'revoked',
      label: 'Revoked',
      detail:
        account.lastError?.code === 'revoked'
          ? account.lastError.message
          : 'Google Calendar permission is missing or was revoked. Local Planner blocks are preserved; reconnect to resume.',
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (account.connectionStatus !== 'connected') {
    if (feedback?.status === 'denied') {
      return {
        kind: 'denied',
        label: 'Denied',
        detail: feedback.message,
        pendingCount,
        conflictCount,
        syncedCount,
      };
    }
    return {
      kind: 'disconnected',
      label: 'Not connected',
      detail: 'Connect Google Calendar optionally to publish Planner blocks to a dedicated StudyFlow calendar.',
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (!account.publishOptIn) {
    return {
      kind: 'connected_not_publishing',
      label: 'Connected (publishing off)',
      detail: 'Calendar permission is ready. Opt in below to publish ordinary Planner blocks to your dedicated StudyFlow calendar.',
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (account.calendarCreatePending && !account.calendarId) {
    return {
      kind: 'pending',
      label: 'Awaiting calendar confirmation',
      detail: account.lastError?.code === 'review_required'
        ? account.lastError.message
        : 'Calendar creation has started. If interrupted, verify the result in Google Calendar; StudyFlow will not automatically create another calendar.',
      pendingCount, conflictCount, syncedCount,
    };
  }

  if (conflictCount > 0) {
    const firstConflict = Object.values(account.pausedConflicts)[0];
    return {
      kind: 'conflict',
      label: 'Conflict',
      detail:
        firstConflict?.message ??
        account.lastError?.message ??
        'A Google-side edit or deletion paused syncing for one or more blocks. Local Planner work was kept unchanged.',
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (pendingCount > 0) {
    return {
      kind: 'pending',
      label: input.offline || account.lastError?.code === 'offline' ? 'Pending (offline)' : 'Pending',
      detail:
        input.offline || account.lastError?.code === 'offline'
          ? `${pendingCount} Planner ${pendingCount === 1 ? 'change' : 'changes'} saved locally and waiting to reconnect.`
          : `${pendingCount} Planner ${pendingCount === 1 ? 'change' : 'changes'} queued to sync to your dedicated StudyFlow calendar.`,
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  if (account.calendarId && account.lastSyncedAt) {
    return {
      kind: 'synced',
      label: 'Synced',
      detail: `Dedicated "${account.calendarName}" calendar is up to date.`,
      pendingCount,
      conflictCount,
      syncedCount,
    };
  }

  return {
    kind: 'ready',
    label: 'Connected',
    detail: `Ready to publish ordinary Planner blocks to your dedicated "${account.calendarName}" calendar.`,
    pendingCount,
    conflictCount,
    syncedCount,
  };
}

/** A local deletion never translates to a Google deletion. */
export function dropUnsentNativeBlock(state: NativeCalendarWorkspaceState, sourceId: string): NativeCalendarWorkspaceState {
  const a = getActiveNativeCalendarAccount(state);
  if (!a?.pendingOps[sourceId]) return state;
  const pendingOps = { ...a.pendingOps };
  delete pendingOps[sourceId];
  return { ...state, accounts: { ...state.accounts, [a.accountSub]: { ...a, pendingOps } } };
}
