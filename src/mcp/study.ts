import type { WorkspaceSnapshot as Workspace, StudySession, TaskItem } from '../domain/workspaceTypes';
import { legacyOccurrences } from '../desktop/legacy';
import { focusCredits } from '../utils/focusCredits';
import { localDay } from '../domain/dateTime';
import { gradePracticeTest } from '../utils/studyLogic';
import { reconcileFocusTimer } from '../utils/focusTimerLogic';
import { StudyError } from './errors';
import type { Request } from './contract';

type Args<K extends Request['name']> = Extract<Request, { name: K }>['args'];
export function shift(date: string, n: number) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() + n);
  if (!Number.isFinite(day.getTime()) || day.getUTCFullYear() < 1 || day.getUTCFullYear() > 9999)
    throw new StudyError('Invalid date range.');
  return day.toISOString().slice(0, 10);
}
function days(from: string, through: string) {
  const list: string[] = [];
  if (through < from || Date.parse(through) - Date.parse(from) > 365 * 86400000)
    throw new StudyError('Choose 1–366 days.');
  for (let d = from; ; d = shift(d, 1)) {
    list.push(d);
    if (d === through) return list;
  }
}
export function remaining(r: NonNullable<TaskItem['recording']>, speed = r.speed) {
  return Math.ceil((r.totalSeconds - r.watchedSeconds) / speed / 60) + r.bufferMinutes;
}
function calendar(w: Workspace, dates: string[]) {
  if (!w.legacyArchive) return w.sessions;
  const hidden = new Set([...w.sessions.map((s) => s.id), ...(w.removedOccurrences ?? [])]);
  return [
    ...w.sessions,
    ...legacyOccurrences(w.legacyArchive, [...new Set(dates)]).filter((s) => !hidden.has(s.id)),
  ];
}
const start = (s: StudySession) => Date.parse(s.date) + Math.round(s.startHour * 3600000);
const end = (s: StudySession) => start(s) + Math.round(s.durationHours * 3600000);
const study = (s: StudySession) => s.countsTowardStudy !== false && (!s.blockType || s.blockType === 'study');
export function validateCalendar(before: Workspace, w: Workspace) {
  const changed = w.sessions.filter((s) => {
    const old = before.sessions.find((b) => b.id === s.id);
    return !old || start(old) !== start(s) || end(old) !== end(s);
  });
  const all = calendar(
    w,
    changed.flatMap((s) => [shift(s.date, -1), s.date, shift(s.date, 1)]),
  );
  for (const s of changed) {
    if (end(s) <= start(s)) throw new StudyError('Session duration is too short.');
    const hit = all.find((b) => b.id !== s.id && start(s) < end(b) && start(b) < end(s));
    if (hit) throw new StudyError('Calendar conflict on ' + s.date + ' with ' + hit.id);
  }
}
function blocked(w: Workspace, t: TaskItem) {
  return (t.prerequisiteIds ?? []).filter(
    (id) => !w.tasks.some((dep) => dep.id === id && dep.status === 'done'),
  );
}
function scheduled(w: Workspace, t: TaskItem) {
  return w.sessions.some((s) => s.linkedTaskId === t.id && s.status === 'upcoming');
}
export function inspect(w: Workspace, a: Args<'studyflow_inspect'>) {
  const today = localDay(),
    from = a.from ?? today,
    through = a.through ?? from;
  const matches = (r: { subjectId?: string }) => !a.subjectId || r.subjectId === a.subjectId;
  function page<T>(items: T[]) {
    return { total: items.length, items: items.slice(a.offset, a.offset + 30) };
  }
  if (a.view === 'timer') {
    if (!w.focusClock) return { active: false };
    const {
      running,
      mode,
      phase,
      secondsLeft,
      elapsedSeconds,
      taskTitle,
      taskId,
      subjectId,
      calendarSessionId,
      runId,
    } = reconcileFocusTimer(w.focusClock.timer);
    return {
      running,
      mode,
      phase,
      secondsLeft,
      elapsedSeconds,
      taskTitle,
      taskId,
      subjectId,
      calendarSessionId,
      runId,
    };
  }
  if (a.view === 'backlog')
    return page(
      w.tasks
        .filter(matches)
        .filter((t) => t.status !== 'done')
        .map((t) => ({
          id: t.id,
          title: t.title,
          subjectId: t.subjectId,
          due: t.dueDate,
          priority: t.priority,
          overdue: !!t.dueDate && t.dueDate < today,
          blockedBy: blocked(w, t),
          scheduled: scheduled(w, t),
          minutes: t.recording ? remaining(t.recording) : t.estimatedMinutes,
          recording: t.recording,
        })),
    );
  if (a.view === 'due') {
    const decks = new Set(
      w.decks
        .filter(matches)
        .filter((d) => !a.id || a.id === d.id)
        .map((d) => d.id),
    );
    return page(
      w.flashcards
        .filter((c) => decks.has(c.deckId) && (c.nextReviewDate ? c.nextReviewDate <= through : c.dueToday))
        .sort((x, y) => (x.nextReviewDate ?? '').localeCompare(y.nextReviewDate ?? ''))
        .map(({ id, deckId, front, hint, lapses, nextReviewDate }) => ({
          id,
          deckId,
          front,
          hint,
          lapses,
          nextReviewDate,
        })),
    );
  }
  if (a.view === 'practice') {
    const quizzes = w.quizzes.filter(matches).filter((q) => q.id === a.id);
    if (quizzes.length !== 1) throw new StudyError('Provide one exact quiz ID.');
    return {
      durationMinutes: quizzes[0].durationMinutes,
      ...page(
        quizzes[0].questions.map(({ id, prompt, options, type, topic }) => ({
          id,
          prompt,
          options,
          type,
          topic,
        })),
      ),
    };
  }
  if (a.view === 'mistakes') {
    const mistakes = [];
    for (const quiz of w.quizzes.filter(matches).filter((q) => !a.id || a.id === q.id)) {
      for (const attempt of quiz.attempts ?? []) {
        if (!attempt.review) continue;
        const { questions, answers, marks, objectiveScoring } = attempt.review;
        for (const q of questions) {
          const grade = gradePracticeTest(
            [q],
            answers,
            { [q.id]: marks[q.id]?.correct },
            objectiveScoring ?? 'legacy-review',
          );
          if (!grade.correctCount)
            mistakes.push({
              quizId: quiz.id,
              attemptId: attempt.id,
              at: attempt.at,
              questionId: q.id,
              topic: q.topic,
              prompt: q.prompt,
              answer: answers[q.id],
              expected: q.correctAnswer,
              explanation: q.explanation,
            });
        }
      }
    }
    return page(mistakes);
  }
  const dates = days(from, through);
  const entries = calendar(w, [shift(from, -1), ...dates])
    .filter(matches)
    .filter((s) => end(s) > Date.parse(from) && start(s) < Date.parse(through) + 86400000);
  if (a.view === 'agenda')
    return page(
      entries
        .sort((s, t) => start(s) - start(t))
        .map((s) => ({
          id: s.id,
          title: s.title,
          date: s.date,
          startHour: s.startHour,
          durationHours: s.durationHours,
          subjectId: s.subjectId,
          seriesId: s.seriesId,
          recurring: s.recurring,
          linkedTaskId: s.linkedTaskId,
          status: s.status,
          counts: study(s),
        })),
    );
  const zone = w.preferences.calendarZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const totals = new Map<
    string,
    {
      subjectId: string;
      plannedSeconds: number;
      actualSeconds: number;
      missed: number;
      topics: number;
      completed: number;
      lowConfidence: number;
    }
  >();
  function ensure(subjectId: string) {
    if (!totals.has(subjectId))
      totals.set(subjectId, {
        subjectId,
        plannedSeconds: 0,
        actualSeconds: 0,
        missed: 0,
        topics: 0,
        completed: 0,
        lowConfidence: 0,
      });
    return totals.get(subjectId)!;
  }
  for (const s of w.subjects.filter((s) => !a.subjectId || s.id === a.subjectId)) {
    const stats = ensure(s.id);
    const topics = s.chapters
      .filter((c) => !c.archived && !s.units?.find((u) => u.id === c.unitId)?.archived)
      .flatMap((c) => c.topics);
    stats.topics = topics.length;
    stats.completed = topics.filter((t) => t.completed).length;
    stats.lowConfidence = topics.filter((t) => t.confidence <= 2).length;
  }
  for (const s of entries.filter(study)) {
    const stats = ensure(s.subjectId);
    stats.plannedSeconds +=
      (Math.min(end(s), Date.parse(through) + 86400000) - Math.max(start(s), Date.parse(from))) / 1000;
    if (s.status === 'missed' && s.date >= from) stats.missed++;
  }
  for (const log of w.focusHistory.filter(matches))
    for (const credit of focusCredits(log, zone)) {
      if (credit.day >= from && credit.day <= through) ensure(log.subjectId).actualSeconds += credit.seconds;
    }
  return {
    from,
    through,
    zone,
    coverage: 'Current syllabus. Time totals are for the requested dates.',
    ...page([...totals.values()]),
  };
}

