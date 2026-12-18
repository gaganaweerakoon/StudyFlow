import { localClock, validDay } from '../study/intervals';
import type { FocusHistoryItem, GoalItem, StudySession, TaskItem } from '../types/studyflow';
import type { FocusTimerState } from '../context/AppContext';
import type { Block } from './deepFocus';

const DAY = 86400000;
export const dayNumber = (date: string) => Date.parse(date) / DAY;
export const monday = (day: number) => day - ((day + 3) % 7);
const month = (day: number) => new Date(day * DAY).toISOString().slice(0, 7);
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
type Task = { id: string; first: number; subject: string; due: string; done?: number; removed?: number };
type Plan = { id: string; start: number; day: number; seconds: number; subject: string; cancelled?: boolean };
type Goal = { id: string; first: number; links: Record<string, number>; done?: number };
type Attempt = { start: number; target: number; eligible: boolean };
export type Journal = {
  since: number;
  tasks: Task[];
  goals: Goal[];
  plans: Plan[];
  attempts: Attempt[];
  groups: { start: number; ids: string[] }[];
  historyIds: string[];
};
export type Evidence = {
  tasks: TaskItem[];
  goals: GoalItem[];
  sessions: StudySession[];
  history: FocusHistoryItem[];
  timer: Pick<
    FocusTimerState,
    'phase' | 'startedAtMs' | 'totalSeconds' | 'elapsedSeconds' | 'mode' | 'mobileRunId'
  >;
};
export type Metric = { count: number; months?: number; hint?: string; dates?: number[] };
export type Metrics = Record<string, Metric>;
const indexById = <T extends { id: string }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));
const empty = (now: number): Journal => ({
  since: now,
  tasks: [],
  goals: [],
  plans: [],
  attempts: [],
  groups: [],
  historyIds: [],
});

