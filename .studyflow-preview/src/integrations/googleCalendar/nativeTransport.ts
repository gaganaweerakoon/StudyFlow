import { permitted, scopedOperation, type Publisher } from './publisher';
import { invoke } from '@tauri-apps/api/core';
import { isValidGoogleCalendarEventId } from './eventId';
import {
  applyNativeCalendarEnsured,
  applyNativeCalendarOpConflict,
  applyNativeCalendarOpSynced,
  applyNativeCalendarRetryableError,
  applyNativeCalendarRevoked,
  getActiveNativeCalendarAccount,
  listPendingOpsInOrder,
  reconcileRemoteEventForCreate,
  type NativeCalendarWorkspaceState,
  type NativeCalendarAccountState,
  type NativePendingCalendarOp,
  type NativeRemoteEvent,
} from './nativeOutbox';
import { assertSafeSecondaryCalendarId } from './syncEngine';
import {
  CalendarSyncError,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  type CalendarEventPayload,
  type CalendarSyncErrorCode,
} from './types';

export type NativeCalendarErrorCode = CalendarSyncErrorCode | 'denied' | 'sign_in_timeout' | 'sign_in_cancelled' | 'calendar_create_uncertain' | 'calendar_create_not_sent';

export class NativeCalendarError extends Error {
  readonly code: NativeCalendarErrorCode;
  readonly retryable: boolean;

  constructor(code: NativeCalendarErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'NativeCalendarError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface NativeCalendarConnectResult {
  accountSub: string;
  grantedScopes: string[];
}

export interface NativeCalendarCredentialStatus {
  available: boolean;
  connected: boolean;
  accountSub: string;
  grantedScopes: string[];
}

export type NativeCreateEventResult =
  | { outcome: 'created'; eventId: string; etag: string }
  | { outcome: 'already_exists'; eventId: string };

export type NativeGetEventResult =
  | { found: true; event: NativeRemoteEvent }
  | { found: false; status: 'deleted' };

export type NativeUpdateEventResult =
  | { outcome: 'updated'; eventId: string; etag: string }
  | { outcome: 'precondition_failed'; eventId: string }
  | { outcome: 'remote_deleted'; eventId: string };

export interface NativeCalendarTransport {
  connect(input?: {
    expectedAccountSub?: string | null;
    loginHint?: string | null;
    attemptId?: string;
  }): Promise<NativeCalendarConnectResult>;
  cancelConnect?(attemptId: string): Promise<boolean>;
  getCredentialStatus(accountSub: string): Promise<NativeCalendarCredentialStatus>;
  disconnect(accountSub: string): Promise<void>;
  ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    timeZone: string;
  }): Promise<{ calendarId: string; created: boolean }>;
  createEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
  }): Promise<NativeCreateEventResult>;
  getEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<NativeGetEventResult>;
  updateEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
    expectedEtag: string;
    event: CalendarEventPayload;
  }): Promise<NativeUpdateEventResult>;
}

const VALID_ERROR_CODES = new Set<NativeCalendarErrorCode>([
  'denied',
  'sign_in_timeout',
  'sign_in_cancelled',
  'calendar_create_uncertain',
  'calendar_create_not_sent',
  'offline',
  'revoked',
  'wrong_account',
  'scope_violation',
  'primary_calendar_forbidden',
  'calendar_deleted',
  'review_required',
  'event_deleted',
  'conflict',
  'rate_limited',
  'transport_error',
]);

export function parseNativeCalendarError(error: unknown): NativeCalendarError {
  if (error instanceof NativeCalendarError) return error;
  if (error instanceof CalendarSyncError) {
    return new NativeCalendarError(error.code, error.message, error.retryable);
  }
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as {
      code?: string;
      message?: string;
      retryable?: boolean;
    };
    if (
      parsed &&
      typeof parsed.code === 'string' &&
      VALID_ERROR_CODES.has(parsed.code as NativeCalendarErrorCode) &&
      typeof parsed.message === 'string'
    ) {
      return new NativeCalendarError(
        parsed.code as NativeCalendarErrorCode,
        parsed.message,
        Boolean(parsed.retryable),
      );
    }
  } catch {
    // Not a JSON-encoded native error string.
  }
  const isOffline = /offline|network|timed out|connect/i.test(raw);
  return new NativeCalendarError(
    isOffline ? 'offline' : 'transport_error',
    raw || 'Google Calendar request failed.',
    isOffline,
  );
}

