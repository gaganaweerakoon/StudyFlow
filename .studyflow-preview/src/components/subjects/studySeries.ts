import { localDay } from '../../domain/dateTime';
import type { FocusHistoryItem, StudySession } from '../../types/studyflow';
import { focusCredits } from '../../utils/focusCredits';
import { plannedBlocksForDay, studyChart } from '../../utils/workspaceMetrics';

export type TimeRange = 'all' | 'weekly' | 'monthly';

export function studySeries(range: TimeRange, blocks: StudySession[], logs: FocusHistoryItem[], date = new Date()) {
  if (range !== 'all') {
    return studyChart(range, blocks, logs, { date, creditCompletedBlocks: false, precise: true });
  }

  // Group before computing the chart so long histories don't rescan every record for every day.
  const today = localDay(date);
  const actual = new Map<string, number>();
  const seen = new Set<string>();
  for (const log of logs) {
    if (seen.has(log.id)) continue;
    seen.add(log.id);
    for (const { day, seconds } of focusCredits(log)) {
      if (seconds > 0 && day <= today) actual.set(day, (actual.get(day) ?? 0) + seconds / 3600);
    }
  }

  const byDay = new Map<string, StudySession[]>();
  for (const block of blocks) {
    const cursor = new Date(block.date + 'T12:00:00');
    for (let offset = 0; offset * 24 < block.startHour + block.durationHours; offset++) {
      const day = localDay(cursor);
      if (day > today) break;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day)!.push(block);
      cursor.setDate(cursor.getDate() + 1);
    }
  }
  const planned = new Map<string, number>();
  for (const [day, sessions] of byDay) {
    const hours = plannedBlocksForDay(sessions, day).reduce((sum, b) => sum + b.to - b.from, 0);
    if (hours) planned.set(day, hours);
  }

  const first = [...actual.keys(), ...planned.keys()].sort()[0];
  if (!first) return [];
  const days = (Date.parse(today) - Date.parse(first)) / 86400000 + 1;
  const interval = days <= 31 ? 'day' : days <= 112 ? 'week' : days <= 730 ? 'month' : 'year';
  const format = new Intl.DateTimeFormat(undefined, interval === 'year' ? { year: 'numeric' }
    : interval === 'month' ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' });
  const rows: ReturnType<typeof studyChart> = [];
  const cursor = new Date(first + 'T12:00:00');
  for (let i = 0; i < days; i++, cursor.setDate(cursor.getDate() + 1)) {
    const day = localDay(cursor);
    const start = interval === 'day' || (interval === 'week' ? cursor.getDay() === 1
      : cursor.getDate() === 1 && (interval === 'month' || cursor.getMonth() === 0));
    if (!i || start) rows.push({ label: format.format(cursor), planned: 0, actual: 0 });
    const row = rows[rows.length - 1];
    row.planned += planned.get(day) ?? 0;
    row.actual += actual.get(day) ?? 0;
    if (interval === 'week' && !start && i) row.label = row.label.split(' – ')[0] + ' – ' + format.format(cursor);
  }
  return rows;
}
