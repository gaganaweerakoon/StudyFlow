import type { FocusTimerState, UserPreferences } from '../domain/workspaceTypes';
import type {
  ExamItem,
  FocusHistoryItem,
  NotificationItem,
  StudySession,
  TaskItem,
} from '../types/studyflow';
import { historyRanges, parseWallClockMs } from '../utils/studyRecords';
import { localClock, validZone } from '../study/intervals';
import { calculateStudyAdherence } from '../utils/studyLogic';
import { studyChart } from '../utils/workspaceMetrics';

export const minute = 60_000;
const hours = 60 * minute;
export const defaults = { session: 10, sleep: 30 };
export const quietDefaults = { enabled: false, start: '22:00', end: '07:00' };
export function quietAt(time: string, quiet = quietDefaults) {
  if (!quiet.enabled || quiet.start === quiet.end) return false;
  return quiet.start < quiet.end
    ? time >= quiet.start && time < quiet.end
    : time >= quiet.start || time < quiet.end;
}
export function quietNow(p: UserPreferences, now = Date.now()) {
  if (!p.quietHours?.enabled) return false;
  const zone =
    p.calendarZone && validZone(p.calendarZone)
      ? p.calendarZone
      : Intl.DateTimeFormat().resolvedOptions().timeZone;
  return quietAt(localClock(zone)(now).slice(11, 16), p.quietHours);
}
export function datePlus(day: string, days: number) {
  return new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
}
type Input = {
  preferences: UserPreferences;
  readAgendaDateSessions: (date: string) => StudySession[];
  focusTimer: FocusTimerState;
  focusHistory: FocusHistoryItem[];
  sessions: StudySession[];
  tasks: TaskItem[];
  exams: ExamItem[];
};
export type Reminder = NotificationItem & { due: number; expiresAt: number };
const pad = (n: number) => String(n).padStart(2, '0');
function label(count: number, noun: string) {
  return count + ' ' + noun + (count === 1 ? '' : 's');
}

// Use the same civil date and time zone as Planner, including warnings on the preceding day.
export function schedule(app: Input, now: number, zone: string, horizon = 1) {
  const clock = localClock(zone),
    wall = clock(now),
    today = wall.slice(0, 10);
  const p = app.preferences,
    list: Reminder[] = [];
  const add = (
    key: string,
    title: string,
    detail: string,
    route: NotificationItem['route'],
    due: number,
    expiresAt: number,
    row?: StudySession,
  ) => {
    if (!Number.isFinite(due) || now >= expiresAt) return;
    list.push({
      id: 'pc:' + key,
      title,
      detail,
      route,
      due,
      expiresAt,
      read: false,
      time: clock(due).slice(11, 16),
      ...(row ? { event: { id: row.id, date: row.date } } : {}),
    });
  };
  const remaining: string[] = [];
  for (let i = 0; i <= horizon; i++) {
    const day = datePlus(today, i);
    const rows = app
      .readAgendaDateSessions(day)
      .filter((row) => row.status === 'upcoming' && row.blockType !== 'free')
      .sort((a, b) => a.startHour - b.startHour);
    for (const row of rows) {
      const mins = Math.round(row.startHour * 60);
      const at = pad(Math.floor(mins / 60)) + ':' + pad(mins % 60);
      const start = parseWallClockMs(day, at + ':00', zone);
      const end = start + row.durationHours * hours;
      if (!Number.isFinite(start) || end <= now) continue;
      const sleep = row.blockType === 'sleep';
      if (!sleep && !i) remaining.push(at + ' · ' + row.title);
      const timer = app.focusTimer;
      const engaged = timer.running || !!timer.pausedFocus || timer.elapsedSeconds > 0;
      if ((engaged || timer.startedAtMs != null) && row.id === timer.calendarSessionId) continue;
      const lead = sleep
        ? (p.sleepLeadMinutes ?? defaults.sleep)
        : (p.sessionLeadMinutes ?? defaults.session);
      const key = row.id + ':' + start;
      if (lead > 0 && lead <= 180)
        add(
          'before:' + key,
          sleep ? 'Wind down' : 'Upcoming session',
          row.title + ' · ' + at,
          'planner',
          start - lead * minute,
          start,
          row,
        );
      if (sleep && p.bedtimeAlerts !== false)
        add(
          'bed:' + key,
          'Time to sleep',
          row.title + ' · ' + at,
          'planner',
          start,
          Math.min(end, start + 5 * minute),
          row,
        );
      if (!sleep && p.sessionStartAlerts !== false) {
        const conflict = engaged && start <= now;
        add(
          'start:' + key,
          conflict ? 'Another session is starting' : 'Session starting',
          row.title + ' · ' + at,
          conflict ? 'focus' : 'planner',
          start,
          Math.min(end, start + 3 * minute),
          row,
        );
      }
    }
  }
  const nextMidnight = parseWallClockMs(datePlus(today, 1), '00:00:00', zone);
  if (p.startupBriefing !== false) {
    const tasks = app.tasks.filter((t) => t.dueDate === today && t.status !== 'done').length;
    const exams = app.exams.filter((e) => e.date === today).length;
    add(
      'today:' + today,
      'Today’s plan',
      [
        remaining[0],
        label(remaining.length, 'session') + ' left',
        label(tasks, 'task') + ' due',
        exams ? label(exams, 'exam') : null,
      ]
        .filter(Boolean)
        .join(' · '),
      'dashboard',
      now,
      nextMidnight,
    );
  }
  for (const days of [1, 7]) {
    if (days === 1 ? !p.examTomorrow : !p.examReminders) continue;
    for (const exam of app.exams) {
      const day = datePlus(today, days);
      if (exam.date !== day) continue;
      add(
        'exam:' + exam.id + ':' + today,
        days === 1 ? 'Exam tomorrow' : 'Exam in one week',
        [exam.title, exam.date, exam.time].filter(Boolean).join(' · '),
        'exams',
        now,
        nextMidnight,
      );
    }
  }
  const date = new Date(today + 'T12:00:00');
  if (p.weeklyDigest && date.getDay() === 0 && wall.slice(11, 16) >= '18:00') {
    const stats = calculateStudyAdherence(
      studyChart('weekly', app.sessions, app.focusHistory, {
        date,
        zone,
        creditCompletedBlocks: false,
        precise: true,
      }),
    );
    add(
      'weekly:' + today,
      'Your week in review',
      stats.totalActual.toFixed(1) + 'h logged · ' + stats.totalPlanned.toFixed(1) + 'h planned',
      'analytics',
      now,
      nextMidnight,
    );
  }
  return list.sort((a, b) => a.due - b.due);
}

