import type { Subject, TaskItem } from '../types/studyflow';
import type { Workspace, WorkspaceEdit } from './workspaceEdit';
import { resolveSubjectReference } from './subjectAliases';

export const TASK_DATE_GUIDANCE = 'Name one existing task and its subject, and use a real date. For example: Move the @Subject task "Task title" to YYYY-MM-DD.';
export const TASK_DATE_SCOPE_NOTICE = 'Choose a single subject, not a unit or chapter, to move a task’s due date.';
export const TASK_DATE_REJECTED = 'No change was saved. Pip could not verify the task or due date. Send a new request with the exact task and date.';
export const TASK_DATE_REPLACEMENT_NOTICE = 'The workspace is being restored or replaced. Wait for it to finish, then send the task date request again.';
export const TASK_DATE_SAVE_UNVERIFIED = 'Pip could not confirm the task due date was saved. Retry saving when the workspace is available.';
export const TASK_DATE_UNAVAILABLE = 'This task or its due date has changed since the request. Nothing was saved. Send a new request for the current task.';

export interface TaskDateBinding {
  taskId: string;
  subjectId: string;
  subjectName: string;
  title: string;
  previousDate: string;
  requestedDate: string;
  requiresReview: boolean;
}

type CandidateWorkspace = Pick<Workspace, 'tasks' | 'subjects'>;
type Resolution = { kind: 'bound'; binding: TaskDateBinding } | { kind: 'refused'; notice: string };

const comparableTitle = (title: string) => title.normalize('NFC').trim().toLowerCase();

function validDate(value: string): boolean {
  const date = new Date(value + 'T00:00:00Z');
  return /^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value) &&
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function resolveTaskSubject(ref: string, subjects: Subject[]) {
  return resolveSubjectReference(ref.trim().replace(/^@/u, '').replace(/^"([^"]+)"$/u, '$1'), subjects);
}

function oneActiveSubject(subjects: readonly Subject[], id: string | undefined): Subject | undefined {
  const matching = subjects.filter(subject => subject.id === id);
  return matching.length === 1 && !matching[0].archived ? matching[0] : undefined;
}

function oneTask(tasks: readonly TaskItem[], id: string): TaskItem | undefined {
  const matched = tasks.filter(task => task.id === id);
  return matched.length === 1 ? matched[0] : undefined;
}

export function couldBeTaskDateRequest(input: string): boolean {
  return /^(?:please\s+)?(?:move|reschedule|change|set)\b[^\r\n]*\btask\b/iu.test(input.trim()) &&
    /\b(?:reschedule|deadline|due date)\b|\b[0-9]{4}[-/]|\b(?:today|tomorrow)\b/iu.test(input);
}

