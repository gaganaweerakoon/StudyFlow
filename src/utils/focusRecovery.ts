import type { FocusTimerState } from '../domain/workspaceTypes';
import { reconcileFocusTimer } from './focusTimerLogic';

const hour = 3600;

// Only the desktop has a recovery choice for stopwatch overtime. Retain
// the existing ten-hour completion boundary for other timer consumers.
export function reconcileDesktopFocus(timer: FocusTimerState, now: number, studySeconds?: number) {
  return reconcileFocusTimer(timer, now, studySeconds, true);
}

export function recoveryKey(timer: FocusTimerState) {
  return timer.runId || String(timer.startedAtMs);
}

// Only the local clock can correct its own unbounded run. Pomodoro has an
// authoritative deadline, even when a single tick spans the entire break.
export function prolongedFocus(timer: FocusTimerState, now: number) {
  const start = timer.startedAtMs;
  if (!timer.running || timer.phase !== 'focus' || timer.mode === 'Pomodoro' || timer.mobileRunId ||
      timer.pausedFocus || timer.completionModalOpen || !Number.isFinite(start) || start == null || start >= now) return false;
  const elapsed = timer.elapsedSeconds;
  if (elapsed >= 4 * hour || (timer.mode !== 'Stopwatch' && elapsed >= timer.totalSeconds + hour)) return true;
  const segment = timer.phaseStartedAtMs ?? start;
  return now - segment >= 90 * 60000 && new Date(segment).toDateString() !== new Date(now).toDateString();
}

export function needsFocusReview(timer: FocusTimerState, now: number) {
  return timer.reviewedFocusRun !== recoveryKey(timer) && prolongedFocus(timer, now);
}

// Inspect a running checkpoint before ordinary crash recovery freezes it.
// Preserve the existing freeze policy on short interruptions and pauses.
export function resumeForReview(clock: {at: number; timer: FocusTimerState} | undefined, now: number) {
  const t = clock?.timer;
  if (!clock || !t?.running || t.phase !== 'focus' || t.mobileRunId || t.pausedFocus || t.completionModalOpen ||
      !['Custom','Countdown','Stopwatch'].includes(t.mode) ||
      ![t.elapsedSeconds, t.secondsLeft, t.totalSeconds, clock.at].every(Number.isFinite)) return;
  const measured = reconcileDesktopFocus({
    ...t,
    // Older clocks predate run IDs. Reopening the same checkpoint must not
    // mint another identity or lose the acknowledgement on the next tick.
    runId: t.runId || `legacy-focus-${t.startedAtMs}`,
    phaseStartedAtMs: t.phaseStartedAtMs ?? clock.at,
    phaseBaseElapsedSeconds: t.phaseBaseElapsedSeconds ?? t.elapsedSeconds,
    phaseBaseSecondsLeft: t.phaseBaseSecondsLeft ?? t.secondsLeft,
  }, now);
  if (prolongedFocus(measured, now)) return measured;
}

export function correctFocusEnd(timer: FocusTimerState, end: number, now: number): FocusTimerState | undefined {
  const start = timer.startedAtMs;
  if (start == null || !Number.isFinite(end) || end <= start || end > now || !needsFocusReview(timer, now)) return;
  const spans = timer.activeSpans ?? [];
  // Some older checkpoints only know an elapsed total before their first
  // measured segment. Never move that time across an unknown pause.
  const prior = timer.elapsedSeconds - spans.reduce((n, span) => n + (span.end - span.start), 0) / 1000;
  if (!Number.isSafeInteger(prior) || prior < 0) return;
  const first = spans[0]?.start ?? timer.phaseStartedAtMs ?? start;
  if (prior && end < first && first - start !== prior * 1000) return;
  const measured = prior && first - start === prior * 1000
    ? [{ start, end: first }, ...spans] : spans;
  const activeSpans: NonNullable<FocusTimerState['activeSpans']> = [];
  let elapsedSeconds = measured === spans ? prior : 0;
  for (const span of measured) {
    if (span.start >= end) break;
    const seconds = Math.floor((Math.min(end, span.end) - span.start) / 1000);
    if (seconds <= 0) continue;
    const last = activeSpans.at(-1);
    const until = span.start + seconds * 1000;
    if (last?.end === span.start) last.end = until;
    else activeSpans.push({ start: span.start, end: until });
    elapsedSeconds += seconds;
  }
  if (!Number.isSafeInteger(elapsedSeconds) || elapsedSeconds < 1 || elapsedSeconds > timer.elapsedSeconds) return;
  return { ...timer, elapsedSeconds, activeSpans, running: false };
}

export function localInput(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

export function parseEnd(value: string) {
  const ms = Date.parse(value);
  // Reject incomplete, normalized dates and local times skipped by DST.
  return Number.isFinite(ms) && localInput(ms) === (value.length === 16 ? value + ':00' : value) ? ms : NaN;
}