// Observe transitions only. A legacy done flag cannot supply a completion timestamp.
export function observe(previous: Journal | undefined, input: Evidence, zone: string, now: number): Journal {
  const clock = localClock(zone);
  const day = (time: number) => dayNumber(clock(time).slice(0, 10));
  const prior = previous ?? empty(now);
  const tasks = indexById(prior.tasks);
  const present = indexById(input.tasks);
  for (const t of input.tasks) {
    const before = tasks.get(t.id);
    if (before?.removed) continue;
    const done = t.status === 'done' ? (before?.done ?? (before ? now : -1)) : undefined;
    tasks.set(t.id, { id: t.id, first: before?.first ?? now, due: t.dueDate, subject: t.subjectId, done });
  }
  for (const t of tasks.values()) if (!present.has(t.id) && !t.removed) tasks.set(t.id, { ...t, removed: now });
  const oldGoals = indexById(prior.goals);
  const goals = input.goals.map((g) => {
    const old = oldGoals.get(g.id);
    const links = Object.fromEntries(
      (g.milestones ?? []).filter((m) => m.taskId).map((m) => ['#' + m.taskId, old?.links['#' + m.taskId] ?? now]),
    );
    const done =
      g.milestones?.length > 0 && g.milestones.every((m) => m.done) && g.current >= g.target && g.target > 0;
    return { id: g.id, first: old?.first ?? now, links, done: done ? (old?.done ?? (old ? now : -1)) : undefined };
  });
  // Convert a local wall date to an instant. Skip gaps and ambiguous DST folds.
  const plans = indexById(prior.plans);
  const existing = indexById(input.sessions);
  for (const p of plans.values()) {
    if (now < p.start - 3600000) plans.delete(p.id);
    else if (!existing.has(p.id) && !p.cancelled) plans.set(p.id, { ...p, cancelled: true });
  }
  for (const p of input.sessions) {
    const seconds = Math.round(p.durationHours * 3600);
    if (
      p.countsTowardStudy === false ||
      p.blockType === 'sleep' ||
      !validDay(p.date) ||
      !(seconds >= 1200 && seconds <= 86400 && p.startHour >= 0 && p.startHour < 24)
    )
      continue;
    const wall = Date.parse(p.date) + Math.round(p.startHour * 60) * 60000;
    if (wall < now - 2 * DAY) continue;
    const offset = (at: number) => Date.parse(clock(at).replace(' ', 'T') + 'Z') - at;
    const candidates = [...new Set([wall - offset(wall - DAY), wall - offset(wall + DAY)])].filter(
      (t) => t + offset(t) === wall,
    );
    if (candidates.length !== 1) continue;
    const start = candidates[0],
      old = plans.get(p.id);
    if (old) {
      if (start !== old.start || old.seconds < seconds || old.subject !== p.subjectId)
        plans.set(p.id, {
          ...old,
          seconds: Math.max(old.seconds, seconds),
          cancelled: old.cancelled || start !== old.start || old.subject !== p.subjectId,
        });
    } else if (start - now >= 900000)
      plans.set(p.id, { id: p.id, start, day: dayNumber(p.date), seconds, subject: p.subjectId });
  }
  const groups = prior.groups.slice();
  const used = new Set(groups.flatMap((g) => g.ids));
  const overdue = [...tasks.values()].filter(
    (t) => !t.removed && !t.done && !used.has(t.id) && validDay(t.due) && day(now) - dayNumber(t.due) >= 3,
  );
  if (overdue.length >= 5 && day(now) - day(groups.at(-1)?.start ?? 0) >= 35)
    groups.push({ start: now, ids: overdue.map((t) => t.id) });
  const attempts = new Map(prior.attempts.map((a) => [a.start, a]));
  const timer = input.timer;
  if (
    timer.phase === 'focus' &&
    timer.mode !== 'Stopwatch' &&
    !timer.mobileRunId &&
    timer.startedAtMs &&
    timer.startedAtMs >= prior.since &&
    timer.startedAtMs <= now &&
    timer.totalSeconds >= 900
  ) {
    const start = timer.startedAtMs,
      old = attempts.get(start);
    attempts.set(start, {
      start,
      target: old?.target ?? timer.totalSeconds,
      eligible: !!old?.eligible || timer.elapsedSeconds >= 300,
    });
  }
  const historyIds = input.history.filter((r) => r && typeof r.id === 'string').map((r) => r.id);
  const ids = new Set(historyIds);
  const since = prior.historyIds.some((id) => !ids.has(id)) ? now : prior.since;
  return {
    since,
    tasks: [...tasks.values()],
    goals,
    plans: [...plans.values()],
    groups,
    attempts: [...attempts.values()],
    historyIds,
  };
}

function planning(plans: Plan[], runs: Block[], history: Map<string, FocusHistoryItem>, week: number) {
  const closed = plans.filter((p) => monday(p.day) < week);
  const actual = new Map<string, number>();
  for (const r of runs) {
    const h = history.get(r.id)!;
    const matches = closed.filter(
      (p) =>
        !p.cancelled &&
        r.start >= p.start - 7200000 &&
        r.start < p.start + p.seconds * 1000 + 7200000 &&
        (h.calendarSessionId
          ? h.calendarSessionId === p.id
          : !!p.subject && h.subjectId === p.subject && dayNumber(r.day) === p.day),
    );
    if (matches.length === 1) {
      const id = matches[0].id;
      actual.set(id, (actual.get(id) ?? 0) + Math.floor(r.seconds));
    }
  }
  let count = 0,
    next = 0;
  for (const w of [...new Set(closed.map((p) => monday(p.day)))].sort((a, b) => a - b)) {
    if (w < next || w + 14 > week) continue;
    const period = closed.filter((p) => p.day >= w && p.day < w + 14);
    if (period.length < 4 || !period.some((p) => p.day >= w + 7)) continue;
    let planned = 0,
      aligned = 0,
      excess = 0,
      started = 0;
    for (const p of period) {
      const seconds = actual.get(p.id) ?? 0;
      planned += p.seconds;
      aligned += Math.min(seconds, p.seconds);
      excess += Math.max(0, seconds - Math.floor((5 * p.seconds) / 4));
      if (seconds >= 600) started++;
    }
    if (planned >= 10800 && 4 * aligned >= 3 * (planned + excess) && 4 * started >= 3 * period.length) {
      count++;
      next = w + 14;
    }
  }
  return { count };
}

