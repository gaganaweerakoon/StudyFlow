import type { LegacyArchive, LegacyArchiveRow } from '../domain/workspaceTypes';
import type { StudySession } from '../types/studyflow';
import { validDay } from './intervals';

export type Scope = 'one' | 'future' | 'series';
export const occurrenceKey = (id: string) => /^legacy-series-([1-9]\d*)-(\d{4}-\d\d-\d\d)$/.exec(id);

export function freshSeriesId(archive: LegacyArchive) {
  // Never recycle an old series identity after deletion (history may still refer to it).
  let id: number;
  do { id = crypto.getRandomValues(new Uint32Array(1))[0]; }
  while (!id || archive.recurring_events.some(row => row.id === id));
  return id;
}

export function seriesSnapshot(archive: LegacyArchive | undefined, saved: StudySession[], hidden: string[], key: string) {
  const id = Number(occurrenceKey(key)?.[1]);
  const prefix = 'legacy-series-' + id + '-';
  return JSON.stringify([
    archive?.recurring_events.filter(row => row.id === id),
    archive?.recurrence_overrides.filter(row => row.series_id === id),
    archive?.recurrence_exceptions.filter(row => row.series_id === id),
    saved.filter(row => row.id.startsWith(prefix)),
    hidden.filter(item => item.startsWith(prefix)),
  ]);
}

// Scope follows the original occurrence date, even for a rescheduled instance.
// A rule change must also migrate overrides and exclusions outside the visible month.
export function changeSeries(archive: LegacyArchive, saved: StudySession[], hidden: string[],
  key: string, future: boolean, patch?: LegacyArchiveRow) {
  const match = occurrenceKey(key);
  if (!match || !validDay(match[2])) return;
  const [, rawId, day] = match;
  const id = Number(rawId);
  const rules = archive.recurring_events.filter(row => row.id === id);
  if (rules.length !== 1) return;
  const [rule] = rules;
  const split = future && (!rule.valid_from || String(rule.valid_from) < day);
  const replacementId = split && patch ? freshSeriesId(archive) : id;
  const prior = new Date(Date.parse(day) - 86400000).toISOString().slice(0,10);
  const recurring_events = archive.recurring_events.flatMap(row => row !== rule ? [row] : [
    ...(split ? [{ ...rule, valid_until: prior }] : []),
    ...(patch ? [{ ...rule, ...patch, id: replacementId, ...(split ? { valid_from: day } : {}) }] : []),
  ]);
  const selected = (date: string) => !split || date >= day;
  const remap = (rows: LegacyArchiveRow[], field: string) => rows.flatMap(row =>
    row.series_id !== id || !selected(String(row[field])) ? [row] :
      patch ? [{...row, series_id: replacementId}] : []);
  const replace = (value: string) => {
    const parts = occurrenceKey(value);
    if (parts?.[1] !== rawId || !selected(parts[2])) return value;
    return patch ? 'legacy-series-' + replacementId + '-' + parts[2] : undefined;
  };
  return {
    archive: { ...archive, recurring_events,
      recurrence_exceptions: remap(archive.recurrence_exceptions,'date'),
      recurrence_overrides: remap(archive.recurrence_overrides,'occurrence_date') },
    saved: saved.flatMap(row => {
      const next = replace(row.id);
      return !next ? [] : next === row.id ? [row] : [{...row, id: next}];
    }),
    hidden: hidden.flatMap(value => replace(value) ?? []),
  };
}
