import { isPlannedStudyBlock } from '../domain/plannerTaskGoalLinks';
import {hourBuckets} from './hourBuckets';
import { focusCredits } from './focusCredits';
import { localDay } from '../domain/dateTime';
import { buildLiveFocusMetricEntry } from '../domain/focusLifecycle';
import type { FocusTimerState } from '../domain/workspaceTypes';
import type { FocusHistoryItem, StudySession } from '../types/studyflow';

import { layoutCalendarDay } from './calendarLayout';

/** One planned occurrence is counted once per calendar day, including overnight slices. */
export function plannedBlocksForDay(sessions: StudySession[], date: string) {
  const seen = new Set<string>();
  return layoutCalendarDay(sessions, date).filter(({ session }) => {
    if (seen.has(session.id) || !isPlannedStudyBlock(session)) return false;
    seen.add(session.id);
    return true;
  });
}

export function plannedStudyHours(sessions: StudySession[], range: 'daily' | 'weekly', date = new Date(), subjectId?: string) {
  const start = new Date(date);
  start.setHours(12, 0, 0, 0);
  if (range === 'weekly') start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const eligible = subjectId === undefined ? sessions : sessions.filter(s => s.subjectId === subjectId);
  let hours = 0;
  for (let i = 0; i < (range === 'daily' ? 1 : 7); i++) {
    for (const block of plannedBlocksForDay(eligible, localDay(start))) hours += block.to - block.from;
    start.setDate(start.getDate() + 1);
  }
  return hours;
}

export function plannedProgress(actual: number, planned: number) {
  return planned > 0 ? Math.min(100, Math.max(0, Math.round(actual / planned * 100))) : 0;
}

export type StudyRange = 'daily' | 'weekly' | 'monthly';

function loggedHoursByBlock(sessions: StudySession[], history: FocusHistoryItem[]) {
  const hours = new Map<string, number>();
  const byId = new Map(sessions.map(session => [session.id, session]));
  for (const log of history) {
    let block = log.calendarSessionId ? byId.get(log.calendarSessionId) : undefined;
    if (log.calendarSessionId === undefined && log.taskTitle.trim()) {
      const day = log.completedAt.slice(0, 10);
      const matching = layoutCalendarDay(sessions, day)
        .map(entry => entry.session)
        .filter(session => session.subjectId === log.subjectId && session.title.trim() === log.taskTitle.trim());
      // Older records had no block ID. Reconcile only when the subject, title, and day identify one block.
      if (matching.length === 1) block = matching[0];
    }
    if (block?.status !== 'completed' || block.subjectId !== log.subjectId) continue;
    hours.set(block.id, (hours.get(block.id) ?? 0) + log.durationMinutes / 60);
  }
  return hours;
}

type LiveFocus = Pick<FocusTimerState,
  'phase' | 'elapsedSeconds' | 'pausedFocus' | 'mobileRunId' | 'calendarSessionId' | 'subjectId' | 'taskTitle' | 'mode'> &
  Partial<Pick<FocusTimerState, 'startedAtMs' | 'activeSpans' | 'runId'>>;

function chartEntries(history:FocusHistoryItem[], today:Date, options:{liveFocus?:LiveFocus;zone?:string}){
  const timer = options.liveFocus;
  const elapsedSeconds = timer?.pausedFocus?.elapsedSeconds ?? (timer?.phase === 'focus' ? timer.elapsedSeconds : 0);
  const alreadyLogged = Boolean(
    timer && history.some(log =>
      (timer.mobileRunId && log.id === timer.mobileRunId) ||
      (timer.runId && log.id === timer.runId),
    ),
  );
  const entries = timer && elapsedSeconds > 0 && !alreadyLogged
    ? [...history, buildLiveFocusMetricEntry(timer, elapsedSeconds, localDay(today), options.zone)]
    : history;
  return entries;
}

export function dailyTimeline(sessions:StudySession[], history:FocusHistoryItem[], options:{date:Date;liveFocus?:LiveFocus;zone?:string}){
  const day=localDay(options.date);
  const {rows,add}=hourBuckets();
  for(const block of plannedBlocksForDay(sessions,day)) add('planned',block.from,block.to);
  const seen=new Set<string>();
  let unplaced=0;
  for(const entry of chartEntries(history,options.date,options)){
    if(seen.has(entry.id))continue;
    seen.add(entry.id);
    for(const part of focusCredits(entry,options.zone)){
      if(part.day!==day)continue;
      if(part.from==null)unplaced+=part.seconds;
      else add('actual',part.from,part.from+part.seconds/3600);
    }
  }
  return {rows,unplaced};
}

export function studyChart(
  range: StudyRange,
  sessions: StudySession[],
  history: FocusHistoryItem[],
  options: { creditCompletedBlocks?: boolean; date?: Date; liveFocus?: LiveFocus; zone?: string; precise?: boolean } = {},
) {
  const today = new Date(options.date ?? new Date());
  const entries=chartEntries(history,today,options);
  const seconds = new Map<string, number>();
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    for (const part of focusCredits(entry,options.zone))
      seconds.set(part.day, (seconds.get(part.day) ?? 0) + part.seconds);
  }
  const logged = options.creditCompletedBlocks !== false ? loggedHoursByBlock(sessions, entries) : undefined;
  today.setHours(12, 0, 0, 0);
  if (range === 'weekly') today.setDate(today.getDate() - (today.getDay() + 6) % 7);
  if (range === 'monthly') today.setDate(1);
  const groups = range === 'daily' ? 1 : range === 'weekly' ? 7 : Math.ceil(new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() / 7);
  return Array.from({ length: groups }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() + index * (range === 'monthly' ? 7 : 1));
    const from = localDay(date);
    const label = range === 'monthly' ? `Wk ${index + 1}`
      : date.toLocaleDateString(undefined, { weekday: 'short' });
    date.setDate(date.getDate() + (range === 'monthly' ? 7 : 1));
    const until = range === 'monthly' && date.getMonth() !== today.getMonth()
      ? localDay(new Date(today.getFullYear(), today.getMonth() + 1, 1)) : localDay(date);
    let planned = 0;
    let actualSeconds = 0;
    let completed = 0;
    const cursor = new Date(from + 'T12:00:00');
    while (localDay(cursor) < until) {
      actualSeconds += seconds.get(localDay(cursor)) ?? 0;
      for (const block of plannedBlocksForDay(sessions, localDay(cursor))) {
        const hours = block.to - block.from;
        planned += hours;
        if (logged && block.session.status === 'completed') {
          // Distribute any unlogged portion across the block's days, including overnight blocks.
          const duration = block.session.durationHours;
          completed += hours * Math.max(0, 1 - (logged.get(block.session.id) ?? 0) / duration);
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    const actual = actualSeconds / 3600;
    if (options.precise || options.zone) return {label,planned,actual:actual+completed};
    return { label, planned: +planned.toFixed(2), actual: +(actual + completed).toFixed(2) };
  });
}