function calibration(attempts: Attempt[], runs: Block[], week: number, day: (at: number) => number): Metric {
  const byStart = new Map(runs.map((r) => [r.start, r.seconds]));
  const weeks = new Map<number, number[]>();
  for (const a of attempts) {
    const w = monday(day(a.start)),
      actual = byStart.get(a.start) ?? 0;
    if (w >= week || (!a.eligible && actual < 300)) continue;
    const list = weeks.get(w) ?? [];
    list.push(actual >= a.target ? 10000 : 0);
    weeks.set(w, list);
  }
  const rows = [...weeks].sort(([a], [b]) => a - b);
  const median = (period: typeof rows) => {
    const values = period.map(([, v]) => Math.round(total(v) / v.length)).sort((a, b) => a - b);
    return Math.round((values[values.length / 2 - 1] + values[values.length / 2]) / 2);
  };
  const samples = (period: typeof rows) => total(period.map(([, v]) => v.length));
  let end = 8;
  while (end <= rows.length && samples(rows.slice(0, end)) < 16) end += 2;
  if (end > rows.length)
    return { count: 0, hint: 'Baseline · ' + rows.length + ' weeks, ' + samples(rows) + ' sessions' };
  const base = median(rows.slice(0, end)),
    high = base >= 8500;
  let count = 0;
  for (let i = end; i + 4 <= rows.length;) {
    const length = high && !count ? 8 : 4,
      period = rows.slice(i, i + length);
    if (
      period.length === length &&
      samples(period) >= 8 &&
      median(period) >= (high ? 8800 : Math.max(7000, base + 1000))
    ) {
      count += length / 4;
      i += length;
    } else i++;
  }
  return {
    count,
    months: new Set(rows.map(([w]) => month(w))).size,
    hint: 'Baseline · ' + (base / 100).toFixed(1) + '%',
  };
}

function comeback(days: Map<number, number>, since: number) {
  const keys = [...days.keys()].sort((a, b) => a - b);
  return keys.some((d, i) => {
    if (i < 3 || d - keys[0] < 35 || d - keys[i - 1] < 22 || d - 21 <= since) return false;
    if (total(keys.slice(0, i).map((k) => days.get(k)!)) < 7200) return false;
    const returned = keys.slice(i).filter((k) => k < d + 21 && days.get(k)! >= 900);
    return (
      returned.length >= 3 &&
      new Set(returned.map(monday)).size >= 2 &&
      total(returned.map((k) => Math.min(3600, days.get(k)!))) >= 5400
    );
  });
}

