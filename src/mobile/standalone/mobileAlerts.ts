import {
  dateAt,
  defaults,
  elapsed,
  type Timer,
  isPlannerBlock,
  isStudyBlock,
  shift,
  type Data,
  type Task,
} from './model';
import { localDate } from '../phonePlan';
import type { Route } from './shared';

export type Notice = {
  id: string;
  title: string;
  detail: string;
  at: number;
  page: Route;
  target?: string;
  alert?: string;
  until?: number;
  read?: boolean;
  snoozed?: number;
};
const min = 60000;
const stamp = (day: string, time: string) => new Date(day + 'T' + time).getTime();
export function liveTimer(t: Timer | null | undefined, breakMinutes: number, now: number) {
  if (!t) return null;
  const rest = t.mode === 'break',
    target = rest ? breakMinutes * min : t.target;
  const ms = rest ? Math.max(0, now - t.since) : elapsed(t, now);
  return {
    stamp: t.since + ':' + t.id,
    title: t.title.slice(0, 150),
    phase: t.mode,
    running: t.mode !== 'paused',
    stopwatch: target === 0,
    overtimeEnabled: !rest && target > 0,
    total: Math.ceil(target / 1000),
    seconds: target ? Math.ceil((target - ms) / 1000) : Math.floor(ms / 1000),
  };
}
const isSleep = (t: Task) => t.sync?.blockType === 'sleep' || /^sleep$/i.test(t.title.trim());
export function quiet(at: number, p: typeof defaults) {
  const d = new Date(at);
  const time = [d.getHours(), d.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':');
  return (
    p.quiet &&
    (p.quietStart < p.quietEnd
      ? time >= p.quietStart && time < p.quietEnd
      : p.quietStart !== p.quietEnd && (time >= p.quietStart || time < p.quietEnd))
  );
}

export function nextWake(p: typeof defaults, now: number) {
  const day = localDate(new Date(now));
  for (let i = 0; i <= 14; i++) {
    const at = stamp(shift(day, i), p.wakeTime);
    if (at > now && p.skipWake !== at && p.wakeDays & (1 << new Date(at).getDay())) return at;
  }
  return 0;
}

