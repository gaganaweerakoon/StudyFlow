import {extendedFocusSpans, matchesRecordedDuration} from './focusCredits';
import type {FocusHistoryItem,TaskItem} from '../types/studyflow';
import type {FocusTimerState} from '../domain/workspaceTypes';
import {activeIntervals, localClock, validDay, type Interval, type Past} from '../study/intervals';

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
  if (spans) return matchesRecordedDuration(row, spans) ? spans : [];
  const start=row.startedAtMs, end=row.endedAtMs;
  return start && end && start < end ? [{start,end}] : [];
}

export function parseWallClockMs(date:string, normalizedTime:string, tz:string):number {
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

// A total-only correction has no reliable start. Do not suggest the old timer
// start when opening the editor, or a metadata edit could restore stale hours.
export function recordStart(row:FocusHistoryItem) {
  if (row.interval) return matchesRecordedDuration(row) ? Date.parse(row.interval.start) : undefined;
  if (row.startedAtMs!=null && row.endedAtMs!=null &&
      Math.round(row.durationMinutes*60000)>row.endedAtMs-row.startedAtMs) return;
  return row.startedAtMs;
}

export const recordSeconds = (row:FocusHistoryItem) => Math.floor(Math.round(row.durationMinutes*60000)/1000);

export type StudyInput = {title?:string; rating?:number; date:string; time:string; seconds:number; subjectId:string; task?:TaskItem; zone?:string};
export function studyRecord(id:string, fields:StudyInput, original?:FocusHistoryItem, now=Date.now()):FocusHistoryItem {
  const {date,time,seconds,subjectId,task}=fields;
  const tz = fields.zone || original?.interval?.zone || zone();
  const normalizedTime = /^\d{2}:\d{2}$/.test(time) ? time + ':00' : time;
  const expectedClock = date + ' ' + normalizedTime;
  const clock = localClock(tz);
  const qualityRating = fields.rating ?? original?.qualityRating ?? 0;
  if (!Number.isInteger(qualityRating) || qualityRating<0 || qualityRating>5) throw Error('Choose a focus rating.');
  const unchangedDuration = original && original.durationMinutes>0 && seconds===recordSeconds(original);
  if (!unchangedDuration && (!Number.isSafeInteger(seconds) || seconds<1 || seconds>86400)) throw Error('Enter a duration from 1 second to 24 hours.');
  if (!validDay(date) || date>clock(now).slice(0,10)) throw Error('Choose today or an earlier date.');
  if ((!subjectId && original?.subjectId!=='') || (task && task.subjectId!==subjectId)) throw Error('Check the subject and linked task.');

  const previousStart = original && recordStart(original);
  const sameStart = previousStart == null ? !time && original?.completedAt.slice(0,10)===date
    : clock(previousStart)===expectedClock;
  const durationMinutes = unchangedDuration ? original.durationMinutes : seconds/60;
  const taskTitle = fields.title?.trim() || (original?.taskId===task?.id && original?.taskTitle) || task?.title || 'Independent study';
  const record:FocusHistoryItem = {
    ...original,id,subjectId,taskId:task?.id,taskTitle,qualityRating,durationMinutes,
    completedAt:date,mode:original?.mode ?? 'Custom',source:original?.source ?? 'pc',
    calendarSessionId:original?.subjectId===subjectId ? original.calendarSessionId : null,
  };
  if (original && sameStart && unchangedDuration) {
    // Preserve fractional times, original pauses and date-only legacy records.
    return {...record,completedAt:original.completedAt,
      interval:original.interval && {...original.interval,subjectId}};
  }
  if (!time && original && previousStart == null) {
    return {...record,startedAtMs:undefined,endedAtMs:undefined,interval:undefined};
  }
  if (!/^\d{2}:\d{2}:\d{2}$/.test(normalizedTime)) throw Error('Choose a start time.');
  const start = sameStart && previousStart!=null ? previousStart : parseWallClockMs(date, normalizedTime, tz);
  if (!Number.isFinite(start) || clock(start)!==expectedClock) throw Error('Choose a valid start time in this time zone.');
  const end = start + Math.round(durationMinutes*60000);
  if (end>now) throw Error('The study session must end in the past.');
  const interval:Past = {start:iso(start),end:iso(end),zone:tz,subjectId,source:record.source!,breaks:[]};
  if (!activeIntervals(interval,now)) throw Error('Invalid study interval.');
  return {...record,startedAtMs:start,endedAtMs:end,interval,completedAt:clock(end).slice(0,10)};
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
