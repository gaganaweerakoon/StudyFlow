import { activeIntervals, localClock, splitHours, validZone, type Past } from '../study/intervals.ts';

export const bronze = {
  id: 'ach.deep_focus_craft',
  tier: 1,
  revision: 1,
  threshold: 8,
  reward: 'medal.deep_focus_craft.t1',
  title: 'Deep Focus Craft',
} as const;

// Narrow input from completed Focus history. Never accept a planner block as study.
export interface Completion {
  id: string;
  subjectId: string;
  interval?: Past;
  source?: 'pc' | 'phone';
  startedAtMs?: number;
  endedAtMs?: number;
  durationMinutes: number;
  qualityRating: number;
}
export interface Review {
  pending?: ReadonlySet<string>;
  // The trusted host supplies this set, never a phone-supplied flag.
  acceptedPhone?: ReadonlySet<string>;
}
export type Block = {
  id: string;
  start: number;
  end: number;
  day: string;
  seconds: number;
  dailySeconds: Record<string, number> | null;
};
export type Progress = { blocks: Block[]; held: number; unsupported: number };

const minute = 60_000;
const dayMs = 24 * 60 * minute;

function measure(row: Completion, zone: string, now: number, clocks: Map<string, ReturnType<typeof localClock>>) {
  const past = row.interval;
  if (past && (typeof past.start !== 'string' || typeof past.end !== 'string')) return;
  const start = past ? Date.parse(past.start) : row.startedAtMs;
  const end = past ? Date.parse(past.end) : row.endedAtMs;
  if (!Number.isFinite(now) || start == null || end == null || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start <= 0 || end <= start || end > now || end - start > dayMs || end > 8.64e15) return;
  const clockZone = past?.zone ?? zone;
  if (!clocks.has(clockZone)) {
    if (!validZone(clockZone)) return;
    clocks.set(clockZone, localClock(clockZone));
  }
  const clock = clocks.get(clockZone)!;
  const day = clock(start).slice(0, 10);
  if (past) {
    if (past.subjectId !== row.subjectId || !Array.isArray(past.breaks)) return;
    const spans = activeIntervals(past, now);
    if (!spans) return;
    const dailyMs: Record<string, number> = {};
    let total = 0;
    for (const span of spans) {
      total += span.end - span.start;
      for (const part of splitHours(span, clock)) {
        dailyMs[part.day] = (dailyMs[part.day] ?? 0) + (part.end - part.start);
      }
    }
    const dailySeconds = Object.fromEntries(Object.entries(dailyMs).map(([key, ms]) => [key, ms / 1000]));
    return { id: row.id, start, end, day, seconds: total / 1000, dailySeconds };
  }

  // A rated PC completion has measured elapsed seconds. Switch/abandon rows are
  // unrated and may have rounded duration. No reconstruction of old pause times.
  const elapsed = row.durationMinutes * 60;
  if ((row.source !== 'pc' && row.source !== 'phone') ||
      (row.source === 'pc' && ![1, 2, 3, 4, 5].includes(row.qualityRating)) ||
      !Number.isFinite(row.durationMinutes) || Math.abs(elapsed - Math.round(elapsed)) > 1e-7 ||
      elapsed <= 0 || Math.round(elapsed) * 1000 > end - start) return;
  const seconds = Math.round(elapsed);
  const dailySeconds = clock(end - 1).startsWith(day) ? { [day]: seconds } : null;
  return { id: row.id, start, end, day, seconds, dailySeconds };
}

export function evaluateFocus(
  history: readonly Completion[], zone: string, now: number, review: Review = {},
  onMeasured?: (block: Block) => void,
): Progress {
  const clocks = new Map<string, ReturnType<typeof localClock>>();
  const runs = new Map<string, Block>();
  const held = new Set<string>();
  let unsupported = 0;
  for (const row of history) {
    if (!row || typeof row.id !== 'string' || !row.id.trim()) { unsupported++; continue; }
    if (review.pending?.has(row.id) ||
        ((row.source === 'phone' || row.interval?.source === 'phone') && !review.acceptedPhone?.has(row.id))) {
      held.add(row.id);
      continue;
    }
    const block = measure(row, zone, now, clocks);
    if (!block) { unsupported++; continue; }
    const previous = runs.get(row.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(block)) held.add(row.id);
    else runs.set(row.id, block);
  }
  const ordered = [...runs.values()].filter(row => !held.has(row.id))
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1));
  // Quarantine the entire connected overlap group, including nested captures.
  let furthest: Block | undefined;
  for (const row of ordered) {
    if (furthest && row.start < furthest.end) {
      held.add(row.id);
      held.add(furthest.id);
    }
    if (!furthest || row.end > furthest.end) furthest = row;
  }

  const blocks: Block[] = [];
  const perDay = new Map<string, number>();
  let previousEnd = -Infinity;
  for (const row of ordered) {
    if (!held.has(row.id)) onMeasured?.(row);
    const gap = row.start - previousEnd;
    // Measure from the preceding run, even if it missed eligibility or the cap.
    previousEnd = Math.max(previousEnd, row.end);
    if (held.has(row.id) || gap < 5 * minute || row.seconds < 1500 || row.seconds > 5400) continue;
    const count = perDay.get(row.day) ?? 0;
    if (count >= 3) continue;
    perDay.set(row.day, count + 1);
    blocks.push(row);
  }
  return { blocks, held: held.size, unsupported };
}
