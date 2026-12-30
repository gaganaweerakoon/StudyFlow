import type { FocusTimerState } from '../domain/workspaceTypes';
import { MAX_FOCUS_SECONDS } from './focusTimerLogic';
import { formatTimerSeconds } from './studyLogic';

export type OverlayClock = Pick<FocusTimerState,
  'phase' | 'running' | 'mode' | 'secondsLeft' | 'elapsedSeconds' | 'totalSeconds' |
  'phaseStartedAtMs' | 'phaseBaseElapsedSeconds' | 'phaseBaseSecondsLeft' | 'completionModalOpen'>;

export function hasOverlaySession(timer: FocusTimerState) {
  // pausedFocus is the saved study segment inside a break, not the pause flag.
  return timer.running || timer.completionModalOpen || !!timer.pausedFocus ||
    timer.startedAtMs != null || timer.elapsedSeconds > 0 ||
    (timer.phase === 'break' && timer.secondsLeft < timer.totalSeconds);
}

// Read-only projection. Only AppContext can change phase, log time or notify.
export function overlayDisplay(clock: OverlayClock, now: number) {
  const anchored = clock.running && clock.phaseStartedAtMs != null;
  const delta = anchored ? Math.max(0, Math.floor((now - clock.phaseStartedAtMs!) / 1000)) : 0;
  const rest = clock.phase === 'break';
  const stopwatch = !rest && clock.mode === 'Stopwatch';
  const base = anchored ? clock.phaseBaseElapsedSeconds ?? clock.elapsedSeconds : clock.elapsedSeconds;
  const pomodoro = !rest && clock.mode === 'Pomodoro';
  const remaining = anchored ? clock.phaseBaseSecondsLeft ?? clock.secondsLeft : clock.secondsLeft;
  const spent = pomodoro ? Math.min(delta, remaining) : delta;
  const elapsed = Math.min(stopwatch ? MAX_FOCUS_SECONDS : Infinity, base + (rest ? 0 : spent));
  const left = Math.max(0, remaining - delta);
  const overtime = !rest && !stopwatch && !pomodoro && left === 0 && elapsed >= clock.totalSeconds;
  const value = overtime ? '+' + formatTimerSeconds(elapsed - clock.totalSeconds)
    : formatTimerSeconds(stopwatch ? elapsed : left);
  const label = clock.completionModalOpen || (pomodoro && anchored && left === 0) ? 'Completed'
    : !clock.running ? (rest ? 'Break paused' : 'Paused')
    : rest ? 'Break' : overtime ? 'Overtime' : 'Focusing';
  const progress = stopwatch ? null : Math.min(100, Math.max(0, 100 * (1 - left / Math.max(1, clock.totalSeconds))));
  return { label, value, elapsed, left, rest, stopwatch, progress };
}
