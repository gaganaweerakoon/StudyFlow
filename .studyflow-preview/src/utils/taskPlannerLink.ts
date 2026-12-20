import type { StudySession, TaskItem } from '../types/studyflow';

export type TaskPlacement = Readonly<{
  taskId: string;
  workspaceEpoch: number;
  source: string;
}>;

const placementSource = (task: TaskItem) => JSON.stringify([
  task.title, task.subjectId, task.estimatedMinutes, task.description, task.status,
]);

export function captureTaskPlacement(task: TaskItem, workspaceEpoch: number): TaskPlacement {
  return { taskId: task.id, workspaceEpoch, source: placementSource(task) };
}

export function resolveTaskPlacement(
  tasks: TaskItem[], placement: TaskPlacement, workspaceEpoch: number,
): TaskItem | undefined {
  if (placement.workspaceEpoch !== workspaceEpoch) return;
  const matches = tasks.filter(task => task.id === placement.taskId);
  const task = matches.length === 1 ? matches[0] : undefined;
  return task && task.status !== 'done' && placementSource(task) === placement.source ? task : undefined;
}

export function plannerBlockStart(date: string, startHour: number): number {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || !Number.isFinite(startHour) || startHour < 0 || startHour >= 24) return NaN;
  const start = new Date(date + 'T00:00:00');
  if (!Number.isFinite(start.getTime()) ||
      [start.getFullYear(), start.getMonth() + 1, start.getDate()].map((n, i) => String(n).padStart(i === 0 ? 4 : 2, '0')).join('-') !== date) return NaN;
  start.setMinutes(Math.round(startHour * 60));
  return start.getTime();
}

export function scheduledPlannerTaskIds(sessions: StudySession[], now: Date): Set<string> {
  return new Set(sessions.flatMap(session => {
    if (!session.linkedTaskId || session.recurring || session.status !== 'upcoming' ||
        (session.blockType && session.blockType !== 'study') || session.countsTowardStudy === false ||
        !Number.isFinite(session.durationHours) || session.durationHours <= 0) return [];
    const ends = plannerBlockStart(session.date, session.startHour) + session.durationHours * 3_600_000;
    return ends > now.getTime() ? [session.linkedTaskId] : [];
  }));
}

export function detachPlannerTasks(sessions: StudySession[], ids?: ReadonlySet<string>): StudySession[] {
  if (!sessions.some(s => s.linkedTaskId && (!ids || ids.has(s.linkedTaskId)))) return sessions;
  return sessions.map(session => {
    if (!session.linkedTaskId || (ids && !ids.has(session.linkedTaskId))) return session;
    const { linkedTaskId: _removed, ...retained } = session;
    return retained;
  });
}
