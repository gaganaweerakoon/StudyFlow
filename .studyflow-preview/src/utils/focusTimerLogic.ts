import { measuredSpans } from './studyRecords';
import type { FocusTimerState, PausedFocusSnapshot } from '../domain/workspaceTypes';
import type { ScheduleBlock } from '../mobile/types';
import type { StudySession } from '../types/studyflow';
import { currentStudySession } from './calendarLayout';

export type { PausedFocusSnapshot };

export const MAX_FOCUS_HOURS = 10;
export const MAX_FOCUS_MINUTES = MAX_FOCUS_HOURS * 60; // 600 minutes
export const MAX_FOCUS_SECONDS = MAX_FOCUS_MINUTES * 60; // 36,000 seconds
export const MIN_FOCUS_MINUTES = 1;
export const MIN_FOCUS_SECONDS = 60;

export const DEFAULT_BREAK_MINUTES = 5;
export const MIN_BREAK_MINUTES = 1;
export const MAX_BREAK_MINUTES = 60;

export function finishedPomodoro(timer: FocusTimerState): boolean {
  return timer.mode === 'Pomodoro' && timer.phase === 'focus' && !timer.mobileRunId &&
    timer.secondsLeft === 0 && timer.totalSeconds > 0 && timer.elapsedSeconds === timer.totalSeconds;
}

export function pomodoroBreakMinutes(short: number, round: number): number {
  return clampBreakMinutes(round % 4 === 0 ? short * 3 : short);
}

export function autoLogPomodoro(timer: FocusTimerState, prefs: { breaksEnabled?: boolean; autoStartBreaks: boolean }) {
  return finishedPomodoro(timer) && timer.completionModalOpen && prefs.breaksEnabled !== false && prefs.autoStartBreaks === true;
}

export interface ClampedDuration {
  hours: number;
  minutes: number;
  totalMinutes: number;
  totalSeconds: number;
}

export function clampFocusMinutes(totalMinutes: number): number {
  const safe = Number.isFinite(totalMinutes) ? Math.round(totalMinutes) : 25;
  return Math.max(MIN_FOCUS_MINUTES, Math.min(MAX_FOCUS_MINUTES, safe));
}

export function clampFocusSeconds(totalSeconds: number): number {
  const safe = Number.isFinite(totalSeconds) ? Math.round(totalSeconds) : 25 * 60;
  return Math.max(MIN_FOCUS_SECONDS, Math.min(MAX_FOCUS_SECONDS, safe));
}

export function clampBreakMinutes(minutes: number): number {
  const safe = Number.isFinite(minutes) ? Math.round(minutes) : DEFAULT_BREAK_MINUTES;
  return Math.max(MIN_BREAK_MINUTES, Math.min(MAX_BREAK_MINUTES, safe));
}

export function splitMinutesToHoursMinutes(totalMinutes: number): { hours: number; minutes: number } {
  const clamped = clampFocusMinutes(totalMinutes);
  return {
    hours: Math.floor(clamped / 60),
    minutes: clamped % 60,
  };
}

export function clampFocusHoursMinutes(hours: number, minutes: number): ClampedDuration {
  const safeHours = Number.isFinite(hours) ? Math.max(0, Math.floor(hours)) : 0;
  const safeMinutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  const totalMinutes = clampFocusMinutes(safeHours * 60 + safeMinutes);
  return {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
    totalMinutes,
    totalSeconds: totalMinutes * 60,
  };
}