export function metrics(
  j: Journal,
  history: FocusHistoryItem[],
  runs: Block[],
  blocks: Block[],
  zone: string,
  now: number,
): Metrics {
  const clock = localClock(zone);
  const day = (at: number) => dayNumber(clock(at).slice(0, 10));
  const week = monday(day(now));
  const byId = indexById(history.filter(Boolean));
  const daily = new Map<number, number>(),
    subjects = new Map<string, Map<number, number>>();
  const unsafe = new Set<number>();
  for (const r of runs) {
    const id = byId.get(r.id)!.subjectId;
    const subject = subjects.get(id) ?? new Map<number, number>();
    if (id) subjects.set(id, subject);
    if (!r.dailySeconds) {
      unsafe.add(monday(day(r.start)));
      unsafe.add(monday(day(r.end - 1)));
      continue;
    }
    for (const [date, seconds] of Object.entries(r.dailySeconds)) {
      const d = dayNumber(date);
      if (r.seconds > 10800) unsafe.add(monday(d));
      daily.set(d, (daily.get(d) ?? 0) + seconds);
      subject.set(d, (subject.get(d) ?? 0) + seconds);
    }
  }
  const keys = [...daily.keys()].sort((a, b) => a - b);
  const active: number[] = [];
  let balanced = 0;
  for (const w of new Set(keys.map(monday))) {
    if (w >= week) continue;
    const values = Array.from({ length: 7 }, (_, i) => daily.get(w + i) ?? 0);
    const capped = total(values.map((n) => Math.min(7200, n)));
    if (values.filter((v) => v >= 1200).length >= 2 || capped >= 3600) active.push(w);
    if (
      !unsafe.has(w) &&
      Math.max(...values) <= 28800 &&
      Math.min(...values) < 900 &&
      values.filter((v) => v >= 1500).length >= 2 &&
      capped >= 5400
    )
      balanced++;
  }
  const quiet = keys.some((d, i) => {
    if (
      !i ||
      d - keys[i - 1] < 15 ||
      d - 14 <= day(j.since) ||
      active.filter((w) => w < d - 14).length < 3 ||
      keys.slice(i).filter((k) => k < d + 10 && daily.get(k)! >= 1200).length < 2
    )
      return false;
    const open = j.tasks.filter(
      (t) => day(t.first) < d && (!t.removed || day(t.removed) >= d) && (!t.done || day(t.done) >= d),
    );
    return 2 * open.filter((t) => t.removed && day(t.removed) < d + 10).length <= open.length;
  });
  const tasks = indexById(j.tasks);
  const related = (ids: string[], start: number, end: number) => {
    const subjectIds = new Set(ids.map((id) => tasks.get(id)?.subject).filter(Boolean));
    return total(
      runs
        .filter((r) => r.start >= start && r.end <= end && subjectIds.has(byId.get(r.id)?.subjectId))
        .map((r) => r.seconds),
    );
  };
  const settled = (t: Task) => !t.removed && !!t.done && t.done - t.first >= 600000 && t.done <= now - DAY;
  const linked = new Set(j.goals.flatMap((g) => Object.keys(g.links)));
  const counts = new Map<number, number>();
  for (const t of tasks.values())
    if (settled(t) && (t.subject || linked.has('#' + t.id))) {
      const d = day(t.done!);
      counts.set(d, Math.min(5, (counts.get(d) ?? 0) + 1));
    }
  const recovered = j.groups.filter((g) => {
    const cleared = g.ids
      .map((id) => tasks.get(id))
      .filter((t): t is Task => !!t && settled(t) && t.done! >= g.start && day(t.done!) < day(g.start) + 21);
    return (
      cleared.length >= 4 &&
      4 * cleared.length >= 3 * g.ids.length &&
      new Set(cleared.map((t) => day(t.done!))).size >= 2 &&
      related(
        cleared.map((t) => t.id),
        g.start,
        Math.max(...cleared.map((t) => t.done!)),
      ) >= 3600
    );
  });
  const used = new Set<string>();
  let goals = 0;
  for (const g of [...j.goals].sort((a, b) => (a.done ?? 0) - (b.done ?? 0) || a.id.localeCompare(b.id))) {
    if (!g.done || g.done <= g.first || g.done > now - DAY) continue;
    const ids = Object.keys(g.links)
      .map((k) => k.slice(1))
      .filter((id) => {
        const t = tasks.get(id);
        return t && !used.has(id) && settled(t) && t.done! > g.links['#' + id] && t.done! <= g.done!;
      });
    if (ids.length >= 2 && related(ids, g.first, g.done) >= 3600) {
      goals++;
      ids.forEach((id) => used.add(id));
    }
  }
  return {
    deep_focus_craft: { count: blocks.length, dates: blocks.map((r) => r.end) },
    sustainable_rhythm: { count: balanced },
    long_horizon: { count: active.length, months: new Set(active.map(month)).size },
    planning_accuracy: planning(j.plans, runs, byId, week),
    meaningful_delivery: { count: total([...counts.values()]) },
    backlog_recovery: { count: recovered.length },
    milestone_finisher: { count: goals },
    personal_calibration: calibration(j.attempts, runs, week, day),
    subject_comeback: { count: Number([...subjects.values()].some((days) => comeback(days, day(j.since)))) },
    quiet_recovery: { count: Number(quiet) },
  };
}
