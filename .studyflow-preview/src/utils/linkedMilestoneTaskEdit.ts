import type { GoalItem, GoalMilestone, TaskItem } from '../types/studyflow';

export interface LinkedMilestoneTaskAnchor {
  goalId: string;
  milestone: GoalMilestone;
  task: TaskItem;
  workspaceEpoch: number;
}

interface LinkedMilestoneWorkspace {
  goals: readonly GoalItem[];
  tasks: readonly TaskItem[];
}

export const LINKED_MILESTONE_INVALID_DATE = 'Enter a valid date in YYYY-MM-DD format, or leave the original date unchanged.';
export const LINKED_MILESTONE_STALE = 'This linked task or milestone changed while you were editing. Cancel and reopen the edit.';

function isCivilDate(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export function linkedMilestoneDateInput(task: TaskItem): string {
  return isCivilDate(task.dueDate) ? task.dueDate : '';
}

export function hasExactLinkedMilestone(workspace: LinkedMilestoneWorkspace, anchor: LinkedMilestoneTaskAnchor): boolean {
  const goals=workspace.goals.filter(goal=>goal.id===anchor.goalId);
  const milestones=goals.length===1 ? goals[0].milestones.filter(ms=>ms.id===anchor.milestone.id) : [];
  return milestones.length===1 && milestones[0]===anchor.milestone && milestones[0].taskId===anchor.task.id;
}

type LinkedMilestonePatch = Partial<Pick<TaskItem,'title'|'dueDate'|'dueLabel'>>;
export type LinkedMilestoneApply = 'applied' | 'unchanged' | 'invalid-date' | 'stale';
export type PlannedLinkedMilestoneEdit =
  | { kind:'change'; patch:LinkedMilestonePatch }
  | { kind:Exclude<LinkedMilestoneApply,'applied'> };

export function planLinkedMilestoneEdit(
  workspace: LinkedMilestoneWorkspace, anchor:LinkedMilestoneTaskAnchor, workspaceEpoch:number,
  draft:{ title:string; date:string },
): PlannedLinkedMilestoneEdit {
  if (workspaceEpoch!==anchor.workspaceEpoch || !hasExactLinkedMilestone(workspace,anchor)) return {kind:'stale'};
  const matches=workspace.tasks.filter(task=>task.id===anchor.task.id);
  if (matches.length!==1 || matches[0]!==anchor.task) return {kind:'stale'};
  const title=draft.title.trim();
  const date=draft.date.trim();
  const dateChanged=date!==linkedMilestoneDateInput(anchor.task);
  if (dateChanged && !isCivilDate(date)) return {kind:'invalid-date'};
  const patch:LinkedMilestonePatch={};
  if (title && title!==anchor.task.title) patch.title=title;
  if (dateChanged) {
    const absolute = new Date(date+'T12:00:00Z');
    patch.dueDate=date;
    patch.dueLabel=absolute.toLocaleDateString(undefined,{month:'short',day:'numeric', timeZone:'UTC'});
  }
  return Object.keys(patch).length ? {kind:'change',patch} : {kind:'unchanged'};
}

/** Recheck the live functional-updater rows, including older queued task edits. */
export function applyLinkedMilestoneTaskPatch(
  tasks: TaskItem[], anchor:LinkedMilestoneTaskAnchor, next:TaskItem,
): TaskItem[] {
  const matches=tasks.filter(task=>task.id===anchor.task.id);
  if (matches.length!==1 || matches[0]!==anchor.task) return tasks;
  return tasks.map(task=>task===anchor.task ? next : task);
}
