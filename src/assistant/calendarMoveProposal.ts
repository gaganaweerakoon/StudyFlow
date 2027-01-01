import type { StudySession, Subject } from '../types/studyflow';
import { isAgendaDate } from '../utils/agendaDate';
import { canonicalJsonSha256 } from '../domain/canonicalJson';
import type { Workspace, WorkspaceEdit } from './editTypes';

export const CALENDAR_MOVE_GUIDANCE =
  'Name one calendar event and its subject, original date and time. Example: @Chemistry Move the calendar event "Revision" on 2028-06-05 at 11:00 to 14:00 on the same date.';
export const CALENDAR_MOVE_STALE = 'The event or workspace changed after review. No reschedule was applied. Open Planner and try again.';
export const CALENDAR_MOVE_UNVERIFIED = 'Pip could not verify that the event was saved. Check Planner before trying again.';

type CalendarRows = {subjects: readonly Subject[]; sessions: readonly StudySession[]};
export interface CalendarMovePlan {
  epoch: number;
  before: StudySession;
  after: StudySession;
  subjectName: string;
  stillAuthorized: () => boolean;
}

const compareTitle = (s:string) => s.normalize('NFC').trim().toLowerCase();
const time = (hour:number) => {
  const minutes=Math.round(hour*60);
  return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
};
const hour = (s:string) => Number(s.slice(0,2))+Number(s.slice(3,5))/60;
const isTime = (s:string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(s);
const ordinary = (row:StudySession) =>
  !row.recurring && !row.id.startsWith('legacy-series-') && ((row.blockType ?? 'study') === 'study' || row.blockType === 'class');

function removeExactMention(input:string, token?:string) {
  const text=input.trim();
  if (!token) return text;
  if (text.startsWith(token) && /^\s/u.test(text.slice(token.length))) return text.slice(token.length).trim();
  const at=text.indexOf(token);
  if (at>0 && /^(?:please\s+)?(?:move|reschedule)\s+(?:the\s+)?$/iu.test(text.slice(0,at)) &&
      /^\s/u.test(text.slice(at+token.length))) return text.slice(0,at)+text.slice(at+token.length).trimStart();
  return text;
}
export function looksLikeCalendarMove(input:string, mention?:string) {
  return /^(?:please\s+)?(?:move|reschedule)\b[^\r\n]*\b(?:calendar\s+(?:event|block|session)|event|session)\b/iu.test(removeExactMention(input,mention));
}

export function resolveCalendarMove(input:string, mention:string, subjectId:string, ws:CalendarRows) {
  const text=removeExactMention(input,mention);
  if (text===input.trim() || text.length>720) return;
  const m=text.match(/^(?:please\s+)?(?:move|reschedule)\s+(?:the\s+)?(?:calendar\s+)?(?:event|block|session)\s+(?:"([^"\r\n]+)"|“([^“”\r\n]+)”)\s+on\s+(\d{4}-\d{2}-\d{2})\s+at\s+(\d{2}:\d{2})\s+to\s+(?:(\d{4}-\d{2}-\d{2})\s+at\s+)?(\d{2}:\d{2})(?:\s+(?:on\s+(?:the\s+)?same\s+date|on\s+(\d{4}-\d{2}-\d{2})))?[.!]?$/iu);
  if (!m) return;
  const [,ascii,curly,oldDate,oldTime,preDate,newTime,postDate]=m;
  if (preDate && (postDate || /same date[.!]?$/iu.test(text))) return;
  const newDate=preDate??postDate??oldDate;
  if (!isAgendaDate(oldDate)||!isAgendaDate(newDate)||!isTime(oldTime)||!isTime(newTime)||
      (oldDate===newDate && oldTime===newTime)) return;
  const subject=ws.subjects.filter(row=>row.id===subjectId);
  if(subject.length!==1||subject[0].archived) return;
  const name=compareTitle(ascii??curly);
  if(!name || name.length>300) return;
  const candidates=ws.sessions.filter(row=>row.subjectId===subjectId && row.date===oldDate && Number.isFinite(row.startHour) &&
    time(row.startHour)===oldTime && compareTitle(row.title)===name);
  if(candidates.length!==1 || candidates[0].status==='completed' || !ordinary(candidates[0]) || !candidates[0].id ||
      !Number.isFinite(candidates[0].durationHours) || candidates[0].durationHours <=0 ||
      ws.sessions.filter(row=>row.id===candidates[0].id).length!==1) return;
  const before=candidates[0];
  return {before,after:{...before,date:newDate,startHour:hour(newTime),
    dayIndex:(new Date(newDate+'T00:00:00Z').getUTCDay()+6)%7},subjectName:subject[0].name};
}

export function calendarMoveMatches(ws:CalendarRows,plan:Pick<CalendarMovePlan,'subjectName'|'before'|'after'>,after:boolean) {
  const row=after?plan.after:plan.before;
  const subjects=ws.subjects.filter(s=>s.id===row.subjectId);
  const rows=ws.sessions.filter(s=>s.id===row.id);
  return subjects.length===1 && !subjects[0].archived && subjects[0].name===plan.subjectName &&
    rows.length===1 && ordinary(rows[0]) &&
    canonicalJsonSha256(rows[0])===canonicalJsonSha256(row) &&
    (after || ws.sessions.filter(s=>s.subjectId===row.subjectId && s.date===row.date && Number.isFinite(s.startHour) &&
      time(s.startHour)===time(row.startHour) && compareTitle(s.title)===compareTitle(row.title)).length===1);
}

export function makeCalendarMoveEdit(plan:CalendarMovePlan): WorkspaceEdit {
  let consumed=false;
  const target=`“${plan.before.title}” in ${plan.subjectName}`;
  const old=`${plan.before.date}, ${time(plan.before.startHour)}`;
  const next=`${plan.after.date}, ${time(plan.after.startHour)}`;
  return {
    action:'reviewed_calendar_move', confirmation:true,
    title:`Move ${target} · ${old} → ${next}`,
    success:`Moved ${target} from ${old} to ${next}.`,
    details:[`Duration unchanged: ${Math.round(plan.before.durationHours*60)} min.`],
    route:'planner', routeLabel:'Open event', itemId:()=>plan.before.id,
    linkSubjectId:plan.before.subjectId, failureMessage:CALENDAR_MOVE_STALE,
    apply(current:Workspace) {
      if(consumed || !plan.stillAuthorized() || !calendarMoveMatches(current,plan,false) ||
          current.focusTimer.calendarSessionId===plan.before.id && Boolean(current.focusTimer.startedAtMs) ||
          current.hasPendingCalendarWrites()) return false;
      consumed=true;
      return current.applyReviewedCalendarMove(plan);
    },
    verifyApplied(current) {
      return plan.stillAuthorized() && calendarMoveMatches(current,plan,true);
    },
    verifyPersisted(current) { return current.verifySavedCalendarMove(plan); },
  };
}

export function hasUnboundOneOffTiming(action:string,args:unknown) {
  if(action!=='update_event' || !args || typeof args!=='object') return false;
  const row=args as Record<string,unknown>;
  if((row.scope==='series'||row.scope==='occurrence') && typeof row.id==='string' &&
      /^legacy-series-\d+-\d{4}-\d{2}-\d{2}$/u.test(row.id)) return false;
  return ['date','startHour','startTime','durationHours'].some(key=>Object.hasOwn(row,key));
}