// Join genuinely adjacent measured spans across back-to-back sessions. Never
// infer study time from planned blocks or bridge a pause in the current run.
export function stretchStart(timer: FocusTimerState, history: FocusHistoryItem[], now: number) {
  if (!timer.running || timer.phase !== 'focus' || timer.mobileRunId || !timer.elapsedSeconds) return;
  const span = timer.activeSpans?.at(-1);
  let start = span?.start ?? timer.phaseStartedAtMs ?? timer.startedAtMs;
  if (start == null) return;
  // Keep the precise recorded anchor stable across timer repaints.
  if (span && (timer.activeSpans!.length > 1 || span.end - span.start < timer.elapsedSeconds * 1000))
    return span.start;
  if (!span) start = Math.max(start, now - timer.elapsedSeconds * 1000);
  // A legacy start/end pair can include unmeasured pauses. Only count it
  // when the recorded duration agrees with the entire interval.
  const verified = history.filter(
    (h) =>
      h.interval ||
      (h.startedAtMs &&
        h.endedAtMs &&
        Math.abs(h.endedAtMs - h.startedAtMs - h.durationMinutes * minute) < 1000),
  );
  for (const prior of verified.flatMap(historyRanges).sort((a, b) => b.end - a.end)) {
    if (prior.end > start) continue;
    if (start - prior.end > 1000) break;
    start = prior.start;
  }
  return start;
}

export function focusAlerts(
  timer: FocusTimerState,
  previous: FocusTimerState | undefined,
  history: FocusHistoryItem[],
  p: UserPreferences,
  now: number,
): NotificationItem[] {
  const list: NotificationItem[] = [];
  const push = (key: string, title: string, detail: string) =>
    list.push({
      id: 'pc:' + key,
      title,
      detail,
      route: 'focus',
      time: '',
      read: false,
      expiresAt: now + 30 * minute,
    });
  if (
    p.focusAlerts !== false &&
    previous?.running &&
    previous.phase === 'break' &&
    timer.phase === 'focus' &&
    previous.secondsLeft > 0 &&
    previous.phaseStartedAtMs != null &&
    now >= previous.phaseStartedAtMs + (previous.phaseBaseSecondsLeft ?? previous.secondsLeft) * 1000
  ) {
    push(
      'resume:' + previous.phaseStartedAtMs,
      'Break over',
      'Open Focus Timer when you’re ready to resume.',
    );
  }
  if (timer.running && timer.phase === 'focus') {
    if (
      p.focusAlerts !== false &&
      timer.mode !== 'Stopwatch' &&
      timer.secondsLeft === 0 &&
      timer.elapsedSeconds >= timer.totalSeconds &&
      timer.startedAtMs != null
    )
      push('overtime:' + timer.startedAtMs, 'Focus target reached', 'Your timer is running in overtime.');
    if (p.stretchAlerts !== false) {
      const start = stretchStart(timer, history, now);
      if (start != null && (timer.activeSpans?.at(-1)?.end ?? now) - start >= 4 * hours)
        push(
          'rest:' + Math.floor(start / 60000),
          'Time for a break',
          'Four hours of continuous study. Take a moment to stretch and rest your eyes.',
        );
    }
  }
  return list;
}
