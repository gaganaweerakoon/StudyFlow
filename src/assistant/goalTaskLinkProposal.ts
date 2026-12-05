import type { GoalItem, GoalMilestone, Subject, TaskItem } from '../types/studyflow';
import { applyMilestoneAdd } from '../utils/goalProgress';
import { canonicalJsonSha256 } from './pdfNoteContinuation';
import type { Workspace, WorkspaceEdit } from './workspaceEdit';

export const GOAL_LINK_GUIDANCE =
  'Name one subject, one existing task, and one existing goal. Example: @Physics Link task "Read Motion" to goal "Mechanics review".';
export const GOAL_LINK_STALE = 'The task or goal changed after review. No link was added. Check Goals and try again.';
export const GOAL_LINK_UNVERIFIED = 'Pip could not verify the link was saved. Check Goals before trying again.';

type GoalLinkRows = { subjects: readonly Subject[]; tasks: readonly TaskItem[]; goals: readonly GoalItem[] };
type GoalLinkBinding = { task: TaskItem; before: GoalItem; after: GoalItem; subjectName: string; milestone: GoalMilestone };
export type GoalTaskLinkPlan = GoalLinkBinding & { epoch: number; stillAuthorized: () => boolean };

const titleKey = (title: string) => title.normalize('NFC').trim().toLowerCase();

function withoutSubject(input: string, token?: string) {
  const text = input.trim();
  return token && text.startsWith(token) && /^\s/u.test(text.slice(token.length))
    ? text.slice(token.length).trimStart() : text;
}

export function looksLikeGoalTaskLink(input: string, mention?: string) {
  return /^(?:@[^\r\n]+?\s+)?(?:please\s+)?link\b[^\r\n]*\btask\b[^\r\n]*\bgoal\b/iu.test(withoutSubject(input, mention));
}

export function resolveGoalTaskLink(input:string, mention:string, subjectId:string, ws:GoalLinkRows, nowIso:string,
  milestoneId=(): string=>'ms-'+crypto.randomUUID()): { kind:'ready'; binding:GoalLinkBinding } | {kind:'duplicate'|'invalid'} {
  const text = withoutSubject(input, mention);
  if (text === input.trim() || text.length > 700) return {kind:'invalid'};
  const match = /^(?:please\s+)?link\s+(?:(?:my|the)\s+)?(?:existing\s+)?task\s+(?:"([^"\r\n]+)"|“([^“”\r\n]+)”)\s+to\s+(?:(?:my|the)\s+)?(?:existing\s+)?goal\s+(?:"([^"\r\n]+)"|“([^“”\r\n]+)”)[.!]?$/iu.exec(text);
  if (!match) return {kind:'invalid'};
  const taskName=titleKey(match[1]??match[2]), goalName=titleKey(match[3]??match[4]);
  if (!taskName || !goalName) return {kind:'invalid'};
  const subject=ws.subjects.filter(row=>row.id===subjectId);
  const tasks=ws.tasks.filter(row=>row.subjectId===subjectId&&titleKey(row.title)===taskName);
  const goals=ws.goals.filter(row=>row.subjectId===subjectId&&titleKey(row.title)===goalName);
  if (subject.length!==1 || subject[0].archived || tasks.length!==1 || goals.length!==1) return {kind:'invalid'};
  const [task]=tasks, [before]=goals;
  if (!task.id || !before.id || ws.tasks.filter(row=>row.id===task.id).length!==1 ||
      ws.goals.filter(row=>row.id===before.id).length!==1) return {kind:'invalid'};
  if (before.milestones.some(row=>row.taskId===task.id)) return {kind:'duplicate'};
  const id=milestoneId();
  if (!id || before.milestones.some(row=>row.id===id)) return {kind:'invalid'};
  const milestone={id,taskId:task.id,label:task.title,date:task.dueDate,done:task.status==='done'};
  return {kind:'ready',binding:{task,before,milestone,subjectName:subject[0].name,after:applyMilestoneAdd(before,milestone,nowIso)}};
}

export function goalTaskLinkMatches(ws:GoalLinkRows, plan:GoalLinkBinding, applied:boolean): boolean {
  const goal=applied?plan.after:plan.before;
  const subject=ws.subjects.filter(row=>row.id===plan.task.subjectId);
  const tasks=ws.tasks.filter(row=>row.id===plan.task.id);
  const goals=ws.goals.filter(row=>row.id===goal.id);
  return subject.length===1 && !subject[0].archived && subject[0].name===plan.subjectName &&
    tasks.length===1 && goals.length===1 &&
    canonicalJsonSha256(tasks[0])===canonicalJsonSha256(plan.task) &&
    canonicalJsonSha256(goals[0])===canonicalJsonSha256(goal) &&
    (applied || (ws.tasks.filter(row=>row.subjectId===plan.task.subjectId&&titleKey(row.title)===titleKey(plan.task.title)).length===1 &&
      ws.goals.filter(row=>row.subjectId===goal.subjectId&&titleKey(row.title)===titleKey(goal.title)).length===1));
}

export function makeGoalTaskLinkEdit(plan:GoalTaskLinkPlan): WorkspaceEdit {
  let attempted: GoalTaskLinkPlan | undefined;
  const task='“'+plan.task.title+'”';
  const goal='“'+plan.before.title+'”';
  const meta=plan.task.status==='done'?'Completed task':'Incomplete task';
  const progress=plan.before.current===plan.after.current
    ? 'Progress stays at '+plan.after.current+'/'+plan.after.target+' '+plan.after.unit+'.'
    : 'Progress: '+plan.before.current+' → '+plan.after.current+' of '+plan.after.target+' '+plan.after.unit+'.';
  return {
    action:'reviewed_goal_task_link',confirmation:true,
    title:'Link '+task+' to '+goal+' · '+plan.subjectName,
    details:[meta+'. '+progress, 'The original task and its due date stay unchanged.'],
    success:'Linked '+task+' to '+goal+'.',
    route:'goals',routeLabel:'Open Goals',
    failureMessage:GOAL_LINK_STALE,
    apply(current:Workspace) {
      if (attempted || !plan.stillAuthorized() || !goalTaskLinkMatches(current,plan,false)) return false;
      // The review predicts progress, but only confirmation can complete a
      // goal. Freeze the actual timestamp as part of the durable readback.
      attempted={...plan,after:applyMilestoneAdd(plan.before,plan.milestone,new Date().toISOString())};
      return current.applyReviewedGoalTaskLink(attempted);
    },
    verifyApplied(current) { return Boolean(attempted && plan.stillAuthorized() && goalTaskLinkMatches(current,attempted,true)); },
    verifyPersisted(current) { return attempted ? current.verifySavedGoalTaskLink(attempted) : Promise.resolve(false); },
  };
}