export function formatHoursMinutesCompact(totalSeconds: number): string {
  const totalMin = Math.max(1, Math.ceil(Math.max(0, totalSeconds) / 60));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatFocusElapsedSeconds(totalSeconds: number): string {
  const seconds = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.round(totalSeconds) : 0;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = seconds % 60;
  const pieces = [
    hours ? `${hours}h` : '',
    minutes ? `${minutes}m` : '',
    remainder || seconds === 0 ? `${remainder}s` : '',
  ];
  return pieces.filter(Boolean).join(' ');
}

/** React can apply newer urgent timer actions ahead of an older transition.
 * A maximum applied sequence is not proof that every earlier action settled.
 */
export type FocusTimerDispatchOrder = Readonly<{ through: number; ahead: readonly number[] }>;

export function settleFocusTimerDispatch(order: FocusTimerDispatchOrder, sequence: number): FocusTimerDispatchOrder {
  if (sequence <= order.through || order.ahead.includes(sequence)) return order;
  if (sequence !== order.through + 1) return { through: order.through, ahead: [...order.ahead, sequence] };
  let through = sequence;
  while (order.ahead.includes(through + 1)) through++;
  return { through, ahead: order.ahead.filter(value => value > through) };
}

function hasMeasuredSeconds(seconds: number): boolean {
  return Number.isSafeInteger(seconds) && seconds > 0;
}

/** Stop and prepare one measured Focus run for rating, never a planned duration
 * or a standalone break. The retained Focus seconds are also the review evidence.
 */
export function prepareFocusCompletion(timer: FocusTimerState): FocusTimerState {
  if (timer.completionModalOpen) return timer;
  const source = timer.phase === 'break' ? timer.pausedFocus : timer.phase === 'focus' && !timer.pausedFocus ? timer : undefined;
  if (!source || !hasMeasuredSeconds(source.elapsedSeconds)) return timer;
  return {
    ...timer,
    phase: 'focus',
    mode: source.mode,
    secondsLeft: source.secondsLeft,
    totalSeconds: source.totalSeconds,
    elapsedSeconds: source.elapsedSeconds,
    pausedFocus: undefined,
    running: false,
    completionModalOpen: true,
    lastCompletedMinutes: source.elapsedSeconds / 60,
  };
}

export function pendingFocusElapsedSeconds(timer: FocusTimerState): number | undefined {
  if (timer.completionModalOpen && timer.phase === 'focus' && !timer.running &&
      !timer.pausedFocus && hasMeasuredSeconds(timer.elapsedSeconds)) return timer.elapsedSeconds;
}

/** Legacy snapshots can contain a fabricated pending duration. Never convert it
 * into elapsed seconds, but a genuine retained Focus clock can still be rated.
 */
export function restoreFocusCompletion(timer: FocusTimerState): FocusTimerState {
  if (!timer.completionModalOpen) return timer;
  const seconds = pendingFocusElapsedSeconds(timer);
  const minutes = seconds === undefined ? 0 : seconds / 60;
  return seconds === undefined || minutes !== timer.lastCompletedMinutes
    ? { ...timer, completionModalOpen: seconds !== undefined, lastCompletedMinutes: minutes }
    : timer;
}

/**
 * Computes exact remaining seconds from `now` until `session` ends.
 * Handles cross-midnight sessions accurately and clamps active remainders to [60s, 10h].
 * Returns `null` if `now` is outside the session window.
 */
export function studySessionRemainingSeconds(session: StudySession, now = new Date()): number | null {
  const match = session.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dayStartMs = new Date(year, month, day, 0, 0, 0, 0).getTime();
  const sessionStartMs = dayStartMs + session.startHour * 3_600_000;
  const sessionEndMs = sessionStartMs + session.durationHours * 3_600_000;
  const nowMs = now.getTime();
  if (nowMs < sessionStartMs || nowMs >= sessionEndMs) return null;
  const rawRemainingSec = Math.ceil((sessionEndMs - nowMs) / 1000);
  return clampFocusSeconds(rawRemainingSec);
}

/** A paused local calendar run can have zero elapsed seconds. It still owns its
 * event and original start time, and must not take the idle auto-current branch.
 */
export function hasStartedLocalScheduledFocus(timer: FocusTimerState): boolean {
  return Boolean(timer.calendarSessionId && timer.startedAtMs !== undefined && !timer.mobileRunId);
}

export type PlannerFocusStartResult =
  | { ok: true; timer: FocusTimerState }
  | { ok: false; reason: 'busy' | 'unavailable' | 'not_in_progress' };

export function resolvePlannerFocusStart(
  timer: FocusTimerState,
  sessions: readonly StudySession[],
  eventId: string,
  now = new Date(),
): PlannerFocusStartResult {
  if (timer.running || timer.pausedFocus || timer.elapsedSeconds > 0 || timer.startedAtMs !== undefined ||
      timer.mobileRunId || timer.phase !== 'focus' || timer.completionModalOpen ||
      (timer.mode !== 'Stopwatch' && timer.secondsLeft !== timer.totalSeconds)) {
    return { ok: false, reason: 'busy' };
  }
  // Resolve only the current row with the selected stable ID. Do not use titles,
  // the auto-current calendar priority, or a previously rendered event object.
  const matches = sessions.filter(session => session.id === eventId);
  const session = matches[0];
  if (!eventId || matches.length !== 1 || session.status !== 'upcoming' ||
      session.countsTowardStudy === false || session.blockType === 'sleep' || session.blockType === 'free') {
    return { ok: false, reason: 'unavailable' };
  }
  const day = new Date(session.date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session.date) || !Number.isFinite(day.getTime()) ||
      day.toISOString().slice(0, 10) !== session.date ||
      !Number.isFinite(session.startHour) || session.startHour < 0 || session.startHour >= 24 ||
      !Number.isFinite(session.durationHours) || session.durationHours <= 0 || session.durationHours > 24 ||
      !Number.isFinite(now.getTime())) {
    return { ok: false, reason: 'unavailable' };
  }
  const remaining = studySessionRemainingSeconds(session, now);
  if (remaining === null) return { ok: false, reason: 'not_in_progress' };
  return {
    ok: true,
    timer: {
      ...timer,
      mode: 'Custom',
      phase: 'focus',
      running: true,
      pausedFocus: undefined,
      manualDurationOverride: false,
      completionModalOpen: false,
      startedAtMs: now.getTime(),
      mobileRunId: undefined,
      calendarSessionId: session.id,
      subjectId: session.subjectId,
      taskTitle: session.title,
      totalSeconds: remaining,
      secondsLeft: remaining,
      elapsedSeconds: 0,
      lastCompletedMinutes: 0,
    },
  };
}

