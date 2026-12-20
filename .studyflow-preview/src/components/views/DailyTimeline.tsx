import type { FocusHistoryItem, StudySession } from '../../types/studyflow';
import { historySlices } from '../../study/history';
import { plannedBlocksForDay } from '../../utils/workspaceMetrics';
import { formatAnalyticsDuration as duration } from '../../utils/analyticsDuration';

const time = (h: number) => new Date(Math.round(h * 3600000)).toISOString().slice(11, 16);
type Range = { from: number; to: number };
export function DailyTimeline({
  date,
  zone,
  sessions,
  logs,
}: {
  date: string;
  zone: string;
  sessions: StudySession[];
  logs: FocusHistoryItem[];
}) {
  const planned = plannedBlocksForDay(sessions, date);
  const slices = historySlices(logs, zone).filter((s) => s.day === date);
  const actual = slices.flatMap((s) => (s.from == null || s.to == null ? [] : [{ from: s.from, to: s.to }]));
  const unknown = slices.reduce((n, s) => n + (s.from == null ? s.ms : 0), 0);
  function track(label: string, spans: Range[], color: string) {
    const total = spans.reduce((n, s) => n + s.to - s.from, 0);
    return (
      <div>
        <p className="mb-1">
          {label} · {duration(Math.round(total * 3600000))}
        </p>
        <div aria-hidden="true" className="relative h-6 rounded bg-[var(--bg-surface-hover)]">
          {spans.map(({ from, to }, i) => (
            <span
              key={i}
              className="absolute inset-y-1 rounded-sm"
              title={time(from) + ' – ' + (to === 24 ? '24:00' : time(to))}
              style={{
                left: (from / 24) * 100 + '%',
                width: ((to - from) / 24) * 100 + '%',
                backgroundColor: color,
                minWidth: 1,
              }}
            />
          ))}
        </div>
        <span className="sr-only">
          {spans.map((r) => time(r.from) + ' to ' + (r.to === 24 ? '24:00' : time(r.to))).join(', ')}
        </span>
      </div>
    );
  }
  return (
    <figure className="text-xs space-y-3" aria-label="Hourly study timeline">
      <figcaption>
        {date} · {zone}
      </figcaption>
      {track('Planned', planned, 'var(--chart-planned)')}
      <div className="flex justify-between tabular-nums">
        {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
          <span key={h}>{String(h).padStart(2, '0')}</span>
        ))}
      </div>
      {track('Timed study', actual, 'var(--accent)')}
      {unknown > 0 && <p>{duration(unknown)} logged without an exact time. Included in the total.</p>}
      {!slices.length && !planned.length && <p>No planned or recorded study on this date.</p>}
    </figure>
  );
}
