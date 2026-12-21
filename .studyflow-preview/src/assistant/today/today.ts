import type { FocusHistoryItem, StudySession, Subject, TaskItem } from '../../types/studyflow';
import { requestClock, validTimeZone } from '../../domain/dateTime';
import { plannedBlocksForDay } from '../../utils/workspaceMetrics';
import { focusCredits } from '../../utils/focusCredits';
import { activeIntervals } from '../../study/intervals';

export type TodayIntent = 'now' | 'next' | 'left';

export function todayIntent(input: string): TodayIntent | null {
  const question = input.trim().toLowerCase().replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ').replace(/[?!.]+$/, '').replace(/^(?:please |can you |could you )/,'').trim();
  if (/^(?:what (?:should|can|do) i (?:study|revise|review|work on|focus on)|where (?:should|do) i (?:start|begin)) (?:today|(?:right )?now)$/.test(question) ||
      /^(?:අද (?:මම )?මොන(?:ව|වා)ද (?:පාඩම් කරන්නෙ|පාඩම් කරන්නේ|ඉගෙන ගන්නේ)|ada (?:study|padam) (?:karanne|karanna) (?:mokakda|monawada))$/u.test(question)) return 'now';
  if (/^(?:(?:what|when)(?:'s| is) (?:my |the )?)?next (?:session|class|lesson|block)(?: today)?$|^what comes next today$/.test(question)) return 'next';
  if (/^(?:what (?:remains|do i have left)|any more (?:classes|sessions|lessons)) (?:for )?today$/.test(question)) return 'left';
  if (/^(?:\/?today|what should i study (?:right )?now)$/.test(question)) return 'now';
  if (/^what(?:'s|s| is) next(?: today)?$/.test(question)) return 'next';
  if (/^what(?:'s|s| is) left (?:for )?today$/.test(question)) return 'left';
  return null;
}

// Read only the linked task. Legacy imports store lesson_url on its own line.
// Prefer an explicitly labelled recording over other resources. Never guess
// between competing links or repair malformed URLs into usable destinations.
export function recordingLink(description: string): string | null {
  const lines = description.split(/\r?\n/).map(line => line.trim());
  const labelled = (pattern: RegExp) => lines.flatMap(line => {
    const match = pattern.exec(line);
    return match ? [match[1]] : [];
  });
  const recordings = labelled(/^(?:saved )?(?:recording|video|replay|lesson)(?: (?:link|url))?\s*:\s*(\S+)/i);
  const resources = labelled(/^(?:resource|link|url)\s*:\s*(\S+)/i);
  const candidates = recordings.length ? recordings : resources.length ? resources :
    lines.filter(line => /^https?:\/\/\S+$/i.test(line));
  const [raw] = candidates;
  if (!raw || new Set(candidates).size !== 1 || !/^https:\/\/[^/?#]/i.test(raw) ||
      /[\\<>"\p{Cc}\p{Cf}]/u.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

type Workspace = {
  readAgendaDateSessions: (date: string) => StudySession[];
  tasks: readonly TaskItem[];
  subjects: readonly Subject[];
  focusHistory: readonly FocusHistoryItem[];
};

function verifiedMinutes(history: readonly FocusHistoryItem[], date: string, zone: string, now: number) {
  const seen = new Set<string>();
  let seconds = 0;
  for (const log of history) {
    if (seen.has(log.id) || typeof log.completedAt !== 'string' || (log.endedAtMs ?? 0) > now) continue;
    if (log.interval && (log.interval.subjectId !== log.subjectId || !activeIntervals(log.interval, now))) continue;
    seen.add(log.id);
    for (const credit of focusCredits(log, zone)) {
      if (credit.day === date) seconds += credit.seconds;
    }
  }
  return Math.floor(seconds / 60);
}

const time = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':');

const wake = 5 * 60;
const free = 21 * 60 + 30;
const bedtime = 23 * 60;

export function readToday(app: Workspace, timezone?: string, now = new Date()) {
  const zone = validTimeZone(timezone) ? timezone : 'Asia/Colombo';
  const clock = requestClock(zone, now);
  const [hour, minute] = clock.time.split(':').map(Number);
  const at = hour * 60 + minute;
  const rest = at >= bedtime || at < wake ? 'Sleep · 23:00–05:00'
    : at >= free ? 'Free time · 21:30–23:00' : null;

  const tasks = new Map<string, TaskItem | null>();
  for (const task of app.tasks) tasks.set(task.id, tasks.has(task.id) ? null : task);
  const subjects = new Map(app.subjects.map(subject => [subject.id, subject.name]));

  const blocks = plannedBlocksForDay(app.readAgendaDateSessions(clock.date), clock.date);
  const plan = blocks.flatMap(({ session, from, to }) => {
    const start = Math.max(wake, Math.round(from * 60));
    const end = Math.min(free, Math.round(to * 60));
    if (!(start < end)) return [];
    const linked = session.linkedTaskId && !session.recurring ? tasks.get(session.linkedTaskId) : null;
    const task = linked && linked.subjectId === session.subjectId ? linked : null;
    const description = typeof task?.description === 'string' ? task.description : '';
    const url = recordingLink(description);
    const notes = session.notes ?? '';
    const recorded = /\b(?:recordings?|recorded|replay|catch[- ]?up)\b/i;
    const live = !recorded.test(session.title) && (/\blive\b/i.test(session.title) ||
      /^(?:provisional\s+)?live (?:class|session|lesson|lecture)\b/im.test(notes));
    const unfinished = task && task.status !== 'done' && !live &&
      (url || recorded.test([session.title, task.title, description, notes].join(' '))) ? task.id : null;
    const chapter = /^(?:chapter|unit)\s*:[ \t]*(.+)$/im.exec(description + '\n' + notes)?.[1]?.trim();
    return [{
      id: session.id, title: session.title, start, end, live, chapter, url, unfinished,
      subject: subjects.get(session.subjectId) || 'No subject',
      task: task?.title, range: time(start) + '–' + time(end),
      pending: session.status === 'upcoming' && task?.status !== 'done',
    }];
  });

  const remaining = plan.filter(row => row.pending && at < row.end);
  const current = remaining.filter(row => row.start <= at).sort((a, b) =>
    Number(b.live) - Number(a.live) || b.start - a.start || a.id.localeCompare(b.id));
  const upcoming = remaining.filter(row => row.start > at).sort((a, b) =>
    a.start - b.start || Number(b.live) - Number(a.live) || a.id.localeCompare(b.id));
  // A passed time slot is not proof the linked recording was watched.
  const incomplete = new Map(plan.flatMap(row => row.unfinished ? [[row.unfinished, row] as const] : []));
  const scheduled = new Set(remaining.map(row => row.unfinished));
  const unscheduled = [...incomplete.values()].filter(row => !scheduled.has(row.unfinished));
  // A gap in the calendar is not evidence that every assignment is done.
  const due = [...tasks.values()].filter((task): task is TaskItem => !!task && task.status !== 'done' &&
    /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate) && task.dueDate <= clock.date &&
    (!task.subjectId || app.subjects.some(s => s.id === task.subjectId && !s.archived)))
    .sort((a,b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title))
    .slice(0,3).map(task => ({ id:task.id, title:task.title, subject:subjects.get(task.subjectId), due:task.dueDate,
      next:task.subtasks?.find(item => !item.done)?.title }));
  return {
    due, unscheduled, zone, date: clock.date, time: clock.time, rest, current, upcoming,
    planned: plan.length, incomplete: incomplete.size,
    focus: verifiedMinutes(app.focusHistory, clock.date, zone, now.getTime()),
  };
}
