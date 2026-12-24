import type { Data } from './model';

export type Exam = Data['exams'][number];
type Subjects = Data['subjects'];

// Single-subject records retain their original wire format. The extension
// carries the whole ordered selection, including the legacy primary subject.
export function examSubjectIds(exam: Exam): string[] {
  const ids = exam.sync?.subjectIds;
  const extra = Array.isArray(ids)
    ? ids.filter((v): v is string => typeof v === 'string' && !!v)
    : [];
  return [...new Set([exam.subject, ...extra].filter(Boolean))];
}

export function setExamSubjects(exam: Exam, selected: string[]): Exam {
  const ids = [...new Set(selected.filter(Boolean))];
  const sync = { ...exam.sync };
  if (ids.length > 1) sync.subjectIds = ids;
  else delete sync.subjectIds;
  return { ...exam, subject: ids[0] ?? '', sync: Object.keys(sync).length ? sync : undefined };
}

export function unlinkExamSubject(exam: Exam, id: string) {
  const ids = examSubjectIds(exam);
  return ids.includes(id)
    ? setExamSubjects(
        exam,
        ids.filter((v) => v !== id),
      )
    : exam;
}

export function examSubjects(exam: Exam, subjects: Subjects) {
  const ids = new Set(examSubjectIds(exam));
  const selected = subjects.filter((s) => ids.has(s.id));
  const all = selected.length > 0 && selected.length === subjects.length;
  const names = selected.map((s) => s.title).join(', ');
  return { selected, all, names, label: all ? 'All subjects' : names || 'General' };
}
