import type { FocusTimerState } from '../context/AppContext';
import type { FocusHistoryItem, StudySession } from '../types/studyflow';
import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import { clampFocusSeconds } from '../utils/focusTimerLogic';

export interface CompanionSwitchRequest {
  id: string;
  authority: string;
  outgoing: { startedAtMs: number; calendarSessionId: string | null; phase: 'focus' | 'break'; running: boolean };
  target: { id: string; startAtMs: number; durationMinutes: number; fingerprint: string };
}

export interface CompanionSwitchPlan {
  timer: FocusTimerState;
  history?: FocusHistoryItem;
  xpDelta: number;
}

function safeMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000_000;
}

function safeId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128 &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function dataObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readCompanionSwitchRequest(value: unknown): CompanionSwitchRequest | undefined {
  if (!dataObject(value) || !dataObject(value.outgoing) || !dataObject(value.target) ||
      typeof value.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value.id) ||
      typeof value.authority !== 'string' || !/^[a-f0-9-]{36}:\d{1,12}$/u.test(value.authority)) return;
  const { outgoing, target } = value;
  if (!safeMs(outgoing.startedAtMs) || (outgoing.calendarSessionId !== null && !safeId(outgoing.calendarSessionId)) ||
      (outgoing.phase !== 'focus' && outgoing.phase !== 'break') || typeof outgoing.running !== 'boolean' ||
      !safeId(target.id) || !safeMs(target.startAtMs) || typeof target.durationMinutes !== 'number' ||
       !Number.isInteger(target.durationMinutes) || target.durationMinutes < 1 || target.durationMinutes > 1440 ||
      typeof target.fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(target.fingerprint)) return;
  return {
    id: value.id, authority:value.authority,
    outgoing: { startedAtMs: outgoing.startedAtMs, calendarSessionId: outgoing.calendarSessionId,
      phase: outgoing.phase, running: outgoing.running },
    target: { id: target.id, startAtMs: target.startAtMs, durationMinutes: target.durationMinutes, fingerprint:target.fingerprint },
  };
}

/** Use exactly the timestamp and duration sent to the phone by DesktopPairing. */
export function companionSwitchCalendarTime(session: StudySession) {
  const start = new Date(session.date + 'T00:00:00');
  if (!Number.isFinite(+start) || !Number.isFinite(session.startHour) || session.startHour < 0 ||
      session.startHour >= 24 || !Number.isFinite(session.durationHours)) return;
  const durationMinutes = Math.round(session.durationHours * 60);
  if (durationMinutes < 1 || durationMinutes > 1440) return;
  start.setMinutes(Math.round(session.startHour * 60));
  return { startAtMs: +start, durationMinutes };
}

export function companionSwitchCalendarFingerprint(session: StudySession) {
  const time = companionSwitchCalendarTime(session);
  if (!time) return;
  return canonicalJsonSha256([session.id, time.startAtMs, time.durationMinutes, session.title, session.subjectId,
    session.status, session.countsTowardStudy ?? null, session.blockType ?? (session.countsTowardStudy === false ? 'free' : 'study')]);
}

export function planCompanionFocusSwitch(input: {
  request: CompanionSwitchRequest;
  current: FocusTimerState;
  candidates: readonly StudySession[];
  activeSubjectIds: ReadonlySet<string>;
  now: number;
  localCompletedDay: string;
}): CompanionSwitchPlan | undefined {
  const { request, current, candidates, activeSubjectIds, now, localCompletedDay } = input;
  if (!safeMs(now) || !safeMs(current.startedAtMs) || now <= current.startedAtMs ||
      current.startedAtMs !== request.outgoing.startedAtMs || current.mobileRunId ||
      (current.calendarSessionId ?? null) !== request.outgoing.calendarSessionId ||
      current.phase !== request.outgoing.phase || current.running !== request.outgoing.running ||
      current.completionModalOpen || (current.phase === 'break' && !current.pausedFocus) || current.calendarSessionId === request.target.id ||
      (!current.running && !current.pausedFocus && current.elapsedSeconds <= 0)) return;
  const exact = candidates.filter(session => session.id === request.target.id);
  if (exact.length !== 1) return;
  const target = exact[0];
  if ((target.blockType ?? (target.countsTowardStudy === false ? 'free' : 'study')) !== 'study' ||
      target.countsTowardStudy === false || target.status !== 'upcoming' || !activeSubjectIds.has(target.subjectId)) return;
  const time = companionSwitchCalendarTime(target);
  if (!time || time.startAtMs !== request.target.startAtMs || time.durationMinutes !== request.target.durationMinutes ||
      companionSwitchCalendarFingerprint(target) !== request.target.fingerprint ||
      now < time.startAtMs || now >= time.startAtMs + time.durationMinutes * 60_000) return;
  const elapsed = current.pausedFocus?.elapsedSeconds ?? current.elapsedSeconds;
  if (!Number.isFinite(elapsed) || elapsed < 0) return;
  const remaining = clampFocusSeconds(Math.ceil((time.startAtMs + time.durationMinutes * 60_000 - now) / 1000));
  const history = elapsed > 0 ? {
    id: 'pc-switch-' + request.id,
    startedAtMs: current.startedAtMs,
    endedAtMs: now,
    source: 'pc' as const,
    calendarSessionId: current.calendarSessionId ?? null,
    subjectId: current.subjectId,
    taskTitle: current.taskTitle,
    mode: current.pausedFocus?.mode ?? current.mode,
    durationMinutes: elapsed / 60,
    completedAt: localCompletedDay,
    qualityRating: 0,
  } : undefined;
  return {
    timer: {
      ...current, mode: 'Custom', phase: 'focus', running: true, pausedFocus: undefined,
      manualDurationOverride: false, completionModalOpen: false, startedAtMs: now, mobileRunId: undefined,
      calendarSessionId: target.id, subjectId: target.subjectId, taskTitle: target.title,
      totalSeconds: remaining, secondsLeft: remaining, elapsedSeconds: 0,
    },
    history,
    xpDelta: elapsed >= 60 ? 60 : 0,
  };
}