export interface CurrentSessionRemaining {
  session: StudySession;
  remainingSeconds: number;
  remainingMinutes: number;
}

export function currentStudySessionRemaining(
  sessions: StudySession[],
  now = new Date()
): CurrentSessionRemaining | null {
  const session = currentStudySession(sessions, now);
  if (!session) return null;
  const remainingSeconds = studySessionRemainingSeconds(session, now);
  if (remainingSeconds === null) return null;
  return {
    session,
    remainingSeconds,
    remainingMinutes: Math.max(1, Math.ceil(remainingSeconds / 60)),
  };
}

/**
 * Computes default focus duration in seconds for a mobile ScheduleBlock:
 * - If the block is currently in progress at `nowAbsMin`, returns its remaining time (clamped 1m..10h).
 * - Otherwise returns the block's full scheduled duration (clamped 1m..10h).
 */
export function getMobileBlockFocusSeconds(
  block: Pick<ScheduleBlock, 'dayIndex' | 'startMin' | 'durationMin'>,
  nowAbsMin: number,
  nowSecondOffset = 0
): { seconds: number; minutes: number; isInProgress: boolean } {
  const startAbs = block.dayIndex * 1440 + block.startMin;
  const endAbs = startAbs + block.durationMin;
  const isInProgress = nowAbsMin >= startAbs && nowAbsMin < endAbs;
  if (isInProgress) {
    const remainingSec = Math.max(0, (endAbs - nowAbsMin) * 60 - Math.max(0, Math.min(59, Math.floor(nowSecondOffset))));
    const clampedSec = clampFocusSeconds(remainingSec);
    return {
      seconds: clampedSec,
      minutes: Math.max(1, Math.ceil(clampedSec / 60)),
      isInProgress: true,
    };
  }
  const clampedMin = clampFocusMinutes(block.durationMin);
  return {
    seconds: clampedMin * 60,
    minutes: clampedMin,
    isInProgress: false,
  };
}

/**
 * Advances the Web/Desktop focus timer by `seconds`.
 * - During a break: decrements break countdown without touching focus `elapsedSeconds`.
 *   When a mid-session break ends (`00:00`), restores `pausedFocus` in PAUSED (`running: false`)
 *   state so focus NEVER auto-starts without explicit user action.
 * - Pomodoros stop at the work boundary. Other countdowns allow overtime.
 *   Stopwatch keeps its existing 10-hour limit unless the desktop can review overtime.
 */
