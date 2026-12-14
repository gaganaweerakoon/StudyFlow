import { ownerKey, type Session, type Sessions, type Grant } from '../../account/session';
import type { NativeCalendarWorkspaceState, NativePendingCalendarOp } from './nativeOutbox';
import { assertSafeSecondaryCalendarId } from './syncEngine';
import { computeCalendarPayloadHash, computeStableCalendarEventId } from './eventId';

export type Publisher = Readonly<{
  platform: 'windows';
  sessions: Sessions;
  session: Session;
  grant: Grant;
}>;

// A grant can expire while offline. Check its binding for local work and require
// a fresh authorization for every network operation and response.
export function permitted(
  p: Publisher | undefined,
  state: NativeCalendarWorkspaceState | undefined,
  network = true,
): p is Publisher {
  if (!p || p.platform !== 'windows' || !state) return false;
  try {
    const { session, sessions, grant } = p;
    sessions.check(session);
    if (network) sessions.authorize(session, grant, 'calendar');
    const account = state.accounts[session.googleSub];
    if (account?.calendarId != null) assertSafeSecondaryCalendarId(account.calendarId);
    return (
      grant.service === 'calendar' &&
      grant.subject === session.googleSub &&
      ownerKey(grant) === ownerKey(session) &&
      state.ownerKey === ownerKey(session) &&
      state.workspaceId === session.workspace &&
      state.activeAccountSub === session.googleSub &&
      account?.accountSub === session.googleSub &&
      account.connectionStatus === 'connected'
    );
  } catch {
    return false;
  }
}

export function scopedOperation(op: NativePendingCalendarOp, p: Publisher) {
  return (
    !!op?.payload &&
    op.payload.summary === 'Study session' &&
    !op.payload.location &&
    op.payload.description === 'Managed one-way by StudyFlow.' &&
    computeCalendarPayloadHash(op.payload) === op.payload.payloadHash &&
    op.ownerKey === ownerKey(p.session) &&
    op.workspaceId === p.session.workspace &&
    op.accountSub === p.session.googleSub &&
    op.sourceId === 'session:' + op.sessionId &&
    op.payload.sourceId === op.sourceId &&
    op.payload.kind === 'study_session' &&
    op.eventId === op.payload.eventId &&
    op.eventId === computeStableCalendarEventId(op.accountSub, 'study_session', op.sourceId)
  );
}

// Never infer withdrawal from absence. The native side must GET and recheck
// private ownership markers and If-Match before a reviewed removal.
export function previewWithdrawal(p: Publisher, state: NativeCalendarWorkspaceState, sourceId: string) {
  if (!permitted(p, state)) return;
  const a = state.accounts[p.session.googleSub];
  const record = a.syncedBlocks[sourceId];
  if (
    !record?.etag ||
    !a.calendarId ||
    a.calendarDeletedPaused ||
    a.pendingOps[sourceId] ||
    a.preparedOps?.[sourceId] ||
    a.pausedConflicts[sourceId] ||
    record.sourceId !== sourceId ||
    record.eventId !== computeStableCalendarEventId(a.accountSub, 'study_session', sourceId)
  )
    return;
  return {
    owner: state.ownerKey,
    generation: p.session.generation,
    sourceId,
    eventId: record.eventId,
    calendarId: a.calendarId,
    etag: record.etag,
    start: record.lastSyncedPayload.startDateTime,
  };
}
