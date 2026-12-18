import type {FocusHistoryItem,TaskItem} from '../types/studyflow';
import type {FocusTimerState} from '../context/AppContext';
import {activeIntervals, localClock, type Interval, type Past} from '../study/intervals';

const iso = (time:number) => new Date(time).toISOString();
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// Extend the last segment only for contiguous whole seconds measured by the
// running clock. No interval is inferred from time spent outside the process.
export function measuredSpans(timer:FocusTimerState, elapsed:number, anchor:number, base:number) {
  const previous = timer.elapsedSeconds;
  const spans = previous ? timer.activeSpans ?? [] : [];
  if (timer.phase !== 'focus' || elapsed <= previous || timer.mobileRunId) return timer.activeSpans;
  const start = anchor + (previous-base)*1000;
  const end = anchor + (elapsed-base)*1000;
  const last = spans.at(-1);
  return last?.end === start ? [...spans.slice(0,-1),{start:last.start,end}] : [...spans,{start,end}];
}

export function recordedInterval(timer:FocusTimerState,seconds:number):Past|undefined {
  const spans = timer.activeSpans;
  if (!spans?.length || spans.reduce((n,s)=>n+s.end-s.start,0)!==seconds*1000) return;
  const past:Past = {
    subjectId:timer.subjectId,source:'pc',zone:zone(),
    start:iso(spans[0].start),end:iso(spans.at(-1)!.end),
    breaks:spans.slice(1).map((span,i)=>({start:iso(spans[i].end),end:iso(span.start)})),
  };
  return activeIntervals(past) ? past : undefined;
}
export function freezeCheckpoint(timer:FocusTimerState):FocusTimerState {
  const focus = timer.pausedFocus;
  return {...timer,...focus,phase:'focus',running:false,pausedFocus:undefined,
    phaseStartedAtMs:undefined,phaseBaseElapsedSeconds:undefined,phaseBaseSecondsLeft:undefined};
}

export function historyRanges(row:FocusHistoryItem):Interval[] {
  const spans = row.interval && activeIntervals(row.interval);
  if (spans) return spans;
  const start=row.startedAtMs, end=row.endedAtMs;
  return start && end && start < end ? [{start,end}] : [];
}

export type StudyInput = {date:string; time:string; seconds:number; subjectId:string; task?:TaskItem};
export function studyRecord(id:string, fields:StudyInput, original?:FocusHistoryItem, now=Date.now()):FocusHistoryItem {
  const {date,time,seconds,subjectId,task}=fields;
  const start=Date.parse(date+'T'+time);
  const clock=localClock(zone());
  if (!Number.isFinite(start) || !/^\d{2}:\d{2}(:\d{2})?$/.test(time) ||
      clock(start)!==date+' '+time+(time.length===5?':00':'') ||
      !Number.isSafeInteger(seconds) || seconds<1 || seconds>86400 ||
      !subjectId || (task && task.subjectId!==subjectId)) throw Error('Check the date, time, duration and subject.');
  const same = original && start===original.startedAtMs && seconds===Math.round(original.durationMinutes*60);
  const end = same && original.endedAtMs ? original.endedAtMs : start+seconds*1000;
  if (end>now) throw Error('The study session must end in the past.');
  const interval:Past = same && original.interval ? {...original.interval,subjectId} :
    {start:iso(start),end:iso(end),zone:zone(),subjectId,source:original?.source ?? 'pc',breaks:[]};
  if (!activeIntervals(interval,now)) throw Error('Invalid study interval.');
  return {...original,id,subjectId,taskId:task?.id,taskTitle:task?.title || (!original?.taskId && original?.taskTitle) || 'Independent study',
    mode:original?.mode ?? 'Custom',source:original?.source ?? 'pc',qualityRating:original?.qualityRating ?? 0,
    startedAtMs:start,endedAtMs:end,interval,durationMinutes:seconds/60,completedAt:clock(end).slice(0,10),
    calendarSessionId:original?.subjectId===subjectId ? original.calendarSessionId : null};
}
export function possibleOverlap(entry:FocusHistoryItem, rows:FocusHistoryItem[]) {
  const ranges=historyRanges(entry);
  return rows.some(row=>{
    if (row.id===entry.id) return false;
    const other=historyRanges(row);
    return other.length ? other.some(b=>ranges.some(a=>a.start<b.end && b.start<a.end))
      : row.completedAt.slice(0,10)===entry.completedAt && row.subjectId===entry.subjectId && row.durationMinutes===entry.durationMinutes;
  });
}
