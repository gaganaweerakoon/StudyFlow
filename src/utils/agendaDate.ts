import { legacyOccurrences, type LegacyArchive } from '../desktop/legacy';
import type { StudySession } from '../types/studyflow';

export function isAgendaDate(value: string): boolean {
  // UTC round-trip rejects automatic calendar rollover and locale/decoy input.
  // Civil Gregorian years here are YYYY 0001–9999.
  if (!/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

type AgendaDateSource = {
  sessions: readonly StudySession[];
  legacyArchive?: LegacyArchive;
  removedOccurrences?: readonly string[];
};

/** Calendar rows that start on one civil date, independent of the Planner's visible range. */
export function agendaSessionsOnDate(source: AgendaDateSource, date: string): StudySession[] {
  if (!isAgendaDate(date)) return [];
  const removed = new Set(source.removedOccurrences);
  const saved = new Map<string, StudySession | null>();
  const generated = new Map<string, StudySession | null>();
  // Reserve every persisted ID first, not only those dated today: a saved
  // override moved elsewhere still suppresses the old legacy occurrence.
  for (const row of source.sessions) saved.set(row.id, saved.has(row.id) ? null : row);
  if (source.legacyArchive) {
    for (const row of legacyOccurrences(source.legacyArchive, [date])) {
      if (removed.has(row.id) || saved.has(row.id)) continue;
      generated.set(row.id, generated.has(row.id) ? null : row);
    }
  }
  // Duplicate stable IDs do not produce a selectable ambiguous result.
  return [...saved.values(), ...generated.values()].filter((row): row is StudySession =>
    Boolean(row && row.date === date && !removed.has(row.id)));
}

export type PlanCalendarOccupancy = Pick<StudySession, 'date' | 'startHour' | 'durationHours'>;

/** Busy times follow Planner precedence, even when a row has no unique agenda link. */
export function planCalendarOccupancyOnDate(source: AgendaDateSource, date: string): PlanCalendarOccupancy[] {
  if (!isAgendaDate(date)) return [];
  // Persisted rows are directly visible in Planner. Do not drop a busy interval
  // merely because its ID is also used by another row (even on a different day).
  const busy = source.sessions.filter(row => row.date === date);
  if (source.legacyArchive) {
    const overridden = new Set([...source.sessions.map(row => row.id), ...(source.removedOccurrences ?? [])]);
    busy.push(...legacyOccurrences(source.legacyArchive, [date])
      .filter(row => row.date === date && !overridden.has(row.id)));
  }
  return busy.map(({ date: startDate, startHour, durationHours }) => ({ date: startDate, startHour, durationHours }));
}