export function advanceFocusTimerState(
  timer: FocusTimerState, seconds: number, configuredPomodoroFocusSeconds?: number, reviewOvertime = false,
): FocusTimerState {
  if (!timer.running || seconds <= 0) return timer;

  if (timer.phase === 'break') {
    if (seconds >= timer.secondsLeft) {
      if (timer.pausedFocus) return endFocusBreakState(timer, configuredPomodoroFocusSeconds);
      // A rated Pomodoro stores the break duration in totalSeconds. Restore
      // idle Focus exactly as Skip does, without beginning a new cycle.
      if (timer.mode === 'Pomodoro') return endFocusBreakState(timer, configuredPomodoroFocusSeconds);
      const { runId: _breakId, ...idle } = timer;
      return {
        ...idle,
        phase: 'focus',
        startedAtMs: undefined,
        secondsLeft: timer.mode === 'Stopwatch' ? 0 : timer.totalSeconds,
        running: false,
        completionModalOpen: false,
      };
    }
    return {
      ...timer,
      secondsLeft: timer.secondsLeft - seconds,
    };
  }

  if (timer.mode === 'Stopwatch') {
    if (reviewOvertime && !timer.mobileRunId) return { ...timer, elapsedSeconds: timer.elapsedSeconds + seconds };
    const nextElapsed = Math.min(MAX_FOCUS_SECONDS, timer.elapsedSeconds + seconds);
    if (nextElapsed >= MAX_FOCUS_SECONDS) {
      return prepareFocusCompletion({ ...timer, elapsedSeconds: MAX_FOCUS_SECONDS });
    }
    return { ...timer, elapsedSeconds: nextElapsed };
  }

  if (timer.mode === 'Pomodoro' && !timer.mobileRunId && seconds >= timer.secondsLeft) {
    // A late tick may span the entire break. Never credit this delay as study.
    return prepareFocusCompletion({
      ...timer, secondsLeft: 0, elapsedSeconds: timer.elapsedSeconds + timer.secondsLeft,
    });
  }
  return {
    ...timer,
    secondsLeft: Math.max(0, timer.secondsLeft - seconds),
    elapsedSeconds: timer.elapsedSeconds + seconds,
  };
}

