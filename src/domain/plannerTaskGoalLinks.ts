/**
 * Pure domain logic for links between Planner sessions, Tasks, and Goals/Milestones.
 * Keeps referential integrity, completion sync, and study-credit eligibility independent
 * of React state and persistence layers.
 */
import type { GoalItem, StudySession, TaskItem } from './workspaceTypes';

/** Returns the exact linked task for a planner session by stable ID (never by fuzzy title). */
export function findLinkedTaskForSession(
  session: Pick<StudySession, 'linkedTaskId' | 'subjectId'>,
  tasks: readonly TaskItem[],
): TaskItem | undefined {
  if (!session.linkedTaskId) return undefined;
  const matches = tasks.filter(
    (task) => task.id === session.linkedTaskId && (!session.subjectId || task.subjectId === session.subjectId),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/** Returns all planner sessions explicitly linked to a given task ID. */
export function findSessionsForTask(
  taskId: string,
  sessions: readonly StudySession[],
): StudySession[] {
  if (!taskId) return [];
  return sessions.filter((session) => session.linkedTaskId === taskId);
}

/** Returns all goals that have at least one milestone linked to the given task ID. */
export function findGoalsLinkedToTask(
  taskId: string,
  goals: readonly GoalItem[],
): GoalItem[] {
  if (!taskId) return [];
  return goals.filter((goal) => goal.milestones.some((m) => m.taskId === taskId));
}

/** True when any goal milestone references one of the given task IDs. */
export function hasGoalMilestoneForAnyTask(
  taskIds: ReadonlySet<string>,
  goals: readonly GoalItem[],
): boolean {
  return goals.some((goal) => goal.milestones.some((step) => Boolean(step.taskId && taskIds.has(step.taskId))));
}

/**
 * Pure helper: when a task transitions to/from 'done', updates all linked goal milestones
 * to reflect its completion status and recomputes each affected goal's progress count.
 */
export function syncTaskCompletionToGoalMilestones(
  goals: readonly GoalItem[],
  taskId: string,
  done: boolean,
): GoalItem[] {
  let changed = false;
  const next = goals.map((goal) => {
    const hasLink = goal.milestones.some((m) => m.taskId === taskId);
    if (!hasLink) return goal;
    let goalChanged = false;
    const milestones = goal.milestones.map((m) => {
      if (m.taskId !== taskId || m.done === done) return m;
      goalChanged = true;
      return { ...m, done };
    });
    if (!goalChanged) return goal;
    changed = true;
    const completedCount = milestones.filter((m) => m.done).length;
    return {
      ...goal,
      milestones,
      current: milestones.length > 0 ? completedCount : goal.current,
    };
  });
  return changed ? next : (goals as GoalItem[]);
}

/**
 * Pure helper: clears broken `linkedTaskId` references on planner sessions after tasks are deleted.
 */
export function unlinkDeletedTasksFromSessions(
  sessions: readonly StudySession[],
  deletedTaskIds: ReadonlySet<string>,
): StudySession[] {
  let changed = false;
  const next = sessions.map((session) => {
    if (!session.linkedTaskId || !deletedTaskIds.has(session.linkedTaskId)) return session;
    changed = true;
    const { linkedTaskId: _removed, ...rest } = session;
    return rest;
  });
  return changed ? next : (sessions as StudySession[]);
}

/**
 * Pure helper: removes `taskId` links from goal milestones when tasks are deleted
 * (preserving milestone text and completion state).
 */
export function unlinkDeletedTasksFromGoals(
  goals: readonly GoalItem[],
  deletedTaskIds: ReadonlySet<string>,
): GoalItem[] {
  let changed = false;
  const next = goals.map((goal) => {
    if (!goal.milestones.some((m) => m.taskId && deletedTaskIds.has(m.taskId))) return goal;
    changed = true;
    return {
      ...goal,
      milestones: goal.milestones.map((m) => {
        if (!m.taskId || !deletedTaskIds.has(m.taskId)) return m;
        const { taskId: _removed, ...rest } = m;
        return rest;
      }),
    };
  });
  return changed ? next : (goals as GoalItem[]);
}

/**
 * Determines whether a planner block counts toward planned study hours
 * (excludes sleep, free time, and blocks explicitly marked countsTowardStudy: false).
 */
export function isPlannedStudyBlock(session: Pick<StudySession, 'blockType' | 'countsTowardStudy'>): boolean {
  return session.countsTowardStudy !== false && session.blockType !== 'sleep' && session.blockType !== 'free';
}
