import type { useApp } from '../../context/AppContext';
import { validDay, localClock, validZone } from '../../study/intervals.ts';
import { kind, study } from '../recovery/lessons.ts';
import { boundary, type Calendar, type Window } from './calendar.ts';

type App = Partial<Pick<ReturnType<typeof useApp>, 'focusHistory'>> &
  Pick<
    ReturnType<typeof useApp>,
    | 'subjects'
    | 'tasks'
    | 'savedSessions'
    | 'goals'
    | 'exams'
    | 'focusTimer'
    | 'readAgendaDateSessions'
    | 'readPlanCalendarOccupancy'
    | 'getTaskWorkspaceEpoch'
  >;
export type Choice = {
  id: string;
  minutes?: number;
  kind: 'recording' | 'review' | 'task';
  cutoff?: string;
  access: boolean;
  release?: string;
};
export const shift = (d: string, n: number) =>
  new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10);
// The caller supplies only authorized rows. Omit history when it is excluded.
// A local workspace epoch catches profile switches, not calendar edits.
// Re-read the actual rows and host revision before reviewing any future mutation.
export function readCalendar(
  app: App,
  zone: string,
  now: number,
  days: number,
  windows: Window[],
  choices: Choice[],
  noPractice: boolean,
  caps: Calendar['caps'],
): Calendar {
  const epoch = app.getTaskWorkspaceEpoch();
  if (epoch === undefined || !validZone(zone) || !Number.isInteger(days) || days < 1 || days > 90)
    throw Error('Check workspace, zone and date range.');
  const clock = localClock(zone),
    wall = clock(now),
    today = wall.slice(0, 10),
    horizon = shift(today, days - 1);
  const fixed: Calendar['fixed'] = [];
  const linked = new Set<string>();
  if (new Set(app.tasks.map((t) => t.id)).size !== app.tasks.length) throw Error('Check duplicate task IDs.');
  const verifiedSubjects = new Set<string>();
  for (const item of app.focusHistory ?? []) {
    const end = item.endedAtMs ?? Date.parse(item.completedAt);
    if (item.subjectId && item.durationMinutes > 0 && end <= now && clock(end - 1).slice(0, 10) === today)
      verifiedSubjects.add(item.subjectId);
  }
  const byTask = new Map(app.tasks.map((t) => [t.id, t]));
  const done = new Set(app.tasks.filter((t) => t.status === 'done').map((t) => t.id));
  for (const row of app.savedSessions)
    if (row.linkedTaskId) {
      const target = byTask.get(row.linkedTaskId);
      if (!target) continue;
      if (target.subjectId !== row.subjectId) throw Error('Check calendar link for ' + target.title + '.');
      if (row.status === 'completed') done.add(row.linkedTaskId);
      else if (row.status === 'upcoming') linked.add(row.linkedTaskId);
    }
  for (let n = -1; n < days; n++) {
    const date = shift(today, n);
    const agenda = app.readAgendaDateSessions(date);
    const busy = app.readPlanCalendarOccupancy(date);
    const key = (b: (typeof busy)[number]) => JSON.stringify([b.date, b.startHour, b.durationHours]);
    if (JSON.stringify(agenda.map(key).sort()) !== JSON.stringify(busy.map(key).sort()))
      throw Error('Check conflicting calendar entries on ' + date + '.');
    for (const row of agenda) {
      const start = Math.floor(row.startHour * 60 + 1e-8);
      const end = Math.ceil((row.startHour + row.durationHours) * 60 - 1e-8);
      if (row.date !== date || !(row.durationHours > 0)) throw Error('Check calendar times.');
      if (row.linkedTaskId && row.status !== 'missed') linked.add(row.linkedTaskId);
      const learning = study(row) && row.status !== 'missed';
      if (learning && !row.subjectId) throw Error('Confirm the subject of ' + row.title + '.');
      fixed.push({
        id: row.id,
        date,
        start,
        end,
        subject: learning ? row.subjectId : undefined,
        kind: learning ? kind(row) : row.blockType,
      });
    }
  }
  const timer = app.focusTimer;
  if (timer.running) {
    if (timer.mode === 'Stopwatch' || !Number.isFinite(timer.secondsLeft) || timer.secondsLeft <= 0)
      throw Error('Finish the active timer or confirm its end time before planning.');
    const start = Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
    fixed.push({
      id: 'active-timer',
      date: today,
      start,
      end: start + Math.ceil((Number(wall.slice(17, 19)) + timer.secondsLeft) / 60),
      subject: timer.phase === 'focus' ? timer.subjectId : undefined,
    });
    if (timer.taskId) linked.add(timer.taskId);
  }
  for (const exam of app.exams) {
    if (!validDay(exam.date)) throw Error('Check the exam date.');
    if (exam.date < today || exam.date > horizon) continue;
    // Exam duration isn't part of ExamItem. Protect the remainder until it is known.
    const start = /^([01]\d|2[0-3]):[0-5]\d$/.test(exam.time)
      ? +exam.time.slice(0, 2) * 60 + +exam.time.slice(3)
      : 0;
    fixed.push({ id: 'exam:' + exam.id, date: exam.date, start, end: 1440, subject: exam.subjectId });
  }
  const work: Calendar['work'] = [];
  for (const c of choices) {
    if (noPractice && c.kind === 'review') continue;
    const task = byTask.get(c.id);
    if (!task || !app.subjects.some((s) => !s.archived && s.id === task.subjectId))
      throw Error('Check the selected task and subject.');
    if (done.has(task.id)) continue;
    if (task.lessonSessionId) {
      const rows = app.savedSessions.filter((r) => r.id === task.lessonSessionId);
      if (rows.length !== 1 || rows[0].subjectId !== task.subjectId)
        throw Error('Check lesson link for ' + task.title + '.');
      if (rows[0].status === 'completed') {
        done.add(task.id);
        continue;
      }
      if (rows[0].status !== 'missed') linked.add(task.id);
    }
    if (linked.has(task.id))
      throw Error(task.title + ' is already linked to a session. Check Planner first.');
    const deadlines = [task.dueDate, c.cutoff];
    for (const goal of app.goals)
      for (const m of goal.milestones)
        if (m.taskId === task.id) {
          if (m.done) throw Error('Check completed milestone for ' + task.title + '.');
          deadlines.push(goal.deadline, m.date);
        }
    const limits = deadlines
      .filter((d): d is string => !!d)
      .map((value) => ({ value, end: boundary(value, true) }))
      .sort((a, b) => a.end - b.end);
    const r = task.recording;
    const reserved = r ? Math.ceil(r.totalSeconds / 60) + Math.max(0, Math.ceil(r.bufferMinutes)) : 0;
    if (
      r &&
      (c.kind !== 'recording' || !Number.isFinite(reserved) || (c.minutes != null && c.minutes < reserved))
    )
      throw Error('Reserve the full recording and buffer for ' + task.title + '.');
    const estimate = c.minutes == null && task.estimatedMinutes > 0;
    work.push({
      id: c.id,
      subject: task.subjectId,
      kind: c.kind,
      minutes: estimate ? task.estimatedMinutes : c.minutes,
      estimate,
      release: c.release,
      available: c.kind !== 'recording' || c.access ? true : undefined,
      requires: task.prerequisiteIds ?? [],
      deadline: limits[0]?.value,
      priority: task.priority === 'high' ? 2 : task.priority === 'medium' ? 1 : 0,
    });
  }
  if (epoch !== app.getTaskWorkspaceEpoch()) throw Error('Workspace changed. Reopen the planner.');
  return structuredClone({
    zone,
    now: new Date(now).toISOString(),
    horizon,
    windows,
    fixed,
    work,
    caps,
    noPractice,
    revision: String(epoch),
    verifiedSubjects: [...verifiedSubjects].sort(),
    history: [...done].map((id) => ({ id })),
  });
}
