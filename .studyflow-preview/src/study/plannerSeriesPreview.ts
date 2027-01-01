import { legacyOccurrences, type LegacyArchive } from '../desktop/legacy';
import type { StudySession } from '../types/studyflow';
import { validPlannerSlot, plannerWeekdays, type PlannerSlot } from './plannerSlot';

type SeriesEdit = PlannerSlot &
  Pick<StudySession, 'title' | 'subjectId' | 'blockType' | 'countsTowardStudy' | 'alarms' | 'location' | 'notes'> & {
    weekdays: number[];
    endDate?: string;
  };

const MAX_PREVIEW_DAYS = 28;

function wallClock(hours: number): string {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function previewDateRange(first: string) {
  const start = Date.parse(first);
  return Array.from(
    { length: MAX_PREVIEW_DAYS },
    (_, offset) => new Date(start + offset * 86_400_000).toISOString().split('T')[0],
  ).filter((date) => date.length === 10);
}

function occurrenceFields(row: StudySession) {
  return [
    row.date,
    row.startHour,
    row.durationHours,
    row.title,
    row.subjectId,
    row.blockType,
    row.countsTowardStudy,
    row.alarms,
    row.notes,
    row.location,
  ];
}

export function previewPlannerSeriesEdit(
  archive: LegacyArchive,
  savedSessions: readonly StudySession[],
  removedOccurrences: readonly string[],
  selectedId: string,
  edit: SeriesEdit,
) {
  const key = /^legacy-series-(\d+)-(\d{4}-\d{2}-\d{2})$/.exec(selectedId);
  const weekdays = plannerWeekdays(edit.weekdays);
  if (!key || !validPlannerSlot(edit) || !weekdays || !edit.title.trim()) return;
  const seriesId = Number(key[1]);
  const rows = archive.recurring_events.filter((row) => row.id === seriesId);
  if (rows.length !== 1) return;
  const [template] = rows;
  const removed = archive.recurrence_exceptions.filter((row) => row.series_id === seriesId);
  const moved = archive.recurrence_overrides.filter((row) => row.series_id === seriesId);
  const localOverrides = savedSessions.filter((row) => row.id.startsWith(`legacy-series-${seriesId}-`));
  const localRemovals = removedOccurrences.filter((id) => id.startsWith(`legacy-series-${seriesId}-`));
  const excluded = new Set([...localOverrides.map((row) => row.id), ...localRemovals]);
  const projection = (version: typeof template) =>
    legacyOccurrences(
      {
        recurring_events: [version],
        recurrence_exceptions: removed,
        recurrence_overrides: moved,
      },
      dates,
    ).filter((row) => !excluded.has(row.id));

  const dates = previewDateRange(edit.date);
  const before = projection(template);
  const after = projection({
    ...template,
    ...(edit.endDate !== undefined && {valid_until: edit.endDate || undefined}),
    title: edit.title,
    notes: edit.notes ?? template.notes,
    location: edit.location ?? template.location,
    weekdays: weekdays.join(','),
    studyflowSubjectId: edit.subjectId,
    start_time: wallClock(edit.startHour),
    end_time: wallClock(edit.startHour + edit.durationHours),
    blockType: edit.blockType,
    countsTowardStudy: edit.countsTowardStudy,
    alarms: edit.alarms,
  });
  const oldRows = new Map(before.map((row) => [row.id, row]));
  const newRows = new Map(after.map((row) => [row.id, row]));
  const affected = [...new Set([...oldRows.keys(), ...newRows.keys()])]
    .flatMap((id) => {
      const old = oldRows.get(id);
      const next = newRows.get(id);
      if (old && next && JSON.stringify(occurrenceFields(old)) === JSON.stringify(occurrenceFields(next)))
        return [];
      const date = next?.date ?? old?.date;
      if (!date) return [];
      return [
        {
          id,
          date,
          change: !old ? 'added' : !next ? 'removed' : 'changed',
          previousStart: old?.startHour,
          nextStart: next?.startHour,
        },
      ];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  return {
    // Bind approval to the entire series, including exceptions outside the preview.
    fingerprint: JSON.stringify([template, removed, moved, localOverrides, localRemovals, edit, weekdays]),
    seriesId,
    endDate: edit.endDate ?? String(template.valid_until || ''),
    from: dates[0],
    through: dates[dates.length - 1],
    affected,
  };
}

export type PlannerSeriesPreview = NonNullable<ReturnType<typeof previewPlannerSeriesEdit>>;
