export const defaultDurations = { pomodoroFocusMin: 50, pomodoroBreakMin: 10 };

export function savedDurations(saved: Partial<typeof defaultDurations>) {
  function valid(value: number | undefined, min: number, max: number, fallback: number) {
    return value !== undefined && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  }
  return {
    pomodoroFocusMin: valid(saved.pomodoroFocusMin, 5, 180, defaultDurations.pomodoroFocusMin),
    pomodoroBreakMin: valid(saved.pomodoroBreakMin, 1, 60, defaultDurations.pomodoroBreakMin),
  };
}

// Preference changes never resize active, paused or review-pending rounds.
export function syncIdlePomodoro<T extends {
  mode: string; phase: string; running: boolean; startedAtMs?: number; mobileRunId?: string;
  pausedFocus?: unknown; completionModalOpen: boolean; elapsedSeconds: number;
  secondsLeft: number; totalSeconds: number;
}>(timer: T, minutes: number): T {
  const seconds = minutes * 60;
  if (timer.mode !== 'Pomodoro' || timer.phase !== 'focus' || timer.running || timer.startedAtMs != null ||
      timer.mobileRunId || timer.pausedFocus || timer.completionModalOpen || timer.elapsedSeconds ||
      timer.secondsLeft !== timer.totalSeconds || timer.totalSeconds === seconds) return timer;
  return { ...timer, totalSeconds: seconds, secondsLeft: seconds };
}