/** A deliberately narrow date-only grammar. Other provider task-date edits are not authorized. */
export function resolveTaskDateRequest(
  input: string,
  workspace: CandidateWorkspace,
  scope: {
    rememberedSubjectId?: string;
    explicitMention?: { token: string; subjectId: string };
    hasRememberedChildScope?: boolean;
    hasExplicitChildScope?: boolean;
  } = {},
): Resolution | undefined {
  const request = input.trim();
  if (!couldBeTaskDateRequest(request)) return;
  const parts = request.match(/^(?:please\s+)?(?:move|reschedule|change|set)\s+(?:the\s+)?(?:(.+?)\s+)?task\s+(.+?)(?:\s+due(?: date)?)?\s+(?:to|for)\s+([0-9]{4}-[0-9]{2}-[0-9]{2})[.!]?$/iu);
  if (!parts) return {kind:'refused',notice:TASK_DATE_GUIDANCE};
  const [, explicitSubject, rawTitle, requestedDate] = parts;
  if (scope.hasExplicitChildScope || (!explicitSubject && scope.hasRememberedChildScope))
    return {kind:'refused',notice:TASK_DATE_SCOPE_NOTICE};
  if (!validDate(requestedDate)) return {kind:'refused',notice:TASK_DATE_GUIDANCE};
  const literalMatch = explicitSubject ? resolveTaskSubject(explicitSubject, workspace.subjects) : undefined;
  const literalId = literalMatch?.kind === 'matched' ? literalMatch.subject.id : undefined;
  const explicitMatchId = explicitSubject && explicitSubject === scope.explicitMention?.token
    ? scope.explicitMention.subjectId
    : literalId;
  const subject = oneActiveSubject(workspace.subjects, explicitSubject ? explicitMatchId : scope.rememberedSubjectId);
  if (!subject) return {kind:'refused',notice:'Choose exactly one active subject for the task. ' + TASK_DATE_GUIDANCE};
  const title = (rawTitle.match(/^"([^"]+)"$|^“([^”]+)”$/u)?.slice(1).find(Boolean) ?? rawTitle).trim();
  if (!title || title.length > 300 || /["“”]/u.test(title)) return {kind:'refused',notice:TASK_DATE_GUIDANCE};
  const sameTitle = workspace.tasks.filter(row => comparableTitle(row.title) === comparableTitle(title));
  const matches = sameTitle.filter(row => row.subjectId === subject.id);
  if (matches.length !== 1 || !oneTask(workspace.tasks, matches[0].id))
    return {kind:'refused',notice:matches.length ? 'More than one task matches in this subject. Give the task a unique title first.' : 'No task with that exact title was found in the chosen subject.'};
  const task = matches[0];
  const previousDate = task.dueDate ?? '';
  if (!task.id || task.id.length > 250 || task.title.length > 300 || subject.name.length > 300 ||
      (previousDate !== '' && !validDate(previousDate))) return {kind:'refused',notice:TASK_DATE_GUIDANCE};
  if (previousDate === requestedDate)
    return {kind:'refused',notice:'Nothing changed. This task already shows that due date in StudyFlow.'};
  return {kind:'bound',binding:{
    taskId:task.id,subjectId:subject.id,subjectName:subject.name,title:task.title,previousDate,requestedDate,
    requiresReview:!explicitSubject || literalId !== subject.id || sameTitle.some(row => row.subjectId !== subject.id),
  }};
}

export function matchesTaskDateAction(binding: TaskDateBinding, action: string, args: unknown): boolean {
  if (action !== 'update_task' || !args || typeof args !== 'object' || Array.isArray(args)) return false;
  const record = args as Record<string, unknown>;
  return Object.keys(record).length === 2 && Object.hasOwn(record, 'id') && Object.hasOwn(record, 'date') &&
    record.id === binding.taskId && record.date === binding.requestedDate;
}

export function hintsTaskDateChange(input: string): boolean {
  return /\b(?:reschedule|due date|task deadline)\b/iu.test(input);
}

export function hasTaskDateCollision(workspace: CandidateWorkspace, binding: TaskDateBinding): boolean {
  return workspace.tasks.some(row => row.subjectId !== binding.subjectId &&
    comparableTitle(row.title) === comparableTitle(binding.title));
}

export function hasTaskDateField(action: string, args: unknown): boolean {
  return action === 'update_task' && !!args && typeof args === 'object' && Object.hasOwn(args, 'date');
}

export function taskDateMatches(workspace: CandidateWorkspace, binding: TaskDateBinding, date: string): boolean {
  const subject = oneActiveSubject(workspace.subjects, binding.subjectId);
  const task = oneTask(workspace.tasks, binding.taskId);
  return !!subject && !subject.archived && subject.name === binding.subjectName &&
    !!task && task.subjectId === binding.subjectId && task.title === binding.title && (task.dueDate ?? '') === date &&
    workspace.tasks.filter(row => row.subjectId === binding.subjectId &&
      comparableTitle(row.title) === comparableTitle(binding.title)).length === 1;
}

export function makeTaskDateEdit(
  binding: TaskDateBinding, active: () => boolean, hasNewCollision = false,
  workspaceEpoch = 0,
): WorkspaceEdit {
  let consumed = false;
  const target = `“${binding.title}” in ${binding.subjectName}`;
  const old = binding.previousDate || 'No due date';
  return {
    action:'update_task',
    title:`${target} · ${old} → ${binding.requestedDate}`,
    success:`Moved ${target} from ${old} to ${binding.requestedDate}.`,
    confirmation:binding.requiresReview || hasNewCollision,
    route:'tasks',
    routeLabel:'Open task',
    itemId:()=>binding.taskId,
    linkSubjectId:binding.subjectId,
    apply(current) {
      if (consumed || !active() || !taskDateMatches(current, binding, binding.previousDate)) return false;
      consumed = true;
      current.updateTask(binding.taskId, {dueDate:binding.requestedDate,dueLabel:binding.requestedDate});
      return true;
    },
    verifyApplied(current) {
      return active() && taskDateMatches(current, binding, binding.requestedDate) &&
        oneTask(current.tasks,binding.taskId)?.dueLabel === binding.requestedDate;
    },
    async verifyPersisted(current) {
      return current.verifySavedTaskDate({
        epoch:workspaceEpoch,taskId:binding.taskId,subjectId:binding.subjectId,
        title:binding.title,dueDate:binding.requestedDate,
      });
    },
    failureMessage:TASK_DATE_UNAVAILABLE,
  };
}
