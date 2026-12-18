import type { WorkspaceSnapshot, FocusTimerState } from '../domain/workspaceTypes';
import { buildFocusInterval } from '../domain/focusLifecycle';
import {
  reconcileFocusTimer,
  stampRunningWallClock,
  takeFocusBreakState,
  endFocusBreakState,
  recordFocusCompletionOnce,
} from '../utils/focusTimerLogic';
import { possibleOverlap } from '../utils/studyRecords';
import { localDay } from '../domain/dateTime';
import type { Request } from './contract';
import { StudyError } from './errors';

type Control = Extract<Request, { name: 'studyflow_timer' }>['args'];
export function control(w: WorkspaceSnapshot, a: Control, now = Date.now()) {
  const initial = w.focusClock?.timer;
  if (!initial || initial.mobileRunId)
    throw new StudyError('Desktop timer unavailable or controlled by a phone.');
  let t = reconcileFocusTimer(initial, now);
  const idle = (timer: FocusTimerState): FocusTimerState => ({
    running: false,
    elapsedSeconds: 0,
    totalSeconds: 1500,
    secondsLeft: 1500,
    phase: 'focus',
    mode: 'Custom',
    completedRunIds: timer.completedRunIds,
    cycleCount: timer.cycleCount,
    subjectId: timer.subjectId,
    taskTitle: '',
    completionModalOpen: false,
    miniVisible: false,
    lastCompletedMinutes: 0,
  });
  if (a.action === 'start') {
    if (t.running || t.runId || t.pausedFocus || t.elapsedSeconds || t.completionModalOpen)
      throw new StudyError('A focus session is already open.');
    const session = w.sessions.find((s) => s.id === a.sessionId);
    if (
      a.sessionId &&
      (!session ||
        session.status !== 'upcoming' ||
        session.countsTowardStudy === false ||
        (session.blockType && session.blockType !== 'study'))
    )
      throw new StudyError('Choose an upcoming study block.');
    const taskId = a.taskId ?? session?.linkedTaskId;
    const task = w.tasks.find((x) => x.id === taskId);
    const subjectId = task?.subjectId ?? session?.subjectId ?? a.subjectId;
    if (
      !subjectId ||
      !w.subjects.some((s) => s.id === subjectId && !s.archived) ||
      (taskId && !task) ||
      (session && session.subjectId !== subjectId) ||
      (session?.linkedTaskId && session.linkedTaskId !== taskId) ||
      (a.subjectId && a.subjectId !== subjectId)
    )
      throw new StudyError('Choose matching task, session and subject IDs.');
    const seconds = a.minutes ? a.minutes * 60 : session ? Math.round(session.durationHours * 3600) : 1500;
    if (seconds < 60 || seconds > 36000) throw new StudyError('Specify 1–600 minutes.');
    t = stampRunningWallClock(
      {
        ...idle(t),
        taskId,
        calendarSessionId: session?.id,
        subjectId,
        taskTitle: task?.title ?? session?.title ?? a.title ?? 'Independent study',
        totalSeconds: seconds,
        secondsLeft: seconds,
        running: true,
      },
      now,
    );
  } else {
    if (!a.runId || t.runId !== a.runId)
      throw new StudyError('Read the current timer runId before controlling it.');
    if (a.action === 'discard') t = idle(t);
    else if (a.action === 'pause' && t.running) t = stampRunningWallClock({ ...t, running: false }, now);
    else if (a.action === 'resume' && !t.running && !t.completionModalOpen)
      t = stampRunningWallClock({ ...t, running: true }, now);
    else if (a.action === 'break' && t.phase === 'focus' && t.running)
      t = takeFocusBreakState(t, a.minutes ?? 5, now);
    else if (a.action === 'endBreak' && t.phase === 'break') t = endFocusBreakState(t, undefined, now);
    else if (a.action === 'finish' && t.phase === 'focus' && t.elapsedSeconds > 0) {
      const log = {
        id: a.runId,
        subjectId: t.subjectId,
        taskId: t.taskId,
        taskTitle: t.taskTitle,
        calendarSessionId: t.calendarSessionId,
        startedAtMs: t.startedAtMs,
        endedAtMs: now,
        mode: t.mode,
        source: 'pc' as const,
        durationMinutes: t.elapsedSeconds / 60,
        completedAt: localDay(new Date(now)),
        qualityRating: a.quality ?? 0,
        interval: buildFocusInterval(t, t.elapsedSeconds, { zone: w.preferences.calendarZone, now }),
      };
      if (possibleOverlap(log, w.focusHistory))
        throw new StudyError('Recorded time overlaps an existing session.');
      const once = recordFocusCompletionOnce(w.focusHistory, t, log);
      if (!once.recorded) throw new StudyError('Already recorded.');
      w.focusHistory = once.history;
      w.xpPoints = (w.xpPoints ?? 0) + 60;
      t = { ...idle(t), cycleCount: t.cycleCount + 1, completedRunIds: once.completedRunIds };
    } else throw new StudyError('That action is unavailable in the current timer phase.');
  }
  w.focusClock = { at: now, timer: t };
  return {
    timerAction: a.action,
    runId: t.runId,
    running: t.running,
    phase: t.phase,
    secondsLeft: t.secondsLeft,
  };
}
