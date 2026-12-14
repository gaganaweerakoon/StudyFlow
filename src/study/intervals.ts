export type Span = { start: string; end: string };
export type Past = Span & { breaks: Span[]; zone: string; subjectId: string; source: 'pc' | 'phone' | 'pip' };
export type History = { id: string; versions: (Past | null)[] };
export type Interval = { start: number; end: number };

export function validZone(zone: string) {
  if (!zone || typeof zone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
export function validDay(s: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
function instant(s: string) {
  return typeof s === 'string' &&
    validDay(s.slice(0, 10)) &&
    /T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(s.slice(10))
    ? Date.parse(s)
    : NaN;
}
// Half-open ranges. Reject unordered/overlapping breaks instead of silently changing evidence.
export function activeIntervals(p: Past, now = Infinity): Interval[] | null {
  let cursor = instant(p.start);
  const end = instant(p.end);
  if (
    !(cursor < end && end <= now) ||
    !validZone(p.zone) ||
    !Array.isArray(p.breaks) ||
    !['pc', 'phone', 'pip'].includes(p.source)
  )
    return null;
  const result: Interval[] = [];
  for (const b of p.breaks) {
    const from = instant(b.start),
      to = instant(b.end);
    if (!(cursor <= from && from < to && to <= end)) return null;
    if (cursor < from) result.push({ start: cursor, end: from });
    cursor = to;
  }
  if (cursor < end) result.push({ start: cursor, end });
  return result.length ? result : null;
}
export function localClock(zone: string) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return (ms: number) => fmt.format(ms);
}
// Find the next local hour boundary without assuming a 24-hour day or whole-hour UTC offset.
export function splitHours(range: Interval, clock: (ms: number) => string) {
  const parts: (Interval & { day: string; hour: number })[] = [];
  for (let start = range.start; start < range.end;) {
    const label = clock(start).slice(0, 13);
    let lo = start,
      hi = Math.min(range.end, start + 3600000);
    if (clock(hi - 1).slice(0, 13) !== label) {
      while (hi - lo > 1) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (clock(mid).slice(0, 13) === label) lo = mid;
        else hi = mid;
      }
    }
    parts.push({ start, end: hi, day: label.slice(0, 10), hour: Number(label.slice(-2)) });
    start = hi;
  }
  return parts;
}
export function dailyMinutes(history: History[], zone: string) {
  const clock = localClock(zone),
    result: Record<string, number> = {};
  for (const row of history) {
    const p = row.versions.at(-1);
    if (!p) continue;
    for (const span of activeIntervals(p) ?? [])
      for (const { day, start, end } of splitHours(span, clock))
        result[day] = (result[day] ?? 0) + (end - start) / 60000;
  }
  return result;
}
