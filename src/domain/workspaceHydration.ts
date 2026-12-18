import type { FocusTimerState, WorkspaceSnapshot } from './workspaceTypes';
import type { Subject } from '../types/studyflow';
import { clampFocusMinutes, reconcileFocusTimer, restoreFocusCompletion } from '../utils/focusTimerLogic';
import { freezeCheckpoint } from '../utils/studyRecords';

export function buildDefaultFocusTimer(options: {
  subjectId: string;
  taskTitle: string;
  desktop: boolean;
  pomodoroFocusMin?: number;
}): FocusTimerState {
  const focusSeconds = clampFocusMinutes(options.pomodoroFocusMin || 25) * 60;
  return {
    mode: 'Pomodoro',
    phase: 'focus',
    secondsLeft: focusSeconds,
    totalSeconds: focusSeconds,
    elapsedSeconds: 0,
    running: false,
    subjectId: options.subjectId,
    taskTitle: options.taskTitle,
    cycleCount: options.desktop ? 0 : 1,
    miniVisible: false,
    completionModalOpen: false,
    lastCompletedMinutes: 0,
  };
}

/**
 * Normalizes subjects loaded from persisted storage so optional chapter/topic
 * arrays are always defined before UI or syllabus utilities traverse them.
 */
export function hydrateWorkspaceSubjects(subjects: Subject[] | undefined): Subject[] {
  if (!Array.isArray(subjects)) return [];
  return subjects.map((subject) => ({
    ...subject,
    chapters: Array.isArray(subject.chapters)
      ? subject.chapters.map((chapter) => ({
          ...chapter,
          topics: Array.isArray(chapter.topics) ? chapter.topics : [],
        }))
      : [],
  }));
}

/**
 * Safely hydrates focusClock on workspace reopen.
 * - Falls back cleanly to a default idle timer if focusClock.timer is missing or malformed.
 * - When `interruptedFocusRecovery` is enabled (independent of offlineAchievements),
 *   freezes an interrupted running/engaged PC focus session to a recoverable paused
 *   checkpoint while allowing standalone breaks to reconcile/expire naturally.
 */
export function hydrateFocusClock(
  focusClock: WorkspaceSnapshot['focusClock'],
  options: {
    subjectId: string;
    taskTitle: string;
    desktop: boolean;
    pomodoroFocusMin?: number;
    interruptedFocusRecovery: boolean;
    now?: number;
  },
): FocusTimerState {
  const fallback = buildDefaultFocusTimer(options);
  if (!focusClock || !focusClock.timer || typeof focusClock.timer !== 'object' || Array.isArray(focusClock.timer)) {
    return fallback;
  }
  const rawTimer = focusClock.timer;
  if (
    typeof rawTimer.mode !== 'string' ||
    typeof rawTimer.phase !== 'string' ||
    !Number.isFinite(rawTimer.secondsLeft) ||
    !Number.isFinite(rawTimer.totalSeconds) ||
    !Number.isFinite(rawTimer.elapsedSeconds) ||
    typeof rawTimer.running !== 'boolean'
  ) {
    return fallback;
  }

  const restored = restoreFocusCompletion(rawTimer);
  const now = options.now ?? Date.now();
  const focusSeconds = clampFocusMinutes(options.pomodoroFocusMin || 25) * 60;

  // Freeze an interrupted PC focus session on reopen (independent of offlineAchievements).
  // Standalone breaks (phase === 'break' with no pausedFocus) fall through to reconcileFocusTimer
  // so expired breaks naturally return to idle focus.
  if (
    options.interruptedFocusRecovery &&
    !restored.mobileRunId &&
    !restored.completionModalOpen &&
    (restored.pausedFocus ||
      (restored.phase === 'focus' && (restored.running || restored.elapsedSeconds > 0 || restored.startedAtMs)))
  ) {
    return freezeCheckpoint(restored);
  }

  const withAnchor: FocusTimerState = restored.running
    ? {
        ...restored,
        phaseStartedAtMs: restored.phaseStartedAtMs ?? (Number.isFinite(focusClock.at) ? focusClock.at : now),
        phaseBaseSecondsLeft: restored.phaseBaseSecondsLeft ?? restored.secondsLeft,
        phaseBaseElapsedSeconds: restored.phaseBaseElapsedSeconds ?? restored.elapsedSeconds,
      }
    : restored;

  return reconcileFocusTimer(withAnchor, now, focusSeconds);
}
