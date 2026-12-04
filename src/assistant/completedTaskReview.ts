import type { Subject, TaskItem } from '../types/studyflow';
import type { WorkspaceEdit } from './workspaceEdit';

const MAX_REVIEW_TASKS = 100;
const instruction = String.raw`(?:please\s+)?(?:clear|delete|remove)\s+(?:all\s+)?(?:(?:the|my)\s+)?(?:completed|finished|done)\s+tasks`;
const directRequest = new RegExp(`^(?:${instruction}(?:\\s+(?:in|for|from))?\\s+@|@\\s+${instruction})[.!]?$`, 'iu');

export const COMPLETED_TASK_SCOPE =
  'Nothing deleted. To review completed tasks, ask “Clear completed tasks in @Physics” with one active subject from the @ picker.';
export const COMPLETED_TASK_UNAVAILABLE =
  'Nothing deleted. The reviewed tasks, subject, or workspace changed. Ask again to review the current list.';
export const COMPLETED_TASK_UNVERIFIED =
  'Pip couldn’t verify the deletion in saved Tasks. Check Tasks before trying again.';

export type CompletedTaskResult = 'saved' | 'stale' | 'unverified';

type TaskWorkspace = { tasks: TaskItem[]; subjects: Subject[] };

export interface CompletedTaskReview {
  subjectId: string;
  subjectName: string;
  // The exact live Task references detect even a reopen/move followed by a return
  // to the old fields while the review was open. Never serialize this authority.
  rows: readonly TaskItem[];
}

export interface ApprovedCompletedTaskReview extends CompletedTaskReview {
  workspaceEpoch: number;
  stillAuthorized: () => boolean;
}

export function looksLikeCompletedTaskClear(text: string, token?: string): boolean {
  const head = token && text.startsWith(token) ? text.slice(token.length).trimStart() : text;
  // Anchor the candidate to an imperative. A title containing "completed
  // tasks" or a question about how to delete them is not this operation.
  return /^(?:please\s+)?(?:clear|delete|remove)\s+(?:(?:all|of|the|my)\s+)*(?:(?:completed|finished|done)\s+tasks\b|tasks\s+(?:that\s+are\s+)?(?:completed|finished|done)\b)/iu.test(head);
}

export function isExactCompletedTaskClear(text: string, token: string | undefined): boolean {
  if (!token?.startsWith('@') || text.length > 480 || /[\r\n]/.test(text) ||
      text.split('@').length !== 2 || !text.includes(token)) return false;
  return directRequest.test(text.replace(token, '@'));
}

export function captureCompletedTaskReview(workspace: TaskWorkspace, subjectId: string):
  { kind:'review'; review:CompletedTaskReview } | { kind:'empty'|'unsafe' } {
  const hit = workspace.subjects.filter(subject => subject.id === subjectId);
  if (hit.length !== 1 || hit[0].archived || !hit[0].name.trim()) return { kind:'unsafe' };
  const rows = workspace.tasks.filter(task => task.subjectId === subjectId && task.status === 'done');
  if (!rows.length) return { kind:'empty' };
  const review = { subjectId, subjectName:hit[0].name, rows };
  return completedTaskReviewMatches(workspace,review) ? { kind:'review',review } : { kind:'unsafe' };
}

export function completedTaskReviewMatches(workspace: TaskWorkspace, review: CompletedTaskReview): boolean {
  if (!review.rows.length || review.rows.length > MAX_REVIEW_TASKS) return false;
  const matches = workspace.subjects.filter(subject => subject.id === review.subjectId);
  if (matches.length !== 1 || matches[0].archived || matches[0].name !== review.subjectName) return false;
  const expected = new Set(review.rows.map(row => row.id));
  if (expected.size !== review.rows.length ||
      !review.rows.every(row => row.id && row.title.trim() && row.subjectId === review.subjectId && row.status === 'done')) return false;
  const actual = workspace.tasks.filter(row => expected.has(row.id));
  return actual.length === expected.size && review.rows.every(row => actual.includes(row));
}

export function makeCompletedTaskReview(binding: ApprovedCompletedTaskReview): WorkspaceEdit {
  const format = (row:TaskItem) => row.title + (row.dueDate ? ` (due ${row.dueDate})` : '');
  const labels = binding.rows.map(format);
  // Same-title tasks stay individually reviewable, including same-date duplicates.
  const details = labels.map((label,i) => labels.indexOf(label) === labels.lastIndexOf(label)
    ? label : `${label} · ID ${binding.rows[i].id}`);
  const count = binding.rows.length;
  const noun = count === 1 ? 'task' : 'tasks';
  let tried = false;
  let cancelled = false;
  return {
    action:'delete_tasks', destructive:true, confirmation:true,
    title:`Clear ${count} completed ${noun} in ${binding.subjectName}`,
    success:`Deleted ${count} completed ${noun} in ${binding.subjectName}.`,
    route:'tasks', routeLabel:'Open Tasks', details, apply:()=>false,
    cancelCompletedTaskReview:()=>{cancelled=true;},
    async commitCompletedTaskReview(current) {
      if (tried || cancelled || !binding.stillAuthorized() || !completedTaskReviewMatches(current,binding)) return 'stale';
      tried = true;
      return current.commitCompletedTaskReview({ ...binding, stillAuthorized:()=>!cancelled && binding.stillAuthorized() });
    },
  };
}