export function buildNotices(d: Data, now: number, backupFailed = false, update?: string | null): Notice[] {
  const p = d.preferences ?? defaults;
  const day = localDate(new Date(now)),
    tomorrow = shift(day, 1);
  const result: Notice[] = [];
  const timer = d.timer;
  const scheduled = (
    id: string,
    title: string,
    detail: string,
    at: number,
    page: Route,
    target?: string,
    alert?: string,
    until?: number,
  ) => {
    if (!Number.isFinite(at) || at < now - 24 * 60 * min || (until && until <= now)) return;
    result.push({ id, title, detail, at, page, target, alert, until });
  };
  const blocks = d.tasks
    .filter(
      (t) =>
        t.time &&
        t.date &&
        !t.done &&
        t.sync?.blockType !== 'free' &&
        !/^(free time|break)$/i.test(t.title.trim()),
    )
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const logged = new Set(d.logs.filter((l) => l.ms > 0).map((l) => l.task));
  for (const t of blocks) {
    const at = stamp(t.date, t.time),
      end = at + t.minutes * min;
    if (t.id === timer?.task || logged.has(t.id)) continue;
    const key = t.id + '-' + at;
    const detail = t.title + ' · ' + t.time;
    if (isSleep(t)) {
      if (p.sleepLead)
        scheduled(
          'wind-' + key,
          'Wind down',
          detail,
          at - p.sleepLead * min,
          'Task',
          t.id,
          'Wind down before bedtime',
          at,
        );
      if (p.bedtime)
        scheduled('bed-' + key, 'Bedtime', detail, at, 'Task', t.id, 'Time to sleep', at + 5 * min);
      continue;
    }
    if (p.lead)
      scheduled(
        'lead-' + key,
        'Upcoming session',
        detail,
        at - p.lead * min,
        'Task',
        t.id,
        'A study session starts soon',
        at,
      );
    if (p.sessions) {
      const conflict =
        timer &&
        (timer.mode !== 'focus' ||
          !timer.target ||
          at <= now + Math.max(0, timer.target - elapsed(timer, now)));
      scheduled(
        'start-' + key,
        conflict ? 'Another session is starting' : 'Session starting',
        detail,
        at,
        conflict ? 'Focus' : 'Task',
        t.id,
        conflict ? 'Review a timer conflict' : 'A study session is starting',
        Math.min(end, at + 5 * min),
      );
    }
    if (p.missed && isStudyBlock(t) && end <= now)
      scheduled(
        'missed-' + key,
        'No study time recorded',
        t.title + ' · Reschedule or log time.',
        end,
        'Task',
        t.id,
        undefined,
        end + 12 * 60 * min,
      );
  }
  if (timer && timer.mode !== 'paused') {
    const rest = timer.mode === 'break',
      end = timer.since + (rest ? d.breakMinutes * min : timer.target - timer.spent);
    if (p.timerAlerts && (rest || timer.target > 0))
      scheduled(
        'timer-' + timer.id + '-' + timer.since,
        rest ? 'Break over' : 'Focus target reached',
        timer.title,
        end,
        'Focus',
        undefined,
        rest ? 'Your break has ended' : 'Focus target reached',
      );
    if (!rest && p.stretch) {
      let anchor = timer.since;
      // A pause ends the stretch, even if the accumulated focus total exceeds four hours.
      if (!timer.spent)
        for (const row of d.logs
          .filter((l) => l.ms > 0)
          .sort((a, b) => Number(b.sync?.endedAtMs) - Number(a.sync?.endedAtMs))) {
          const start = Number(row.sync?.startedAtMs),
            stop = Number(row.sync?.endedAtMs);
          if (stop <= anchor && anchor - stop <= 1000 && Math.abs(stop - start - row.ms) < 1000)
            anchor = start;
        }
      scheduled(
        'stretch-' + timer.id + '-' + anchor,
        'Time for a break',
        'Four continuous hours of focus. Stretch and rest your eyes.',
        anchor + 240 * min,
        'Focus',
        undefined,
        'Four hours of study · Take a break',
      );
    }
  }
  for (const e of d.exams) {
    for (const days of [7, 1]) {
      if (days === 7 ? !p.exams : !p.examTomorrow) continue;
      const title = days === 7 ? 'Exam in one week' : 'Exam tomorrow';
      const date = shift(e.date, -days);
      scheduled(
        'exam-' + e.id + '-' + days + '-' + e.date,
        title,
        e.title + ' · ' + e.date,
        stamp(date, e.time || '09:00'),
        'Exam',
        e.id,
        title,
        stamp(shift(date, 1), '00:00'),
      );
    }
  }
  const tasks = d.tasks.filter((t) => !isPlannerBlock(t) && t.date);
  const due = tasks.filter((t) => !t.done && t.date <= day);
  const remaining = blocks.filter(
    (t) =>
      isStudyBlock(t) && t.date === day && stamp(day, t.time) + t.minutes * min > now && !logged.has(t.id),
  );
  const daily = (key: string, title: string, detail: string, page: Route, alert?: string, target?: string) =>
    scheduled(key + '-' + day, title, detail, now, page, target, alert);
  if (p.brief)
    daily(
      'brief',
      'Today’s plan',
      [
        remaining[0] && remaining[0].time + ' ' + remaining[0].title,
        remaining.length + ' sessions left',
        due.length + ' tasks due',
        d.exams.filter((e) => e.date === day).length + ' exams',
      ]
        .filter(Boolean)
        .join(' · '),
      'Today',
      'Today’s study plan is ready',
    );
  if (p.deadlines && due.length)
    daily(
      'tasks',
      'Task deadlines',
      due.filter((t) => t.date === day).length +
        ' due today · ' +
        due.filter((t) => t.date < day).length +
        ' overdue',
      'Tasks',
    );
  const urgent = tasks.filter((t) => !t.done && t.date === tomorrow && t.priority === 'High');
  if (p.priority && urgent.length)
    daily('urgent', 'High priority tomorrow', urgent.map((t) => t.title).join(' · '), 'Tasks');
  if (p.cardsDue) {
    const counts = new Map<string, number>();
    for (const c of d.cards)
      if (c.nextReviewDate ? c.nextReviewDate <= day : c.dueToday)
        counts.set(c.deckId, (counts.get(c.deckId) ?? 0) + 1);
    const decks = d.decks.filter((x) => counts.has(x.id));
    if (decks.length)
      daily(
        'cards',
        'Flashcards due',
        decks.map((x) => x.title + ' (' + counts.get(x.id) + ')').join(' · '),
        'Flashcards',
      );
  }
  if (p.goalProgress) {
    const review = d.goals.filter((g) => {
      const milestones = g.milestones;
      const current = Number(g.sync?.current),
        target = Number(g.sync?.target);
      if (
        g.sync?.completedAt ||
        (target > 0 && current >= target) ||
        (milestones.length && milestones.every((m) => m.done))
      )
        return false;
      if (g.deadline && g.deadline <= day) return true;
      const linked = g.sync?.milestones;
      if (
        Array.isArray(linked) &&
        linked.some(
          (m) => m?.date && m.date <= day && !(milestones.find((x) => x.id === m.id)?.done ?? m.done),
        )
      )
        return true;
      const start = Date.parse(String(g.sync?.createdAt)),
        end = stamp(g.deadline, '23:59');
      const progress =
        target > 0
          ? current / target
          : milestones.filter((m) => m.done).length / Math.max(1, milestones.length);
      return start < now && now < end && (now - start) / (end - start) - progress >= 0.15;
    });
    if (review.length) daily('goals', 'Goals to review', review.map((g) => g.title).join(' · '), 'Goals');
  }
  if (p.revision) {
    const seen = new Set<string>();
    for (const a of d.attempts) {
      if (a.date !== day || seen.has(a.quizId)) continue;
      seen.add(a.quizId);
      const missed = a.questions.find(
        (q, i) => (a.answers[i] ?? '').trim().toLowerCase() !== q.answer.trim().toLowerCase(),
      );
      if (missed && a.score < a.questions.length)
        scheduled('review-' + a.id, 'Review ' + a.title, missed.prompt.slice(0, 160), now, 'Result', a.id);
    }
  }
  if (p.evening) {
    const sleep = blocks.find(
      (t) =>
        isSleep(t) && ((t.date === day && t.time >= '16:00') || (t.date === tomorrow && t.time < '05:00')),
    );
    const review = sleep
      ? Math.min(stamp(sleep.date, sleep.time) - 30 * min, stamp(day, '23:30'))
      : stamp(day, '20:00');
    const sessions = d.tasks.filter((t) => isStudyBlock(t) && t.date === day);
    scheduled(
      'evening-' + day,
      'Evening review',
      sessions.filter((t) => t.done || logged.has(t.id)).length +
        ' of ' +
        sessions.length +
        ' sessions · ' +
        tasks.filter((t) => t.done && t.date === day).length +
        ' tasks finished · ' +
        due.length +
        ' outstanding',
      review,
      'Today',
    );
  }
  if (p.weekly) {
    const sunday = shift(day, (7 - dateAt(day).getDay()) % 7);
    const monday = shift(sunday, -6);
    const planned = d.tasks
      .filter((t) => isStudyBlock(t) && t.date >= monday && t.date <= sunday)
      .reduce((a, b) => a + b.minutes, 0);
    const actual = d.logs.filter((l) => l.date >= monday && l.date <= sunday).reduce((a, b) => a + b.ms, 0);
    scheduled(
      'week-' + sunday,
      'Weekly review',
      (actual / 3600000).toFixed(1) + 'h recorded · ' + (planned / 60).toFixed(1) + 'h planned',
      stamp(sunday, '19:00'),
      'Analytics',
      undefined,
      'Review your week in Analytics',
    );
  }
  if (backupFailed && p.backupAlerts)
    daily(
      'backup',
      'Automatic backup failed',
      'Check storage and try again.',
      'Settings',
      'Automatic backup failed',
      'backup',
    );
  if (update && p.updateAlerts)
    scheduled('update-' + update, 'Android update available', update, now, 'Updates');
  return result.sort((a, b) => a.at - b.at);
}
