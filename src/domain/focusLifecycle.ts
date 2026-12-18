import type { FocusTimerState } from './workspaceTypes';
import type { FocusHistoryItem } from '../types/studyflow';
import { activeIntervals, localClock, type Past } from '../study/intervals';
import { recordedInterval } from '../utils/studyRecords';

function defaultZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Builds a validated Past interval for a focus timer segment of exact `elapsedSeconds`.
 * Prefers `timer.activeSpans` (preserving any recorded pauses) and falls back to a
 * contiguous `[startedAtMs, startedAtMs + elapsedSeconds * 1000]` interval when
 * `startedAtMs` is present and valid, preserving exact overnight splits across timezones.
 */
export function buildFocusInterval(
  timer: Pick<FocusTimerState, 'activeSpans' | 'startedAtMs' | 'subjectId' | 'mobileRunId'>,
  elapsedSeconds: number,
  options: { zone?: string; now?: number } = {},
): Past | undefined {
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return undefined;
  const tz = options.zone || defaultZone();
  const fromSpans = recordedInterval(timer as FocusTimerState, elapsedSeconds, tz);
  if (fromSpans) return fromSpans;

  if (typeof timer.startedAtMs === 'number' && Number.isFinite(timer.startedAtMs)) {
    const startMs = timer.startedAtMs;
    const endMs = startMs + Math.round(elapsedSeconds * 1000);
    const past: Past = {
      subjectId: timer.subjectId,
      source: timer.mobileRunId ? 'phone' : 'pc',
      zone: tz,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      breaks: [],
    };
    // Verify with activeIntervals (using endMs as upper bound so live timers validate cleanly).
    if (activeIntervals(past, Math.max(options.now ?? endMs, endMs))) {
      return past;
    }
  }
  return undefined;
}

/**
 * Builds a FocusHistoryItem for an outgoing focus timer during a desktop or
 * companion session switch, preserving exact seconds (never floored to minutes)
 * and exact timezone-aware interval splits across midnight.
 */
export function buildSwitchHistoryEntry(params: {
  id: string;
  timer: FocusTimerState;
  elapsedSeconds: number;
  endedAtMs: number;
  zone?: string;
  localCompletedDay?: string;
}): FocusHistoryItem | undefined {
  const { id, timer, elapsedSeconds, endedAtMs, zone, localCompletedDay } = params;
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return undefined;
  const tz = zone || defaultZone();
  const startedAtMs = timer.startedAtMs ?? endedAtMs - Math.round(elapsedSeconds * 1000);
  const interval = buildFocusInterval(
    { ...timer, startedAtMs },
    elapsedSeconds,
    { zone: tz, now: endedAtMs },
  );
  const completedDay = localCompletedDay ?? localClock(tz)(endedAtMs).slice(0, 10);
  return {
    id,
    startedAtMs,
    endedAtMs,
    source: timer.mobileRunId ? 'phone' : 'pc',
    calendarSessionId: timer.calendarSessionId ?? null,
    subjectId: timer.subjectId,
    taskTitle: timer.taskTitle,
    taskId: timer.taskId,
    mode: timer.pausedFocus?.mode ?? timer.mode,
    interval,
    durationMinutes: elapsedSeconds / 60,
    completedAt: completedDay,
    qualityRating: 0,
  };
}

/**
 * Builds the synthetic FocusHistoryItem representing an in-progress live timer
 * for Dashboard/Analytics/Pip metrics so live overnight timers split across
 * calendar days identically before and after saving.
 */
export function buildLiveFocusMetricEntry(
  timer: Pick<
    FocusTimerState,
    | 'phase'
    | 'elapsedSeconds'
    | 'pausedFocus'
    | 'mobileRunId'
    | 'runId'
    | 'calendarSessionId'
    | 'subjectId'
    | 'taskTitle'
    | 'mode'
    | 'startedAtMs'
    | 'activeSpans'
  >,
  elapsedSeconds: number,
  todayDay: string,
  zone?: string,
): FocusHistoryItem {
  const tz = zone || defaultZone();
  const interval = buildFocusInterval(timer, elapsedSeconds, { zone: tz });
  const startedAtMs =
    interval ? Date.parse(interval.start) : timer.startedAtMs;
  const endedAtMs =
    interval
      ? Date.parse(interval.end)
      : startedAtMs !== undefined
        ? startedAtMs + Math.round(elapsedSeconds * 1000)
        : undefined;

  return {
    id: timer.mobileRunId ?? timer.runId ?? 'live-focus',
    calendarSessionId: timer.calendarSessionId ?? null,
    subjectId: timer.subjectId,
    taskTitle: timer.taskTitle,
    completedAt: endedAtMs !== undefined ? localClock(tz)(endedAtMs).slice(0, 10) : todayDay,
    startedAtMs,
    endedAtMs,
    interval,
    durationMinutes: elapsedSeconds / 60,
    mode: timer.pausedFocus?.mode ?? timer.mode,
    qualityRating: 0,
  };
}