// Place whole tasks deterministically. The student chooses priority by input order.
// Every existing block stays fixed. The result is a candidate for a version-checked batch.
export function plan(w: Workspace, a: Args<'studyflow_plan'>) {
  const dates = days(a.from, a.through);
  if (a.endHour <= a.startHour || a.taskIds.length + a.missedIds.length > 100)
    throw new StudyError('Check daily window and 100-item limit.');
  const blocks = [...calendar(w, [shift(a.from, -1), ...dates, shift(a.through, 1)])];
  const jobs: { task?: TaskItem; title: string; minutes: number; subjectId: string; sourceId: string }[] = [];
  const seen = new Set<string>();
  for (const [kind, ids] of [
    ['task', a.taskIds],
    ['missed', a.missedIds],
  ] as const)
    for (const id of ids) {
      const s =
        kind === 'missed'
          ? w.sessions.find((s) => s.id === id && s.status === 'missed' && study(s))
          : undefined;
      const taskId = kind === 'task' ? id : s?.linkedTaskId;
      const task = w.tasks.find((t) => t.id === taskId);
      if ((kind === 'missed' && !s) || (taskId && !task) || task?.status === 'done' || seen.has(taskId ?? id))
        throw new StudyError('Missing, completed or duplicate work item.');
      seen.add(taskId ?? id);
      jobs.push({
        sourceId: id,
        task,
        subjectId: task?.subjectId ?? s!.subjectId,
        title: task?.title ?? s!.title,
        minutes: task?.recording
          ? remaining(task.recording, a.speed)
          : s
            ? Math.ceil(s.durationHours * 60)
            : task!.estimatedMinutes,
      });
    }
  const changes = [],
    unscheduled = [];
  const finish = new Map<string, number>();
  for (const job of jobs) {
    const { task, minutes, sourceId } = job;
    const reason =
      task && scheduled(w, task)
        ? 'already scheduled'
        : !minutes
          ? 'no remaining minutes'
          : task && blocked(w, task).some((id) => !finish.has(id))
            ? 'prerequisite missing or later in input'
            : undefined;
    if (reason) {
      unscheduled.push({ sourceId, reason, minutes });
      continue;
    }
    const earliest = Math.max(0, ...(task ? blocked(w, task).map((id) => finish.get(id)!) : []));
    let placed = false;
    for (const date of dates) {
      if (task?.dueDate && date > task.dueDate) break;
      const midnight = Date.parse(date);
      const used = blocks
        .filter(study)
        .reduce(
          (sum, b) => sum + Math.max(0, Math.min(end(b), midnight + 86400000) - Math.max(start(b), midnight)),
          0,
        );
      if (used + minutes * 60000 > a.dailyMinutes * 60000) continue;
      let at = Math.max(midnight + a.startHour * 3600000, earliest);
      const gap = a.breakMinutes * 60000;
      for (const b of [...blocks].sort((x, y) => start(x) - start(y))) {
        if (at + minutes * 60000 + gap <= start(b)) break;
        at = Math.max(at, end(b) + gap);
      }
      if (at + minutes * 60000 > midnight + a.endHour * 3600000) continue;
      const values = {
        date,
        title: job.title,
        subjectId: job.subjectId,
        linkedTaskId: task?.id,
        startHour: (at - midnight) / 3600000,
        durationHours: minutes / 60,
      };
      changes.push({ collection: 'sessions', values });
      blocks.push({
        ...values,
        id: crypto.randomUUID(),
        status: 'upcoming',
        dayIndex: (new Date(date).getUTCDay() + 6) % 7,
      });
      finish.set(task?.id ?? sourceId, at + minutes * 60000);
      placed = true;
      break;
    }
    if (!placed)
      unscheduled.push({ sourceId, minutes, reason: 'No whole slot within daily limit and deadline' });
  }
  return {
    changes,
    unscheduled,
    unscheduledMinutes: unscheduled.reduce((n, s) => n + s.minutes, 0),
    strategy: 'Whole tasks in input order, first available slot. Not an optimality guarantee.',
  };
}
