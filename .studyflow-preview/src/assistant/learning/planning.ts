import type { PracticeQuiz, StudySession } from '../../types/studyflow';
import { localDay } from '../../domain/dateTime';
import type { PlanCalendarOccupancy } from '../../utils/agendaDate';
export function weaknesses(quizzes: PracticeQuiz[]) {
  const stats = new Map<string, { topic: string; miss: number; total: number }>();
  for (const quiz of quizzes)
    for (const { review } of quiz.attempts ?? []) {
      if (!review) continue;
      for (const q of review.questions) {
        const mark = review.marks[q.id];
        if (!mark) continue;
        const topic = q.topic || quiz.title;
        const row = stats.get(topic) ?? { topic, miss: 0, total: 0 };
        row.total++;
        if (!mark.correct) row.miss++;
        stats.set(topic, row);
      }
    }
  return [...stats.values()]
    .filter((s) => s.miss > 0)
    .sort((a, b) => b.miss / b.total - a.miss / a.total || b.miss - a.miss);
}
type Read = (day: string) => PlanCalendarOccupancy[];
type Block = Omit<StudySession, 'id' | 'linkedTaskId'>;
function shift(day: string, n: number) {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return localDay(d);
}
export function free(row: Block, read: Read, now: Date) {
  const { date, startHour, durationHours } = row;
  const start = new Date(date + 'T00:00:00');
  start.setMinutes(startHour * 60);
  if (start <= now || start.getHours() + start.getMinutes() / 60 !== startHour) return false;
  return [0, 1].every((offset) =>
    read(shift(date, -offset)).every((s) => {
      const h = s.startHour - 24 * offset;
      return startHour >= h + s.durationHours || startHour + durationHours <= h;
    }),
  );
}
export function plan(
  subjectId: string,
  topics: string[],
  hour: number,
  minutes: number,
  read: Read,
  now = new Date(),
) {
  const blocks: Block[] = [];
  const day = localDay(now);
  for (let i = 0; i < 5; i++) {
    const date = shift(day, i);
    const times = Array.from({ length: 53 }, (_, j) => 8 + j / 4).sort(
      (a, b) => Math.abs(a - hour) - Math.abs(b - hour),
    );
    const title =
      ['Recall', 'Worked examples', 'Review', 'Practice', 'Self-test'][i] + ' · ' + topics[i % topics.length];
    const placement: Block = {
      title,
      subjectId,
      date,
      dayIndex: (new Date(date + 'T12:00:00').getDay() + 6) % 7,
      startHour: hour,
      durationHours: minutes / 60,
      blockType: 'study',
      status: 'upcoming',
      countsTowardStudy: true,
    };
    const startHour = times.find((startHour) => free({ ...placement, startHour }, read, now));
    if (startHour !== undefined) blocks.push({ ...placement, startHour });
  }
  return blocks;
}
