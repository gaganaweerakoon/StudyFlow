import { durationDisplayMs } from './analyticsDuration';
import {activeIntervals, localClock, splitHours, validZone, type Interval, type History} from '../study/intervals';
import type {FocusHistoryItem} from '../types/studyflow';

export function projectHistory(row: History, taskTitle: string): FocusHistoryItem | undefined {
  const past = row.versions.at(-1);
  if (!past) return;
  const intervals = activeIntervals(past);
  if (!intervals) throw new Error('Invalid history interval');
  const endedAtMs = Date.parse(past.end);
  return {
    id: row.id, subjectId: past.subjectId, taskTitle, qualityRating: 0, mode: 'Custom',
    calendarSessionId: null, interval: structuredClone(past),
    startedAtMs: Date.parse(past.start), endedAtMs,
    completedAt: localClock(past.zone)(endedAtMs).slice(0,10),
    durationMinutes: intervals.reduce((sum, span) => sum + span.end - span.start, 0) / 60000,
  };
}

type Credit = {day: string; seconds: number; hour?: number; from?: number};
const cache = new WeakMap<FocusHistoryItem, {zone:string; credits:readonly Credit[]}>();

// Earlier Android versions sent a corrected total alongside the original
// timer interval. Keep the edited total even on a previously synced workspace,
// without inventing a new start time or assigning old pauses to the correction.
export function matchesRecordedDuration(log: FocusHistoryItem, spans = log.interval && activeIntervals(log.interval)) {
  return !!spans && spans.reduce((ms, span) => ms + (span.end - span.start), 0) === durationDisplayMs(log.durationMinutes);
}

// Multi-day PC timers retain measured segments without widening the one-day
// import contract. Ignore stale segments after edits or malformed restores.
export function extendedFocusSpans(log: FocusHistoryItem & { measuredFocusSpans?: Interval[] }) {
  const spans = log.measuredFocusSpans;
  if (log.interval || log.source !== 'pc' || !Array.isArray(spans) || !spans.length ||
      !log.startedAtMs || !log.endedAtMs || log.startedAtMs < 0 || log.endedAtMs > 8.64e15 ||
      log.endedAtMs - log.startedAtMs > 366 * 86400000) return;
  let previous = log.startedAtMs;
  for (const span of spans) {
    if (!Number.isSafeInteger(span?.start) || !Number.isSafeInteger(span.end) ||
        span.start < previous || span.start >= span.end || span.end > log.endedAtMs) return;
    previous = span.end;
  }
  if (matchesRecordedDuration(log, spans)) return spans;
}

// Timer start/end alone don't identify when a pause occurred. Preserve those
// legacy totals on their recorded day until a complete interval is available.
export function focusCredits(log: FocusHistoryItem & { focusZone?: string }, zone = log.interval?.zone ?? log.focusZone): readonly Credit[] {
  const cached = cache.get(log);
  if (cached && cached.zone === zone) return cached.credits;
  const {startedAtMs:start,endedAtMs:end}=log;
  // Legacy placement is knowable when the whole interval was active.
  const contiguous = !!start && !!end && end>start && end<=8.64e15 && start>0 &&
    end-start===Math.round(log.durationMinutes*60000);
  const past = log.interval ?? (contiguous ? {start:new Date(start).toISOString(),end:new Date(end).toISOString(),
    breaks:[],zone:zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,subjectId:log.subjectId,source:'pc' as const} : undefined);
  const spans = extendedFocusSpans(log) ?? (past && past.subjectId === log.subjectId && activeIntervals(past));
  // Standalone verified intervals have no timer anchors or sync origin.
  // Their legacy duration cache may be inaccurate, so still use the proof.
  const syncedOrTimed = log.source != null || start != null || end != null;
  if (!spans || (syncedOrTimed && !matchesRecordedDuration(log, spans))) return [{day:log.completedAt.slice(0,10), seconds:durationDisplayMs(log.durationMinutes)/1000}];
  const displayZone = zone && validZone(zone) ? zone : past?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock = localClock(displayZone);
  const credits = spans.flatMap(span => splitHours(span,clock))
    .map(({day,hour,start,end}) => {
      const time = clock(start);
      const from = hour + Number(time.slice(14,16))/60 + Number(time.slice(17,19))/3600 + ((start%1000+1000)%1000)/3600000;
      return {day,hour,from,seconds:(end-start)/1000};
    });
  cache.set(log,{zone:displayZone,credits});
  return credits;
}