/**
 * Narrow Tauri native transport delegating OAuth, Windows Credential Manager
 * storage, and Google Calendar v3 calls directly to src-tauri/src/google.rs.
 * Never receives or caches OAuth tokens in the webview.
 */
export class TauriNativeCalendarTransport implements NativeCalendarTransport {
  async connect(input?: {
    expectedAccountSub?: string | null;
    loginHint?: string | null;
    attemptId?: string;
  }): Promise<NativeCalendarConnectResult> {
    try {
      const result = await invoke<NativeCalendarConnectResult>('google_calendar_connect', {
        expectedAccountSub: input?.expectedAccountSub ?? null,
        loginHint: input?.loginHint ?? null,
        attemptId: input?.attemptId ?? globalThis.crypto.randomUUID(),
      });
      if (!result.grantedScopes?.includes(GOOGLE_CALENDAR_APP_CREATED_SCOPE)) {
        throw new NativeCalendarError(
          'scope_violation',
          'Google Calendar permission for app-created calendars was not granted.',
          false,
        );
      }
      return result;
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async cancelConnect(attemptId: string): Promise<boolean> {
    try {
      return await invoke<boolean>('google_calendar_cancel_sign_in', { attemptId });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async getCredentialStatus(accountSub: string): Promise<NativeCalendarCredentialStatus> {
    try {
      return await invoke<NativeCalendarCredentialStatus>('google_calendar_status', {
        accountSub,
      });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async disconnect(accountSub: string): Promise<void> {
    try {
      await invoke('google_calendar_disconnect', { accountSub });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async ensureDedicatedCalendar(input: {
    accountSub: string;
    existingCalendarId: string | null;
    timeZone: string;
  }): Promise<{ calendarId: string; created: boolean }> {
    if (input.existingCalendarId) {
      assertSafeSecondaryCalendarId(input.existingCalendarId);
    }
    try {
      const result = await invoke<{ calendarId: string; created: boolean }>(
        'google_calendar_ensure_calendar',
        {
          accountSub: input.accountSub,
          existingCalendarId: input.existingCalendarId,
          timeZone: input.timeZone,
        },
      );
      assertSafeSecondaryCalendarId(result.calendarId);
      return result;
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async createEvent(input: {
    accountSub: string;
    calendarId: string;
    event: CalendarEventPayload;
  }): Promise<NativeCreateEventResult> {
    assertSafeSecondaryCalendarId(input.calendarId);
    if (!isValidGoogleCalendarEventId(input.event.eventId)) {
      throw new NativeCalendarError('transport_error', 'Invalid deterministic Calendar event ID.');
    }
    try {
      return await invoke<NativeCreateEventResult>('google_calendar_create_event', {
        accountSub: input.accountSub,
        calendarId: input.calendarId,
        event: input.event,
      });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async getEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
  }): Promise<NativeGetEventResult> {
    assertSafeSecondaryCalendarId(input.calendarId);
    if (!isValidGoogleCalendarEventId(input.eventId)) {
      throw new NativeCalendarError('transport_error', 'Invalid deterministic Calendar event ID.');
    }
    try {
      return await invoke<NativeGetEventResult>('google_calendar_get_event', {
        accountSub: input.accountSub,
        calendarId: input.calendarId,
        eventId: input.eventId,
      });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }

  async updateEvent(input: {
    accountSub: string;
    calendarId: string;
    eventId: string;
    expectedEtag: string;
    event: CalendarEventPayload;
  }): Promise<NativeUpdateEventResult> {
    assertSafeSecondaryCalendarId(input.calendarId);
    if (!isValidGoogleCalendarEventId(input.eventId)) {
      throw new NativeCalendarError('transport_error', 'Invalid deterministic Calendar event ID.');
    }
    try {
      return await invoke<NativeUpdateEventResult>('google_calendar_update_event', {
        accountSub: input.accountSub,
        calendarId: input.calendarId,
        eventId: input.eventId,
        expectedEtag: input.expectedEtag,
        event: input.event,
      });
    } catch (error) {
      throw parseNativeCalendarError(error);
    }
  }
}

export interface FlushNativeOutboxResult {
  processed: number;
  synced: number;
  reconciled: number;
  pausedConflicts: number;
  stoppedReason?: 'not_ready' | 'offline' | 'revoked' | 'calendar_deleted' | 'error';
}

/**
 * Drains durable pending Planner-to-Calendar operations strictly OUTSIDE the
 * workspace save lock. Each network send reads the latest state, executes over
 * the native transport with zero lock held, and commits its acknowledgement
 * only if the exact (workspaceId, accountSub, sourceId, opRevision) still matches.
 */
interface FlushInput {
  publisher?: Publisher;
  transport: NativeCalendarTransport;
  readState: () => NativeCalendarWorkspaceState | undefined;
  commitState: (
    updater: (
      current: NativeCalendarWorkspaceState | undefined,
    ) => NativeCalendarWorkspaceState | undefined,
  ) => Promise<void>;
  prepareDispatch?: (request: { workspaceId: string; accountSub: string; calendarId: string | null; sourceId?: string; opRevision?: number }) => Promise<boolean>;
  nowIso?: () => string;
}

export async function flushNativeCalendarOutbox(input: FlushInput): Promise<FlushNativeOutboxResult> {
  const { publisher, readState, commitState } = input;
  const stopped: FlushNativeOutboxResult = {processed:0,synced:0,reconciled:0,pausedConflicts:0,stoppedReason:'not_ready'};
  const allowed = (state = readState()) => {
    if (!permitted(publisher, state) || !state) return false;
    const a = state.accounts[publisher.session.googleSub];
    return a.publishOptIn && !a.calendarDeletedPaused &&
      [...Object.values(a.pendingOps), ...Object.values(a.preparedOps ?? {})].every(op => scopedOperation(op,publisher));
  };
  if (!allowed()) return stopped;
  const originalTarget = getActiveNativeCalendarAccount(readState())?.calendarId;
  const sameTarget = (state: NativeCalendarWorkspaceState | undefined) =>
    !originalTarget || getActiveNativeCalendarAccount(state)?.calendarId === originalTarget;
  const result = await drain({
    ...input,
    readState: () => { const state = readState(); return state && sameTarget(state) && allowed(state) ? state : undefined; },
    commitState: update => commitState(state => state && sameTarget(state) && allowed(state) ? update(state) : state),
    beforeSend: () => {
      if (!sameTarget(readState()) || !allowed()) throw new Error('Publisher session ended');
      return input.transport;
    },
  });
  return permitted(publisher,readState()) || result.stoppedReason === 'revoked' ? result : stopped;
}

async function drain(input: FlushInput & {beforeSend: () => NativeCalendarTransport}): Promise<FlushNativeOutboxResult> {
  const now = input.nowIso ?? (() => new Date().toISOString());
  const initialState = input.readState();
  const initialAccount = getActiveNativeCalendarAccount(initialState);
  if (
    !initialState ||
    !initialAccount ||
    !initialAccount.publishOptIn ||
    initialAccount.connectionStatus !== 'connected' ||
    initialAccount.calendarDeletedPaused
  ) {
    return {
      processed: 0,
      synced: 0,
      reconciled: 0,
      pausedConflicts: 0,
      stoppedReason: 'not_ready',
    };
  }

  const workspaceId = initialState.workspaceId;
  const accountSub = initialAccount.accountSub;
  let calendarId = initialAccount.calendarId;
  let processed = 0;
  let synced = 0;
  let reconciled = 0;
  let pausedConflicts = 0;

  const initialOps = listPendingOpsInOrder(initialAccount);
  if (initialOps.length === 0) {
    return { processed: 0, synced: 0, reconciled: 0, pausedConflicts: 0 };
  }

  const ready = (state: NativeCalendarWorkspaceState | undefined, id: string | null) => {
    const a = state?.accounts[accountSub];
    return state?.workspaceId === workspaceId && state.activeAccountSub === accountSub && a?.connectionStatus === 'connected' && a.publishOptIn && !a.calendarDeletedPaused && a.calendarId === id ? a : undefined;
  };
  const change = (id: string | null, edit: (a: NativeCalendarAccountState) => NativeCalendarAccountState) =>
    input.commitState(state => {
      const a = ready(state, id);
      if (!state || !a) return state;
      return { ...state, accounts: { ...state.accounts, [accountSub]: edit(a) } };
    });
  const permit = async (id: string | null, op?: NativePendingCalendarOp) => {
    const valid = () => {
      const a = ready(input.readState(), id);
      return !!a && (op ? !a.pausedConflicts[op.sourceId] && a.pendingOps[op.sourceId]?.opRevision === op.opRevision && a.preparedOps?.[op.sourceId]?.opRevision === op.opRevision : a.calendarCreatePending === true);
    };
    if (!valid()) return false;
    try {
      return (!input.prepareDispatch || await input.prepareDispatch({workspaceId,accountSub,calendarId:id,...(op && {sourceId:op.sourceId,opRevision:op.opRevision})})) && valid();
    } catch { return false; }
  };
  const stop = (): FlushNativeOutboxResult => ({ processed,synced,reconciled,pausedConflicts,stoppedReason:'not_ready' });
  if (!calendarId) {
    if (initialAccount.calendarCreatePending) return stop();
    let claimed = false;
    await change(null, a => {
      if (a.calendarCreatePending) return a;
      claimed = true;
      return { ...a, calendarCreatePending: true };
    });
    if (!claimed) return stop();
    if (!await permit(null)) {
      await change(null, a => ({ ...a, calendarCreatePending: false }));
      return stop();
    }
    try {
      const ensured = await input.beforeSend().ensureDedicatedCalendar({
        accountSub,
        existingCalendarId: null,
        timeZone: initialAccount.timeZone,
      });
      assertSafeSecondaryCalendarId(ensured.calendarId);
      calendarId = ensured.calendarId;
      await input.commitState((current) =>
        applyNativeCalendarEnsured(current, {
          workspaceId,
          accountSub,
          calendarId: ensured.calendarId,
        }),
      );
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      // Rust reports every ambiguous calendars.insert outcome explicitly. A
      // crash before recording the response leaves the durable marker intact.
      if (parsed.code !== 'calendar_create_not_sent') {
        await change(null, a => ({ ...a, lastError: {code:'review_required',message:'Calendar creation could not be confirmed. Automatic creation is paused to avoid a duplicate.',occurredAt:now(),retryable:false} }));
        return stop();
      }
      await change(null, a => ({ ...a, calendarCreatePending: false }));
      if (!parsed.retryable) {
        await change(null, a => ({
          ...a,
          retryAtMs: undefined,
          retryCount: undefined,
          lastError: { code: 'review_required', message: parsed.message, occurredAt: now(), retryable: false },
        }));
        return stop();
      }
      const offline = /offline|network|connection|timed out/i.test(parsed.message);
      await input.commitState((current) =>
        applyNativeCalendarRetryableError(current, {
          workspaceId,
          accountSub,
          code: offline ? 'offline' : 'transport_error',
          message: parsed.message,
          occurredAt: now(),
        }),
      );
      return {
        processed,
        synced,
        reconciled,
        pausedConflicts,
        stoppedReason: offline ? 'offline' : 'error',
      };
    }
  }

  // Re-read the outbox iteratively so edits coalesced during an in-flight call
  // are picked up cleanly with the latest opRevision and etag.
  const visitedRevisions = new Set<string>();
  while (true) {
    const latestState = input.readState();
    const latestAccount =
      latestState && latestState.workspaceId === workspaceId
        ? latestState.accounts[accountSub]
        : undefined;
    if (
      latestState?.activeAccountSub !== accountSub ||
      !latestAccount ||
      !latestAccount.publishOptIn ||
      latestAccount.connectionStatus !== 'connected' ||
      latestAccount.calendarDeletedPaused ||
      !latestAccount.calendarId
    ) {
      break;
    }
    const activeCalendarId = latestAccount.calendarId;
    const nextOp = listPendingOpsInOrder(latestAccount).find(
      (op) => !visitedRevisions.has(`${op.sourceId}:${op.opRevision}`),
    );
    if (!nextOp) break;
    visitedRevisions.add(`${nextOp.sourceId}:${nextOp.opRevision}`);
    processed += 1;

    try {
      // An older request may have succeeded before its local ACK was saved.
      // Inspect that exact payload before considering the newest local edit.
      const old = latestAccount.preparedOps?.[nextOp.sourceId];
      if (old) {
        const inspected = await input.beforeSend().getEvent({accountSub,calendarId:activeCalendarId,eventId:old.eventId});
        const decision = reconcileRemoteEventForCreate(old.payload, inspected.found ? inspected.event : null);
        if (decision.decision === 'reconcile_synced') {
          await input.commitState(st => applyNativeCalendarOpSynced(st, { ...old,etag:decision.etag,syncedAt:now() }));
          synced++; reconciled++;
          if (old.opRevision !== nextOp.opRevision) visitedRevisions.delete(`${nextOp.sourceId}:${nextOp.opRevision}`);
          continue;
        }
        const untouched = old.kind === 'create' ? !inspected.found : inspected.found && inspected.event.status !== 'cancelled' && inspected.event.etag === old.expectedEtag && inspected.event.extendedProperties?.private?.studyflowSourceId === old.sourceId && inspected.event.extendedProperties?.private?.studyflowManaged === 'true';
        if (!untouched) {
          await input.commitState(st => applyNativeCalendarOpConflict(st,{...old,reason:decision.reason,message:decision.message,remoteEtag:decision.remoteEtag,detectedAt:now()}));
          pausedConflicts++;
          continue;
        }
      }
      await change(activeCalendarId, a => a.pendingOps[nextOp.sourceId]?.opRevision === nextOp.opRevision && !a.pausedConflicts[nextOp.sourceId] ? {...a,preparedOps:{...a.preparedOps,[nextOp.sourceId]:nextOp}} : a);
      if (!await permit(activeCalendarId,nextOp)) continue;
      if (nextOp.kind === 'create') {
        const res = await input.beforeSend().createEvent({
          accountSub,
          calendarId: activeCalendarId,
          event: nextOp.payload,
        });
        if (res.outcome === 'created') {
          await input.commitState((current) =>
            applyNativeCalendarOpSynced(current, {
              workspaceId,
              accountSub,
              sourceId: nextOp.sourceId,
              opRevision: nextOp.opRevision,
              sessionId: nextOp.sessionId,
              eventId: res.eventId,
              etag: res.etag,
              payload: nextOp.payload,
              syncedAt: now(),
            }),
          );
          synced += 1;
          continue;
        }

        // 409 Conflict (lost create acknowledgement): inspect via GET and reconcile
        // without blindly issuing a PUT.
        const inspected = await input.beforeSend().getEvent({
          accountSub,
          calendarId: activeCalendarId,
          eventId: nextOp.eventId,
        });
        const decision = reconcileRemoteEventForCreate(
          nextOp.payload,
          inspected.found ? inspected.event : null,
        );
        if (decision.decision === 'reconcile_synced') {
          await input.commitState((current) =>
            applyNativeCalendarOpSynced(current, {
              workspaceId,
              accountSub,
              sourceId: nextOp.sourceId,
              opRevision: nextOp.opRevision,
              sessionId: nextOp.sessionId,
              eventId: nextOp.eventId,
              etag: decision.etag,
              payload: nextOp.payload,
              syncedAt: now(),
            }),
          );
          synced += 1;
          reconciled += 1;
        } else {
          await input.commitState((current) =>
            applyNativeCalendarOpConflict(current, {
              workspaceId,
              accountSub,
              sourceId: nextOp.sourceId,
              opRevision: nextOp.opRevision,
              sessionId: nextOp.sessionId,
              eventId: nextOp.eventId,
              reason: decision.reason,
              message: decision.message,
              remoteEtag: decision.remoteEtag,
              detectedAt: now(),
            }),
          );
          pausedConflicts += 1;
        }
        continue;
      }

      // Guarded update: requires a remote etag so Google-side edits/deletions
      // pause the event instead of being silently overwritten or recreated.
      if (!nextOp.expectedEtag) {
        await input.commitState((current) =>
          applyNativeCalendarOpConflict(current, {
            workspaceId,
            accountSub,
            sourceId: nextOp.sourceId,
            opRevision: nextOp.opRevision,
            sessionId: nextOp.sessionId,
            eventId: nextOp.eventId,
            reason: 'remote_modified',
            message:
              'Missing remote event version. StudyFlow paused syncing for this block to avoid overwriting Google Calendar.',
            detectedAt: now(),
          }),
        );
        pausedConflicts += 1;
        continue;
      }

      const updateRes = await input.beforeSend().updateEvent({
        accountSub,
        calendarId: activeCalendarId,
        eventId: nextOp.eventId,
        expectedEtag: nextOp.expectedEtag,
        event: nextOp.payload,
      });

      if (updateRes.outcome === 'updated') {
        await input.commitState((current) =>
          applyNativeCalendarOpSynced(current, {
            workspaceId,
            accountSub,
            sourceId: nextOp.sourceId,
            opRevision: nextOp.opRevision,
            sessionId: nextOp.sessionId,
            eventId: updateRes.eventId,
            etag: updateRes.etag,
            payload: nextOp.payload,
            syncedAt: now(),
          }),
        );
        synced += 1;
        continue;
      }

      if (updateRes.outcome === 'remote_deleted') {
        await input.commitState((current) =>
          applyNativeCalendarOpConflict(current, {
            workspaceId,
            accountSub,
            sourceId: nextOp.sourceId,
            opRevision: nextOp.opRevision,
            sessionId: nextOp.sessionId,
            eventId: nextOp.eventId,
            reason: 'remote_deleted',
            message:
              'This event was deleted in Google Calendar. StudyFlow paused syncing for this block and kept your local Planner entry.',
            detectedAt: now(),
          }),
        );
        pausedConflicts += 1;
        continue;
      }

      // 412 Precondition Failed: inspect remote status read-only to report
      // accurately whether Google Calendar edited or deleted the event, then pause.
      let reason: 'remote_modified' | 'remote_deleted' = 'remote_modified';
      let message =
        'This event was edited in Google Calendar. StudyFlow paused syncing for this block without overwriting your Google edit or losing your local Planner change.';
      let remoteEtag: string | undefined;
      try {
        const inspected = await input.beforeSend().getEvent({
          accountSub,
          calendarId: activeCalendarId,
          eventId: nextOp.eventId,
        });
        const decision = reconcileRemoteEventForCreate(nextOp.payload, inspected.found ? inspected.event : null);
        if (decision.decision === 'reconcile_synced') {
          await input.commitState(st => applyNativeCalendarOpSynced(st,{...nextOp,etag:decision.etag,syncedAt:now()}));
          synced++; reconciled++;
          continue;
        }
        if (!inspected.found || inspected.event.status === 'cancelled') {
          reason = 'remote_deleted';
          message =
            'This event was deleted in Google Calendar. StudyFlow paused syncing for this block without recreating it or losing your local Planner entry.';
          remoteEtag = inspected.found ? inspected.event.etag : undefined;
        } else {
          remoteEtag = inspected.event.etag;
        }
      } catch (error) { throw error; }
      await input.commitState((current) =>
        applyNativeCalendarOpConflict(current, {
          workspaceId,
          accountSub,
          sourceId: nextOp.sourceId,
          opRevision: nextOp.opRevision,
          sessionId: nextOp.sessionId,
          eventId: nextOp.eventId,
          reason,
          message,
          remoteEtag,
          detectedAt: now(),
        }),
      );
      pausedConflicts += 1;
    } catch (error) {
      const parsed = parseNativeCalendarError(error);
      if (parsed.code === 'revoked' || parsed.code === 'scope_violation') {
        await input.commitState((current) =>
          applyNativeCalendarRevoked(current, {
            workspaceId,
            accountSub,
            message: parsed.message,
            occurredAt: now(),
          }),
        );
        return { processed, synced, reconciled, pausedConflicts, stoppedReason: 'revoked' };
      }
      if (parsed.code === 'calendar_deleted') {
        await input.commitState((current) =>
          applyNativeCalendarOpConflict(current, {
            workspaceId,
            accountSub,
            sourceId: nextOp.sourceId,
            opRevision: nextOp.opRevision,
            sessionId: nextOp.sessionId,
            eventId: nextOp.eventId,
            reason: 'calendar_deleted',
            message: parsed.message,
            detectedAt: now(),
          }),
        );
        return {
          processed,
          synced,
          reconciled,
          pausedConflicts: pausedConflicts + 1,
          stoppedReason: 'calendar_deleted',
        };
      }
      await input.commitState((current) =>
        applyNativeCalendarRetryableError(current, {
          workspaceId,
          accountSub,
          code:
            parsed.code === 'offline' || parsed.code === 'rate_limited'
              ? parsed.code
              : 'transport_error',
          message: parsed.message,
          occurredAt: now(),
        }),
      );
      return {
        processed,
        synced,
        reconciled,
        pausedConflicts,
        stoppedReason: parsed.code === 'offline' ? 'offline' : 'error',
      };
    }
  }

  return { processed, synced, reconciled, pausedConflicts };
}

let sharedTauriTransport: TauriNativeCalendarTransport | null = null;
export function getTauriNativeCalendarTransport(): TauriNativeCalendarTransport {
  if (!sharedTauriTransport) {
    sharedTauriTransport = new TauriNativeCalendarTransport();
  }
  return sharedTauriTransport;
}
