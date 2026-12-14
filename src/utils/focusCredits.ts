import {activeIntervals, localClock, splitHours, type History} from '../study/intervals';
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

type Credit = {day: string; seconds: number; hour?: number};
const cache = new WeakMap<FocusHistoryItem, readonly Credit[]>();

// Timer start/end alone don't identify when a pause occurred. Preserve those
// legacy totals on their recorded day until a complete interval is available.
export function focusCredits(log: FocusHistoryItem): readonly Credit[] {
  const cached = cache.get(log);
  if (cached) return cached;
  const past = log.interval;
  const spans = past && past.subjectId === log.subjectId && activeIntervals(past);
  if (!spans || !past) return [{day:log.completedAt.slice(0,10), seconds:log.durationMinutes * 60}];
  const clock = localClock(past.zone);
  const credits = spans.flatMap(span => splitHours(span,clock))
    .map(({day,hour,start,end}) => ({day,hour,seconds:(end-start)/1000}));
  cache.set(log,credits);
  return credits;
}
