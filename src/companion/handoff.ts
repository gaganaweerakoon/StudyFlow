import type { FocusTimerState } from '../domain/workspaceTypes';
import type { FocusHistoryItem } from '../types/studyflow';

// Consumed IDs are device-local. A restored or replayed handoff is never a
// command to switch an active clock or count the completed segment again.
export function acceptHandoff(
  history: FocusHistoryItem[],
  timer: FocusTimerState,
  preferences: object,
  id: string,
) {
  const row = history.find((r) => r.id === id);
  const claims = (preferences as { lanClaims?: string[] }).lanClaims ?? [];
  const runId = 'handoff:' + id;
  if (
    !row ||
    row.handoff?.to !== 'windows' ||
    claims.includes(id) ||
    history.some((r) => r.id === runId) ||
    timer.running ||
    timer.elapsedSeconds ||
    timer.pausedFocus ||
    timer.phase === 'break' ||
    timer.completionModalOpen ||
    timer.runId?.startsWith('handoff:') ||
    timer.mobileRunId
  )
    return;
  const seconds = Math.ceil(row.handoff.remainingMs / 1000);
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 36000) return;
  const next: FocusTimerState = {
    ...timer,
    runId,
    mobileRunId: undefined,
    startedAtMs: undefined,
    phaseStartedAtMs: undefined,
    phaseBaseElapsedSeconds: undefined,
    phaseBaseSecondsLeft: undefined,
    activeSpans: undefined,
    mode: 'Custom',
    phase: 'focus',
    running: false,
    taskId: row.taskId,
    taskTitle: row.taskTitle,
    subjectId: row.subjectId,
    calendarSessionId: null,
    totalSeconds: seconds,
    secondsLeft: seconds,
    elapsedSeconds: 0,
    manualDurationOverride: true,
  };
  return { timer: next, lanClaims: [...claims, id] };
}
