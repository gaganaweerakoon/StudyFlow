import { requestClock, validTimeZone } from '../../src/domain/dateTime';
import { focusCredits } from '../../src/utils/focusCredits';
import { activeIntervals } from '../../src/study/intervals';
import { isChapterArchived } from '../../src/utils/syllabusHierarchy';
import type { Subject, FocusHistoryItem, TaskItem, StudySession } from '../../src/types/studyflow';
import { valid } from '../tools.mjs';

type Data = {
  subjects: Subject[];
  tasks?: TaskItem[];
  sessions?: StudySession[];
  history?: FocusHistoryItem[];
  timezone: string;
};

export function project(name: string, args: Record<string, string>, data: Data) {
  if (!valid(name, args)) throw Error('Invalid StudyFlow request.');
  const zone = validTimeZone(data.timezone) ? data.timezone : 'Asia/Colombo';
  const today = requestClock(zone).date;
  const subjects = data.subjects.filter(
    (s) =>
      !s.archived &&
      (!args.subject ||
        s.name.trim().normalize().toLowerCase() === args.subject.trim().normalize().toLowerCase()),
  );
  if (args.subject && subjects.length !== 1)
    throw Error('Choose a unique active subject from study_overview.');
  const selected = new Map(subjects.map((s) => [s.id, s.name]));
  const rows = (values: unknown[]) => ({
    today,
    timezone: zone,
    rows: values.slice(0, 100),
    truncated: values.length > 100,
  });
  switch (name) {
    case 'study_overview':
      return rows(
        subjects.map((s) => {
          const topics = s.chapters.filter((c) => !isChapterArchived(s, c)).flatMap((c) => c.topics);
          return {
            subject: s.name,
            nextExam: s.nextExamDate,
            topics: topics.length,
            completed: topics.filter((t) => t.completed).length,
          };
        }),
      );
    case 'study_tasks':
      return rows(
        data
          .tasks!.filter((t) => selected.has(t.subjectId) && t.status !== 'done')
          .sort((a, b) => (a.dueDate || 'z').localeCompare(b.dueDate || 'z'))
          .map((t) => ({
            subject: selected.get(t.subjectId),
            title: t.title,
            due: t.dueDate,
            priority: t.priority,
          })),
      );
    case 'study_agenda':
      return rows(
        data
          .sessions!.filter((s) => selected.has(s.subjectId) && (!s.blockType || s.blockType === 'study'))
          .map((s) => ({
            subject: selected.get(s.subjectId),
            date: args.date || today,
            title: s.title,
            startHour: s.startHour,
            durationHours: s.durationHours,
            status: s.status,
          })),
      );
    case 'study_focus': {
      if (args.to < args.from || Date.parse(args.to) - Date.parse(args.from) > 365 * 86400000)
        throw Error('Use an inclusive range of 1 to 366 days.');
      const seen = new Set<string>();
      const seconds = new Map<string, number>();
      for (const row of data.history!) {
        if (
          !selected.has(row.subjectId) ||
          seen.has(row.id) ||
          (row.endedAtMs ?? 0) > Date.now() ||
          (row.interval && (row.interval.subjectId !== row.subjectId || !activeIntervals(row.interval)))
        )
          continue;
        seen.add(row.id);
        for (const credit of focusCredits(row, zone)) {
          if (credit.day >= args.from && credit.day <= args.to && credit.day <= today)
            seconds.set(row.subjectId, (seconds.get(row.subjectId) ?? 0) + credit.seconds);
        }
      }
      return rows(
        subjects.map((s) => ({ subject: s.name, minutes: Math.floor((seconds.get(s.id) ?? 0) / 60) })),
      );
    }
    case 'create_note':
      return {
        subjectId: subjects[0].id,
        subjectName: subjects[0].name,
        title: args.title.trim(),
        content: args.content.trim(),
      };
    default:
      throw Error('Unknown operation.');
  }
}
