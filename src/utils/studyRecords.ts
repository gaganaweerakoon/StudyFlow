import {extendedFocusSpans} from './focusCredits';
import type {FocusHistoryItem,TaskItem} from '../types/studyflow';
import type {FocusTimerState} from '../domain/workspaceTypes';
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

export function recordedInterval(timer:FocusTimerState,seconds:number,tz=zone()):Past|undefined {
  const spans = timer.activeSpans;
  if (!spans?.length || spans.reduce((n,s)=>n+s.end-s.start,0)!==seconds*1000) return;
  const past:Past = {
    subjectId:timer.subjectId,source:timer.mobileRunId ? 'phone' : 'pc',zone:tz,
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
  const spans = extendedFocusSpans(row) ?? (row.interval && activeIntervals(row.interval));
  if (spans) return spans;
  const start=row.startedAtMs, end=row.endedAtMs;
  return start && end && start < end ? [{start,end}] : [];
}

function parseWallClockMs(date:string, normalizedTime:string, tz:string):number {
  const clock = localClock(tz);
  const target = date + ' ' + normalizedTime;
  const utcGuess = Date.parse(date + 'T' + normalizedTime + 'Z');
  if (!Number.isFinite(utcGuess)) return Number.NaN;
  // Iteratively converge from UTC guess to the instant whose local clock in `tz` matches `target`.
  let candidate = utcGuess;
  for (let i = 0; i < 3; i++) {
    const formatted = clock(candidate);
    if (formatted === target) return candidate;
    const observedUtc = Date.parse(formatted.replace(' ', 'T') + 'Z');
    if (!Number.isFinite(observedUtc)) return Number.NaN;
    candidate += utcGuess - observedUtc;
  }
  return clock(candidate) === target ? candidate : Number.NaN;
}

export type StudyInput = {date:string; time:string; seconds:number; subjectId:string; task?:TaskItem; zone?:string};
export function studyRecord(id:string, fields:StudyInput, original?:FocusHistoryItem, now=Date.now()):FocusHistoryItem {
  const {date,time,seconds,subjectId,task}=fields;
  const tz = fields.zone || original?.interval?.zone || zone();
  const normalizedTime = /^\d{2}:\d{2}$/.test(time) ? time + ':00' : time;
  const expectedClock = date + ' ' + normalizedTime;
  const clock = localClock(tz);
  const parsedStart = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}:\d{2}$/.test(normalizedTime)
    ? parseWallClockMs(date, normalizedTime, tz)
    : Number.NaN;
  if (!Number.isFinite(parsedStart) || !/^\d{2}:\d{2}(:\d{2})?$/.test(time) ||
      clock(parsedStart)!==expectedClock ||
      !Number.isSafeInteger(seconds) || seconds<1 || seconds>86400 ||
      !subjectId || (task && task.subjectId!==subjectId)) throw Error('Check the date, time, duration and subject.');
  const sameStart = Boolean(
    original && original.startedAtMs !== undefined && clock(original.startedAtMs) === expectedClock,
  );
  const same = Boolean(original && sameStart && seconds === Math.round(original.durationMinutes * 60));
  const start = same && original!.startedAtMs !== undefined ? original!.startedAtMs : parsedStart;
  const end = same && original!.endedAtMs !== undefined ? original!.endedAtMs : start + seconds * 1000;
  if (end>now) throw Error('The study session must end in the past.');
  const interval:Past = same && original!.interval ? {...original!.interval,subjectId} :
    {start:iso(start),end:iso(end),zone:tz,subjectId,source:original?.source ?? 'pc',breaks:[]};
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
