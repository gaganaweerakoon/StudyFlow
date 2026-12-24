import { examSubjectIds } from './examSubjects';
import { isStudyBlock, shift, type Data } from './model';

export function analyticsStats(data: Data, end: string, days: number, subject: string) {
  const start = shift(end, 1 - days);
  const previousStart = shift(start, -days);
  const includes = (date: string) => date >= start && date <= end;
  const matches = (id: string) => !subject || id === subject;
  const bars = Array.from({ length: days }, (_, i) => ({
    date: shift(start, i),
    ms: 0,
    entries: [] as Data['logs'],
  }));
  const byDay = new Map(bars.map((b) => [b.date, b]));
  const totals = new Map<string, number>();
  let total = 0,
    previous = 0,
    sessions = 0;
  for (const log of data.logs) {
    if (!matches(log.subject)) continue;
    const bar = byDay.get(log.date);
    if (!bar) {
      if (log.date >= previousStart && log.date < start) previous += log.ms;
      continue;
    }
    sessions++;
    total += log.ms;
    bar.ms += log.ms;
    bar.entries.push(log);
    totals.set(log.subject, (totals.get(log.subject) ?? 0) + log.ms);
  }
  const planned = data.tasks.reduce(
    (sum, t) =>
      isStudyBlock(t) && includes(t.date) && matches(t.subject) ? sum + t.minutes * 60000 : sum,
    0,
  );
  const results = [
    ...data.attempts
      .filter((a) => includes(a.date) && matches(a.subject))
      .map((a) => ({
        key: 'test:' + a.id,
        title: a.title,
        date: a.date,
        kind: 'Practice',
        score: a.score + '/' + a.questions.length,
      })),
    ...data.exams
      .filter(
        (e) => e.grade && includes(e.date) && (!subject || examSubjectIds(e).includes(subject)),
      )
      .map((e) => ({
        key: 'exam:' + e.id,
        title: e.title,
        date: e.date,
        kind: 'Exam',
        score: e.grade,
      })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const subjects = Array.from(totals, ([id, ms]) => ({
    id,
    ms,
    subject: data.subjects.find((s) => s.id === id),
  }))
    .filter((s) => s.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  return {
    start,
    total,
    previous,
    planned,
    sessions,
    results,
    subjects,
    bars,
    active: bars.filter((b) => b.ms > 0).length,
    peak: bars.reduce((best, b) => (b.ms >= best.ms ? b : best)),
  };
}

export type Stats = ReturnType<typeof analyticsStats>;