export function createFocusRunId(nowMs = Date.now()): string {
  return `run-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stamps or clears authoritative wall-clock anchor fields when a timer starts,
 * resumes, pauses, or changes phase. Never relies on JS interval tick counts.
 */
export function stampRunningWallClock(timer: FocusTimerState, nowMs = Date.now()): FocusTimerState {
  if (!timer.running) {
    return {
      ...timer,
      phaseStartedAtMs: undefined,
      phaseBaseSecondsLeft: undefined,
      phaseBaseElapsedSeconds: undefined,
      lastReconciledAtMs: nowMs,
    };
  }
  return {
    ...timer,
    runId: timer.runId || timer.mobileRunId || createFocusRunId(nowMs),
    startedAtMs: timer.startedAtMs ?? nowMs,
    phaseStartedAtMs: nowMs,
    phaseBaseSecondsLeft: timer.secondsLeft,
    phaseBaseElapsedSeconds: timer.elapsedSeconds,
    lastReconciledAtMs: nowMs,
  };
}

/**
 * Reconciles a running focus/break timer strictly from wall-clock timestamps
 * (`nowMs - phaseStartedAtMs`) against the segment baseline (`phaseBaseSecondsLeft`,
 * `phaseBaseElapsedSeconds`). Safe across sleep/resume, minimize, reload, and restart.
 */
export function reconcileFocusTimer(
  timer: FocusTimerState,
  nowMs = Date.now(),
  configuredPomodoroFocusSeconds?: number,
  reviewOvertime = false,
): FocusTimerState {
  if (!timer.running) return timer;
  const anchorMs = timer.phaseStartedAtMs ?? timer.lastReconciledAtMs ?? timer.startedAtMs ?? nowMs;
  const baseSecondsLeft = timer.phaseBaseSecondsLeft ?? timer.secondsLeft;
  const baseElapsedSeconds = timer.phaseBaseElapsedSeconds ?? timer.elapsedSeconds;
  const deltaSec = Math.max(0, Math.floor((nowMs - anchorMs) / 1000));

  const advanced = advanceFocusTimerState(
    {
      ...timer,
      secondsLeft: baseSecondsLeft,
      elapsedSeconds: baseElapsedSeconds,
    },
    deltaSec,
    configuredPomodoroFocusSeconds,
    reviewOvertime,
  );

  if (advanced !== timer && advanced.elapsedSeconds > timer.elapsedSeconds && timer.phase === 'focus' && !timer.mobileRunId) {
    advanced.activeSpans = measuredSpans(timer, advanced.elapsedSeconds, anchorMs, baseElapsedSeconds);
  }

  // Phase completed or stopwatch hit cap and stopped running
  if (!advanced.running || advanced.phase !== timer.phase) {
    return {
      ...advanced,
      phaseStartedAtMs: undefined,
      phaseBaseSecondsLeft: undefined,
      phaseBaseElapsedSeconds: undefined,
      lastReconciledAtMs: nowMs,
    };
  }

  const unchanged =
    advanced.secondsLeft === timer.secondsLeft &&
    advanced.elapsedSeconds === timer.elapsedSeconds &&
    timer.phaseStartedAtMs === anchorMs &&
    timer.phaseBaseSecondsLeft === baseSecondsLeft &&
    timer.phaseBaseElapsedSeconds === baseElapsedSeconds;

  if (unchanged) return timer;

  return {
    ...advanced,
    runId: timer.runId || timer.mobileRunId || createFocusRunId(anchorMs),
    phaseStartedAtMs: anchorMs,
    phaseBaseSecondsLeft: baseSecondsLeft,
    phaseBaseElapsedSeconds: baseElapsedSeconds,
    lastReconciledAtMs: nowMs,
  };
}

/**
 * Records a completed focus session strictly once per authoritative run ID,
 * preventing duplicate history entries across restarts, sleep recovery, or double clicks.
 */
export function recordFocusCompletionOnce<T extends { id: string }>(
  history: T[],
  timer: Pick<FocusTimerState, 'runId' | 'mobileRunId' | 'completedRunIds' | 'creditedFocusRuns'>,
  item: T,
): { recorded: boolean; history: T[]; completedRunIds: string[] } {
  const existingIds = timer.completedRunIds ?? [];
  const runKey = timer.mobileRunId || timer.runId || item.id;
  if (
    existingIds.includes(runKey) || timer.creditedFocusRuns?.includes(runKey) ||
    history.some((entry) => entry.id === item.id || entry.id === runKey)
  ) {
    return { recorded: false, history, completedRunIds: existingIds };
  }
  const normalizedItem = { ...item, id: timer.mobileRunId || runKey };
  return {
    recorded: true,
    history: [normalizedItem, ...history],
    completedRunIds: [...existingIds, runKey].slice(-64),
  };
}

/**
 * Takes a break from an active (running or paused) focus session WITHOUT ending it.
 * Pauses and snapshots the current focus state into `pausedFocus` and enters `phase: 'break'`.
 */
export function takeFocusBreakState(
  timer: FocusTimerState,
  breakMinutes = DEFAULT_BREAK_MINUTES,
  nowMs = Date.now(),
): FocusTimerState {
  if (timer.phase !== 'focus') return timer;
  // Legacy snapshots contain a run start, but no baseline for the current active segment.
  const reconciled = timer.running && timer.phaseStartedAtMs != null ? reconcileFocusTimer(timer, nowMs, undefined, !!timer.reviewedFocusRun) : timer;
  if (reconciled.completionModalOpen) return reconciled;
  const hasActiveSession = reconciled.running || reconciled.elapsedSeconds > 0;
  if (!hasActiveSession) return timer;
  const clampedBreakMin = clampBreakMinutes(breakMinutes);
  const breakSec = clampedBreakMin * 60;
  return {
    ...reconciled,
    phase: 'break',
    running: true,
    pausedFocus: {
      mode: reconciled.mode,
      secondsLeft: reconciled.secondsLeft,
      totalSeconds: reconciled.totalSeconds,
      elapsedSeconds: reconciled.elapsedSeconds,
    },
    breakDurationMin: clampedBreakMin,
    totalSeconds: breakSec,
    secondsLeft: breakSec,
    phaseStartedAtMs: nowMs,
    phaseBaseSecondsLeft: breakSec,
    phaseBaseElapsedSeconds: reconciled.elapsedSeconds,
    lastReconciledAtMs: nowMs,
    completionModalOpen: false,
  };
}

/**
 * Ends an active or paused break and returns to the focus session in PAUSED (`running: false`) state.
 * Never auto-starts focus unless the user explicitly clicks Resume / Start.
 */
export function endFocusBreakState(
  timer: FocusTimerState,
  fallbackFocusSeconds?: number,
  nowMs = timer.lastReconciledAtMs,
): FocusTimerState {
  if (timer.phase !== 'break') return timer;
  if (timer.pausedFocus) {
    return {
      ...timer,
      phase: 'focus',
      mode: timer.pausedFocus.mode,
      secondsLeft: timer.pausedFocus.secondsLeft,
      totalSeconds: timer.pausedFocus.totalSeconds,
      elapsedSeconds: timer.pausedFocus.elapsedSeconds,
      pausedFocus: undefined,
      running: false,
      phaseStartedAtMs: undefined,
      phaseBaseSecondsLeft: undefined,
      phaseBaseElapsedSeconds: undefined,
      lastReconciledAtMs: nowMs,
      completionModalOpen: false,
    };
  }
  const nextTotal = clampFocusSeconds(fallbackFocusSeconds ?? 25 * 60);
  return {
    ...timer,
    phase: 'focus',
    running: false,
    // A standalone break has its own run, which must not carry into idle Focus.
    startedAtMs: undefined,
    runId: undefined,
    totalSeconds: nextTotal,
    secondsLeft: timer.mode === 'Stopwatch' ? 0 : nextTotal,
    elapsedSeconds: 0,
    phaseStartedAtMs: undefined,
    phaseBaseSecondsLeft: undefined,
    phaseBaseElapsedSeconds: undefined,
    lastReconciledAtMs: nowMs,
    completionModalOpen: false,
  };
}

export interface PendingSessionPrompt {
  occurrenceKey: string;
  session: StudySession;
  remainingSeconds: number;
}

/**
 * Detects when a scheduled study session is currently active while the user is running
 * (or paused mid-way through) a different timer (Pomodoro, Custom, or another session).
 * Deduplicates alerts per occurrenceKey (`sessionId@date`).
 */
export function detectPlannedSessionInterruption(params: {
  sessions: StudySession[];
  timer: Pick<FocusTimerState, 'running' | 'elapsedSeconds' | 'pausedFocus' | 'calendarSessionId' | 'phase'>;
  now?: Date;
  alertedKeys: ReadonlySet<string>;
}): PendingSessionPrompt | null {
  const { sessions, timer, now = new Date(), alertedKeys } = params;
  const isEngaged = timer.running || timer.elapsedSeconds > 0 || Boolean(timer.pausedFocus);
  if (!isEngaged) return null;

  const active = currentStudySessionRemaining(sessions, now);
  if (!active) return null;
  if (timer.calendarSessionId === active.session.id) return null;

  const occurrenceKey = `${active.session.id}@${active.session.date}`;
  if (alertedKeys.has(occurrenceKey)) return null;

  return {
    occurrenceKey,
    session: active.session,
    remainingSeconds: active.remainingSeconds,
  };
}

/**
 * Returns whole elapsed minutes on the outgoing timer to log when switching to a newly started session.
 * Returns 0 if less than 1 full minute has elapsed.
 */
export function computeSwitchElapsedMinutes(
  timer: Pick<FocusTimerState, 'elapsedSeconds' | 'pausedFocus'>
): number {
  const effectiveSec = timer.pausedFocus ? timer.pausedFocus.elapsedSeconds : timer.elapsedSeconds;
  return Math.floor(Math.max(0, effectiveSec) / 60);
}

export interface MobilePendingSessionPrompt {
  occurrenceKey: string;
  block: ScheduleBlock;
  remainingSeconds: number;
}

/**
 * Detects when a scheduled mobile study block becomes active while a different focus timer
 * is running or paused on the mobile companion.
 */
export function detectMobilePlannedSessionInterruption(params: {
  blocks: ScheduleBlock[];
  focus: { phase: string; sessionId: string };
  nowAbsMin: number;
  nowSecondOffset?: number;
  alertedKeys: ReadonlySet<string>;
}): MobilePendingSessionPrompt | null {
  const { blocks, focus, nowAbsMin, nowSecondOffset = 0, alertedKeys } = params;
  const isEngaged =
    focus.phase === 'focus' ||
    focus.phase === 'paused' ||
    focus.phase === 'break' ||
    focus.phase === 'break_paused';
  if (!isEngaged) return null;

  const activeBlock = blocks.find((b) => {
    if (b.type !== 'study') return false;
    const startAbs = b.dayIndex * 1440 + b.startMin;
    return nowAbsMin >= startAbs && nowAbsMin < startAbs + b.durationMin;
  });
  if (!activeBlock) return null;
  if (focus.sessionId === activeBlock.id) return null;

  const occurrenceKey = `${activeBlock.id}@${activeBlock.dayIndex}:${activeBlock.startMin}`;
  if (alertedKeys.has(occurrenceKey)) return null;

  const remaining = getMobileBlockFocusSeconds(activeBlock, nowAbsMin, nowSecondOffset);
  return {
    occurrenceKey,
    block: activeBlock,
    remainingSeconds: remaining.seconds,
  };
}

