import type { useApp } from '../context/AppContext';
import type { NotificationItem, PracticeAttempt, StudySession } from '../types/studyflow';
import { isPlannedStudyBlock } from '../domain/plannerTaskGoalLinks';
import { isAgendaDate } from '../utils/agendaDate';
import { isGoalCompleted, parseGoalDeadlineIso } from '../utils/goalFilters';
import { localClock } from '../study/intervals';
import { parseWallClockMs } from '../utils/studyRecords';
import { datePlus, minute } from './schedule';

type Workspace = Pick<
  ReturnType<typeof useApp>,
  | 'preferences'
  | 'readAgendaDateSessions'
  | 'tasks'
  | 'flashcards'
  | 'decks'
  | 'goals'
  | 'quizzes'
  | 'focusHistory'
  | 'focusTimer'
  | 'cabinet'
  | 'demo'
>;
type Activity = NotificationItem & { inboxOnly: true };

export function backupFailure(day: string): NotificationItem {
  return {
    id: 'pc:backup:' + day,
    title: 'Automatic backup failed',
    detail: 'Open Data & Backup to check storage and try again.',
    route: 'settings',
    read: false,
    time: '',
  };
}

function blockStart(row: StudySession, zone: string) {
  const mins = Math.round(row.startHour * 60);
  const time = [Math.floor(mins / 60), mins % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return parseWallClockMs(row.date, time + ':00', zone);
}

function weakestTopic(attempt: PracticeAttempt) {
  if (!Array.isArray(attempt.review?.questions) || !attempt.review.marks) return;
  const { questions, marks } = attempt.review;
  const missed = new Map<string, number>();
  for (const question of questions) {
    const topic = question.topic?.trim();
    if (topic && marks[question.id]?.correct === false) missed.set(topic, (missed.get(topic) ?? 0) + 1);
  }
  return [...missed].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function activity(app: Workspace, now: number, zone: string, version?: string): Activity[] {
  const clock = localClock(zone);
  const today = clock(now).slice(0, 10);
  const tomorrow = datePlus(today, 1);
  const p = app.preferences;
  const list: Activity[] = [];
  function add(
    key: string,
    title: string,
    detail: string,
    route: NotificationItem['route'],
    row?: StudySession,
  ) {
    list.push({
      id: 'pc:' + key,
      title,
      detail,
      route,
      time: '',
      read: false,
      inboxOnly: true,
      ...(row ? { event: { id: row.id, date: row.date } } : {}),
    });
  }
  const open = app.tasks.filter((t) => t.status !== 'done' && isAgendaDate(t.dueDate));
  const due = open.filter((t) => t.dueDate === today).length;
  const overdue = open.filter((t) => t.dueDate < today).length;
  if (p.taskAlerts !== false && due + overdue)
    add('tasks:' + today, 'Task deadlines', due + ' due today · ' + overdue + ' overdue', 'tasks');
  if (p.priorityAlerts) {
    const urgent = open.filter((t) => t.priority === 'high' && t.dueDate === tomorrow);
    if (urgent.length)
      add(
        'priority:' + today,
        'High priority tomorrow',
        urgent[0].title + (urgent.length > 1 ? ' and ' + (urgent.length - 1) + ' more' : ''),
        'tasks',
      );
  }
  const rows = app.readAgendaDateSessions(today);
  const linked = new Set(
    app.focusHistory.filter((h) => h.durationMinutes > 0).map((h) => h.calendarSessionId),
  );
  const timer = app.focusTimer;
  if (timer.running || timer.startedAtMs || timer.elapsedSeconds || timer.pausedFocus)
    linked.add(timer.calendarSessionId);
  if (p.missedAlerts !== false) {
    for (const row of [...app.readAgendaDateSessions(datePlus(today, -1)), ...rows]) {
      if (
        !isPlannedStudyBlock(row) ||
        row.status === 'completed' ||
        linked.has(row.id) ||
        !(row.durationHours > 0)
      )
        continue;
      const end = blockStart(row, zone) + row.durationHours * 60 * minute;
      if (end <= now && now < end + 12 * 60 * minute)
        add(
          'missed:' + row.id + ':' + end,
          'No study time recorded',
          row.title + ' · Reschedule or log time in Planner.',
          'planner',
          row,
        );
    }
  }
  if (p.cardAlerts !== false) {
    const counts = new Map<string, number>();
    for (const card of app.flashcards) {
      if (card.nextReviewDate ? card.nextReviewDate <= today : card.dueToday)
        counts.set(card.deckId, (counts.get(card.deckId) ?? 0) + 1);
    }
    const decks = app.decks.filter((d) => counts.has(d.id));
    if (decks.length)
      add(
        'cards:' + today,
        'Flashcards due',
        decks.map((d) => d.title + ' (' + counts.get(d.id) + ')').join(' · '),
        'flashcards',
      );
  }
  if (p.goalAlerts !== false) {
    const tasks = new Map(app.tasks.map((t) => [t.id, t]));
    const behind = app.goals.filter((g) => {
      if (isGoalCompleted(g)) return false;
      if (
        g.milestones?.some((m) => {
          const linkedTask = m.taskId && tasks.get(m.taskId);
          const date = parseGoalDeadlineIso(m.date, today);
          return date && date <= today && !(linkedTask ? linkedTask.status === 'done' : m.done);
        })
      )
        return true;
      const deadline = parseGoalDeadlineIso(g.deadline, today);
      if (!deadline) return false;
      if (deadline <= today) return true;
      const start = g.createdAt ? Date.parse(g.createdAt) : NaN;
      const end = parseWallClockMs(datePlus(deadline, 1), '00:00:00', zone);
      return (
        g.target > 0 &&
        start < now &&
        now < end &&
        (now - start) / (end - start) - g.current / g.target >= 0.15
      );
    });
    if (behind.length)
      add('goals:' + today, 'Goals to review', behind.map((g) => g.title).join(' · '), 'goals');
  }
  if (p.revisionAlerts !== false) {
    for (const quiz of app.quizzes) {
      const attempt = quiz.attempts?.at(-1);
      if (!attempt) continue;
      const at = Date.parse(attempt.at);
      if (!Number.isFinite(at) || at > now || clock(at).slice(0, 10) !== today) continue;
      const topic = weakestTopic(attempt);
      if (topic)
        add(
          'revision:' + quiz.id + ':' + (attempt.id || at),
          'Review ' + topic,
          'Revisit missed questions in ' + quiz.title + '.',
          'practice',
        );
    }
  }
  if (p.eveningAlerts !== false) {
    // Treat a sleep block just after midnight as the previous evening's bedtime.
    const bedtime = [...rows, ...app.readAgendaDateSessions(tomorrow)]
      .filter(
        (r) =>
          r.blockType === 'sleep' &&
          r.status === 'upcoming' &&
          (r.date === today ? r.startHour >= 16 : r.startHour < 5),
      )
      .map((r) => blockStart(r, zone))
      .filter(Number.isFinite)
      .sort((a, b) => a - b)[0];
    const review = bedtime
      ? Math.min(bedtime - 30 * minute, parseWallClockMs(today, '23:30:00', zone))
      : parseWallClockMs(today, '20:00:00', zone);
    if (now >= review && (!bedtime || now < bedtime)) {
      const blocks = rows.filter(isPlannedStudyBlock);
      const completed = blocks.filter(
        (r) =>
          r.status === 'completed' ||
          app.focusHistory.some((h) => h.durationMinutes > 0 && h.calendarSessionId === r.id),
      ).length;
      const finished = app.tasks.filter((t) => t.dueDate === today && t.status === 'done').length;
      add(
        'evening:' + today,
        'Evening review',
        completed +
          ' of ' +
          blocks.length +
          ' sessions recorded · ' +
          finished +
          ' tasks done · ' +
          (due + overdue) +
          ' outstanding',
        'dashboard',
      );
    }
  }
  if (version && p.updateAlerts !== false)
    add(
      'update:' + version,
      'StudyFlow ' + version + ' is available',
      'Review the Windows release in Updates & About.',
      'settings',
    );
  if (p.awardAlerts !== false && !app.demo && app.cabinet) {
    for (const award of app.cabinet.pending) {
      const grant = app.cabinet.earned.get(award.reward);
      if (grant && !grant.historical)
        add(
          'award:' + award.reward,
          'Achievement earned',
          award.name + ' · ' + award.tierName,
          'achievements',
        );
    }
  }
  return list;
}
