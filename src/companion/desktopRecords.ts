import { legacyOccurrences } from '../desktop/legacy';
import { localDay } from '../domain/dateTime';
import { calendarProjectionDates } from '../utils/calendarLayout';
import { examSubjectIds } from '../mobile/standalone/examSubjects';
import { z } from 'zod';
import type { WorkspaceSnapshot as Workspace } from '../domain/workspaceTypes';
import { empty, type Data } from '../mobile/standalone/model';
import { decodeRecords, encodeRecords, marks, type Records } from './records';
import { validDay } from '../study/intervals';
import type { QuizQuestion, PracticeAttempt, NoteItem, ChapterItem } from '../types/studyflow';

type Extras = {
  phoneStructure?: boolean;
  phoneImplicitChapter?: string;
  phoneImplicitConfidence?: boolean;
  phoneGoal?: string;
  phoneSeries?: string;
  phoneTime?: string;
  phoneGrade?: string;
  phoneFolder?: string;
  phoneAssets?: WireAsset[];
  phonePdfId?: string;
  phoneInk?: Data['notes'][number]['ink'];
  phoneAttempts?: Data['attempts'];
};
type WireAsset = { id: string; name: string; file: string; ink: Data['notes'][number]['ink'] };
const text = z.string();
const id = text.min(1);
const flag = z.boolean();
const number = z.number().finite();
const syllabus = z.object({
  unitIds: z.array(id).optional(),
  chapterIds: z.array(id).optional(),
  topicIds: z.array(id).optional(),
});
const topic = z.object({
  id,
  difficulty: z.enum(['easy', 'medium', 'hard']),
  revisionStatus: z.enum(['not_started', 'in_review', 'mastered']),
});
const questionMeta = z.object({
  id,
  type: z.enum(['mcq', 'multi', 'short']),
  topic: text,
  rubric: text.optional(),
});
const span = z.object({ start: text, end: text });
const fields = {
  task: z
    .object({
      subtasks: z.array(z.object({ id, title: text, done: flag })),
      prerequisiteIds: z.array(id),
      topicId: id,
      noteId: id,
      lessonSessionId: id,
      status: z.enum(['in_progress', 'review']),
      estimatedMinutes: number,
    })
    .partial(),
  session: z
    .object({
      kind: z.literal('session'),
      seriesId: id,
      linkedTaskId: id,
      recurring: flag,
      location: text,
      blockType: z.enum(['study', 'class', 'sleep', 'free']),
      countsTowardStudy: flag,
      startHour: number,
      durationHours: number,
      status: z.literal('missed'),
    })
    .partial(),
  subject: z
    .object({
      units: z.array(z.object({ id, title: text, archived: flag.optional() })),
      chapters: z.array(
        z.object({
          id,
          title: text,
          archived: flag.optional(),
          unitId: id.optional(),
          topics: z.array(topic),
        }),
      ),
      archived: flag,
    })
    .partial(),
  goal: z
    .object({
      category: z.enum(['daily', 'weekly', 'subject', 'tasks', 'syllabus', 'revision']),
      target: number,
      unit: text,
      current: number,
      milestones: z.array(z.object({ id, taskId: id.optional(), date: text })),
    })
    .partial(),
  exam: z
    .object({
      subjectIds: z.array(id),
      weightPercent: number,
      prepProgress: number,
      targetGrade: text,
      syllabusTopics: z.array(text),
      mockHistory: z.array(z.object({ date: text, score: number, label: text })),
    })
    .partial(),
  deck: z.object({ description: text, syllabusLinks: syllabus }).partial(),
  note: z
    .object({
      linkedResources: z.array(text),
      tags: z.array(text),
      syllabusLinks: syllabus,
      pdfHighlights: z.array(
        z.object({ id, page: number, excerpt: text, note: text, color: z.enum(['amber', 'sky', 'emerald']) }),
      ),
      pdfMarks: z.array(
        z.object({
          page: number,
          kind: z.enum(['ink', 'text', 'highlight']),
          points: z.array(z.array(number)),
          text: text.optional(),
        }),
      ),
    })
    .partial(),
  quiz: z
    .object({
      sourceNoteId: id,
      sourceSection: text,
      syllabusLinks: syllabus,
      questions: z.array(questionMeta),
      durationMinutes: number,
      difficulty: z.enum(['Standard', 'Exam Level', 'Challenge']),
    })
    .partial(),
  log: z
    .object({
      startedAtMs: number,
      endedAtMs: number,
      completedAt: text,
      mode: z.enum(['Pomodoro', 'Countdown', 'Stopwatch', 'Custom']),
      calendarSessionId: text.nullable(),
      interval: span.extend({
        breaks: z.array(span),
        zone: text,
        subjectId: text,
        source: z.enum(['pc', 'phone', 'pip']),
      }),
    })
    .partial(),
};
function metadata<K extends keyof typeof fields>(k: K, row: unknown) {
  const value = (row as { sync?: unknown }).sync ?? {};
  return fields[k].parse(value) as z.output<(typeof fields)[K]>;
}
function extra(sync: Record<string, unknown>) {
  return Object.values(sync).some((v) => v !== undefined) ? { sync } : {};
}
const extras = (item: unknown) => (item ?? {}) as Extras;
const day = (s: string) => (validDay(s?.slice(0, 10)) ? s.slice(0, 10) : '');
const minutes = (n: number) => Math.min(600, Math.max(1, Math.round(n) || 25));
const question = (q: QuizQuestion) => ({
  prompt: q.prompt,
  answer: q.correctAnswer,
  choices: q.options ?? [],
  reason: q.explanation ?? '',
});
function attempt(q: Workspace['quizzes'][number], a: PracticeAttempt, index: number) {
  const qs = a.review?.questions ?? q.questions;
  return {
    id: a.id || q.id + '-' + a.at + '-' + index,
    quizId: q.id,
    date: day(a.at),
    subject: q.subjectId,
    title: q.title,
    questions: qs.map(question),
    answers: qs.map((v) => a.review?.answers[v.id] ?? ''),
    score: Math.round((a.score * qs.length) / 100),
  };
}
export function files(note: NoteItem): WireAsset[] {
  const files = extras(note).phoneAssets ?? [];
  const previous =
    extras(note).phonePdfId ?? files.find((f) => f.file.startsWith('data:application/pdf;'))?.id;
  if (!note.pdf) return files.filter((f) => f.id !== previous);
  const id = previous ?? 'pdf-' + note.id;
  const file = 'data:application/pdf;base64,' + note.pdf.data;
  const pdf = {
    id,
    name: note.pdf.name,
    file,
    ink: files.find((f) => f.id === id && f.file === file)?.ink ?? [],
  };
  return files.some((f) => f.id === id) ? files.map((f) => (f.id === id ? pdf : f)) : [...files, pdf];
}
// The durable snapshot stores series rules separately from one-off blocks.
function plannerSessions(w: Workspace) {
  if (!w.legacyArchive?.recurring_events?.length) return w.sessions;
  const hidden = new Set([...w.sessions.map(row => row.id), ...(w.removedOccurrences ?? [])]);
  const now = new Date();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1, 12);
  const dates = calendarProjectionDates(localDay(now), localDay(nextMonth));
  return [...w.sessions, ...legacyOccurrences(w.legacyArchive, dates).filter(row => !hidden.has(row.id))];
}

export function toPhone(w: Workspace): Records {
  const d = empty();
  d.reviews = w.cardReviews ?? {};
  if (w.tasks.some((t) => t.id.startsWith('event:')))
    throw Error('Unsupported task ID in reserved planner namespace.');

  d.tasks = w.tasks.map((t) => ({
    ...extra({
      subtasks: t.subtasks?.length
        ? t.subtasks.map((v) => ({
            id: v.id,
            title: v.title,
            done: v.done ?? (v as { completed?: boolean }).completed ?? false,
          }))
        : undefined,
      prerequisiteIds: t.prerequisiteIds,
      topicId: t.topicId,
      noteId: t.noteId,
      lessonSessionId: t.lessonSessionId,
      status: ['review', 'in_progress'].includes(t.status) ? t.status : undefined,
      estimatedMinutes: t.estimatedMinutes !== minutes(t.estimatedMinutes) ? t.estimatedMinutes : undefined,
    }),
    id: t.id,
    title: t.title,
    subject: t.subjectId || '',
    date: day(t.dueDate),
    time: extras(t).phoneTime ?? '',
    minutes: minutes(t.estimatedMinutes),
    goal: extras(t).phoneGoal ?? '',
    done: t.status === 'done',
    series: extras(t).phoneSeries ?? '',
    details: t.description ?? '',
    priority: t.priority === 'high' ? 'High' : t.priority === 'low' ? 'Low' : 'Normal',
  }));
  for (const e of plannerSessions(w)) {
    const n = Math.max(0, Math.min(1439, Math.round(e.startHour * 60)));
    d.tasks.push({
      ...extra({
        kind: 'session',
        linkedTaskId: e.linkedTaskId,
        recurring: e.recurring,
        location: e.location,
        blockType: e.blockType,
        countsTowardStudy: e.countsTowardStudy,
        status: e.status === 'missed' ? 'missed' : undefined,
        startHour: e.startHour !== n / 60 ? e.startHour : undefined,
        durationHours: e.durationHours !== minutes(e.durationHours * 60) / 60 ? e.durationHours : undefined,
      }),
      id: 'event:' + e.id,
      title: e.title,
      subject: e.subjectId || '',
      date: e.date,
      time: [Math.floor(n / 60), n % 60].map((v) => String(v).padStart(2, '0')).join(':'),
      minutes: minutes(e.durationHours * 60),
      goal: '',
      done: e.status === 'completed',
      series: e.seriesId ?? '',
      details: e.notes ?? '',
      priority: 'Normal',
    });
  }
  d.goals = w.goals.map((g) => ({
    ...extra({
      ...(g.category !== 'tasks' || g.unit !== 'milestones' || g.target !== (g.milestones.length || 1)
        ? { category: g.category, target: g.target, current: g.current, unit: g.unit }
        : {}),
      milestones: g.milestones.some((m) => m.taskId || m.date !== g.deadline)
        ? g.milestones.map(({ id, date, taskId }) => ({ id, date, taskId }))
        : undefined,
    }),
    id: g.id,
    title: g.title,
    subject: g.subjectId ?? '',
    deadline: day(g.deadline),
    milestones: g.milestones.map((m) => ({ id: m.id, title: m.label, done: m.done })),
  }));
  d.subjects = w.subjects.map((s) => ({
    ...extra({
      archived: s.archived,
      ...(extras(s).phoneStructure
        ? {}
        : {
            units: s.units,
            // Common values have a single authority in topics. Otherwise toggling
            // completion on the phone leaves a contradictory chapter copy.
            chapters: s.chapters.map(({ id, title, archived, unitId, topics }) => ({
              id,
              title,
              archived,
              unitId,
              topics: topics.map(({ id, difficulty, revisionStatus }) => ({
                id,
                difficulty,
                revisionStatus,
              })),
            })),
          }),
    }),
    id: s.id,
    title: s.name,
    color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#5044d7',
    topics: s.chapters.flatMap((c) =>
      c.topics.map((t) => ({
        id: t.id,
        title: t.title,
        done: t.completed,
        confidence: extras(t).phoneImplicitConfidence && t.confidence === 3 ? undefined : t.confidence,
        unit:
          extras(s).phoneStructure &&
          c.unitId === 'unit-default-' + s.id &&
          s.units?.some((u) => u.id === c.unitId && u.title === 'General')
            ? undefined
            : s.units?.find((u) => u.id === c.unitId)?.title,
        chapter: extras(t).phoneImplicitChapter === c.id && c.title === 'Phone topics' ? undefined : c.title,
      })),
    ),
  }));
  d.decks = w.decks.map((v) => ({
    ...extra({ description: v.description || undefined, syllabusLinks: v.syllabusLinks }),
    id: v.id,
    title: v.title,
    subject: v.subjectId ?? '',
  }));
  d.cards = w.flashcards;
  d.exams = w.exams.map((e) => {
    const ids = [...new Set([e.subjectId, ...(e.subjectIds ?? [])].filter(Boolean))];
    return {
      ...extra({
        subjectIds: ids.length > 1 ? ids : undefined,
        weightPercent: e.weightPercent || undefined,
        prepProgress: e.prepProgress || undefined,
        targetGrade: e.targetGrade || undefined,
        syllabusTopics: e.syllabusTopics?.length ? e.syllabusTopics : undefined,
        mockHistory: e.mockHistory?.length ? e.mockHistory : undefined,
      }),
      id: e.id,
      title: e.title,
      subject: ids[0] ?? '',
      date: e.date,
      time: e.time?.slice(0, 5) ?? '',
      room: e.room ?? '',
      grade: extras(e).phoneGrade ?? '',
    };
  });
  d.logs = w.focusHistory.map((l) => ({
    ...extra({
      startedAtMs: l.startedAtMs,
      endedAtMs: l.endedAtMs,
      interval: l.interval,
      mode: l.mode === 'Custom' ? undefined : l.mode,
      completedAt: l.completedAt.length > 10 ? l.completedAt : undefined,
      calendarSessionId: l.calendarSessionId,
    }),
    id: l.id,
    handoff: l.handoff,
    title: l.taskTitle || 'Focus',
    subject: l.subjectId ?? '',
    task: l.taskId ?? '',
    date: day(l.completedAt),
    ms: Math.round(l.durationMinutes * 60000),
    rating: l.qualityRating ?? 0,
  }));
  d.quizzes = w.quizzes
    .filter((q) => q.questions.length)
    .map((q) => ({
      ...extra({
        sourceNoteId: q.sourceNoteId,
        sourceSection: q.sourceSection,
        syllabusLinks: q.syllabusLinks,
        durationMinutes: q.durationMinutes === 10 ? undefined : q.durationMinutes,
        difficulty: q.difficulty === 'Standard' ? undefined : q.difficulty,
        questions: (q as { phoneQuestions?: boolean }).phoneQuestions
          ? undefined
          : q.questions.map(({ id, type, topic, rubric }) => ({ id, type, topic, rubric })),
      }),
      id: q.id,
      title: q.title,
      subject: q.subjectId ?? '',
      questions: q.questions.map(question),
      answers: (q as { phoneAnswers?: string[] }).phoneAnswers ?? [],
    }));
  d.attempts = w.quizzes.flatMap((q) =>
    (q.attempts ?? []).map((a, i) => extras(q).phoneAttempts?.find((t) => t.id === a.id) ?? attempt(q, a, i)),
  );
  return decodeRecords(
    JSON.stringify({
      ...d,
      removedOccurrences: w.removedOccurrences ?? [],
      notes: w.notes.map((n) => ({
        ...extra({
          linkedResources: n.linkedResources?.length ? n.linkedResources : undefined,
          tags: n.tags?.length ? n.tags : undefined,
          syllabusLinks: n.syllabusLinks,
          pdfHighlights: n.pdfHighlights?.length ? n.pdfHighlights : undefined,
          pdfMarks: n.pdf?.marks?.length ? n.pdf.marks : undefined,
        }),
        id: n.id,
        title: n.title,
        body: n.content,
        folder: extras(n).phoneFolder ?? w.folders.find((f) => f.id === n.folderId)?.name ?? '',
        subject: n.subjectId ?? '',
        assets: files(n),
        ink: extras(n).phoneInk ?? [],
      })),
    }),
  );
}

export async function fromPhone(w: Workspace, records: Records): Promise<Workspace> {
  const before = toPhone(w),
    old = await marks(before),
    next = await marks(records);
  const changed = (k: keyof Records, id: string) => old[k + '/' + id] !== next[k + '/' + id];
  const d = decodeRecords(await encodeRecords(records));
  const timer = w.focusClock?.timer;
  if (timer && (timer.running || timer.startedAtMs !== undefined || timer.elapsedSeconds > 0 ||
      timer.pausedFocus || timer.completionModalOpen || timer.phase === 'break' ||
      timer.runId?.startsWith('handoff:') || timer.mobileRunId) &&
      d.logs.some((log) => (log.id === timer.runId || log.id === timer.mobileRunId) && changed('logs', log.id)))
    throw Error('Finish the current Windows timer before importing its history.');
  const out = { ...w, cardReviews: d.reviews, removedOccurrences: d.removedOccurrences ?? [] };
  function adapt<T extends { id: string }, U extends { id: string }>(
    k: keyof Records,
    rows: T[],
    saved: U[],
    map: (t: T, existing?: U) => U,
  ): U[] {
    const existing = new Map(saved.map((v) => [v.id, v]));
    return rows.map((v) => {
      const prev = existing.get(v.id);
      return prev && !changed(k, v.id) ? prev : map(v, prev);
    });
  }
  out.tasks = adapt(
    'tasks',
    d.tasks.filter((t) => !t.id.startsWith('event:')),
    w.tasks,
    (t, p) => ({
      subtasks: [],
      ...p,
      ...metadata('task', t),
      id: t.id,
      title: t.title,
      subjectId: t.subject,
      dueDate: t.date,
      dueLabel: p?.dueDate === t.date ? p.dueLabel : t.date,
      estimatedMinutes: metadata('task', t).estimatedMinutes ?? t.minutes,
      priority: t.priority === 'Normal' ? 'medium' : t.priority === 'High' ? 'high' : 'low',
      status: t.done
        ? 'done'
        : (metadata('task', t).status ?? (p && p.status !== 'done' ? p.status : 'todo')),
      description: t.details,
      phoneGoal: t.goal,
      phoneSeries: t.series,
      phoneTime: t.time,
    }),
  );
  // Leave unchanged occurrences virtual so future series edits still reach them.
  // A phone edit becomes one saved override, retaining PC-only fields (alarms).
  const saved = new Map(w.sessions.map(row => [row.id, row]));
  const projected = new Map(plannerSessions(w).map(row => [row.id, row]));
  out.sessions = d.tasks
    .filter((t) => t.id.startsWith('event:') && (saved.has(t.id.slice(6)) || changed('tasks', t.id)))
    .map((t) => {
      const id = t.id.slice(6),
        p = projected.get(id);
      if (p && !changed('tasks', t.id)) return p;
      if (!t.time || !t.date || !id) throw Error('Planner block is missing its identity, date or time.');
      const meta = metadata('session', t);
      const [h, m] = t.time.split(':').map(Number);
      return {
        ...p,
        ...meta,
        id,
        seriesId: t.series || undefined,
        title: t.title,
        subjectId: t.subject,
        dayIndex: (new Date(t.date + 'T12:00').getDay() + 6) % 7,
        date: t.date,
        startHour: meta.startHour ?? (h * 60 + m) / 60,
        durationHours: meta.durationHours ?? t.minutes / 60,
        status: t.done ? 'completed' : (meta.status ?? (p?.status === 'missed' ? 'missed' : 'upcoming')),
        notes: t.details,
      };
    });
  out.subjects = adapt('subjects', d.subjects, w.subjects, (s, p) => {
    const structure = metadata('subject', s);
    const units = [...(structure.units ?? p?.units ?? [])];
    const source = structure.chapters ?? p?.chapters ?? [];
    const chapters: ChapterItem[] = source.map((c) => ({ ...c, topics: [] }));
    for (const t of s.topics) {
      const original = source.find((c) => c.topics.some((v) => v.id === t.id));
      const topic = original?.topics.find((v) => v.id === t.id);
      const unitName = t.unit?.trim();
      let unit = units.find((u) => u.title === unitName);
      if (!unitName && extras(p).phoneStructure)
        unit = units.find((u) => u.id === 'unit-default-' + s.id && u.title === 'General');
      if (unitName && !unit) {
        unit = { id: crypto.randomUUID(), title: unitName };
        units.push(unit);
      }
      const title = t.chapter?.trim() || 'Phone topics';
      let chapter =
        chapters.find((c) => c.id === original?.id && c.unitId === unit?.id && c.title === title) ??
        chapters.find((c) => c.title === title && c.unitId === unit?.id);
      if (!chapter) {
        chapter = { id: crypto.randomUUID(), title, unitId: unit?.id, topics: [] };
        chapters.push(chapter);
      }
      const mapped: ChapterItem['topics'][number] & Extras = {
        difficulty: 'medium',
        revisionStatus: t.done ? 'mastered' : 'not_started',
        ...topic,
        id: t.id,
        title: t.title,
        completed: t.done,
        confidence: t.confidence ?? 3,
        phoneImplicitChapter: t.chapter === undefined ? chapter.id : undefined,
        phoneImplicitConfidence: t.confidence === undefined || undefined,
      };
      chapter.topics.push(mapped);
    }
    return {
      code: s.title.slice(0, 6),
      instructor: '',
      icon: 'brain',
      totalHours: 0,
      weeklyTargetHours: 1,
      lastStudied: '',
      nextExamDate: '',
      nextExamTitle: '',
      currentGrade: '',
      targetGrade: '',
      ...p,
      phoneStructure: !structure.chapters && (!p || !!(p as { phoneStructure?: boolean }).phoneStructure),
      archived: structure.archived ?? p?.archived,
      id: s.id,
      name: s.title,
      color: s.color,
      units: units.length || structure.units || p?.units ? units : undefined,
      chapters,
    };
  });
  out.goals = adapt('goals', d.goals, w.goals, (g, p) => ({
    category: 'tasks',
    current: g.milestones.filter((m) => m.done).length,
    target: g.milestones.length || 1,
    unit: 'milestones',
    ...p,
    ...metadata('goal', g),
    id: g.id,
    title: g.title,
    subjectId: g.subject,
    deadline: g.deadline,
    milestones: g.milestones.map((m) => ({
      date: g.deadline,
      ...p?.milestones.find((v) => v.id === m.id),
      ...metadata('goal', g).milestones?.find((v) => v.id === m.id),
      id: m.id,
      label: m.title,
      done: m.done,
    })),
  }));
  out.exams = adapt('exams', d.exams, w.exams, (e, p) => ({
    weightPercent: 0,
    prepProgress: 0,
    targetGrade: '',
    syllabusTopics: [],
    mockHistory: [],
    ...p,
    ...metadata('exam', e),
    ...(p?.subjectIds || e.sync?.subjectIds ? { subjectIds: examSubjectIds(e) } : {}),
    id: e.id,
    title: e.title,
    subjectId: e.subject,
    date: e.date,
    time: e.time,
    room: e.room,
    phoneGrade: e.grade,
  }));
  out.decks = adapt('decks', d.decks, w.decks, (v, p) => ({
    description: '',
    lastReviewed: '',
    retentionRate: 0,
    ...p,
    ...metadata('deck', v),
    id: v.id,
    title: v.title,
    subjectId: v.subject,
  }));
  out.flashcards = d.cards;
  out.focusHistory = adapt('logs', d.logs, w.focusHistory, (l, p) => {
    const meta = metadata('log', l);
    const instant = meta.completedAt ?? p?.completedAt;
    const timingEdited = p && (Math.round(p.durationMinutes * 60000) !== l.ms || day(p.completedAt) !== l.date);
    return {
      mode: 'Custom',
      source: 'phone',
      ...p,
      // A total-only correction removes exact timing. Do not resurrect old
      // metadata from the local copy or the approved wire record won't match.
      ...(timingEdited && { interval: undefined, startedAtMs: undefined, endedAtMs: undefined }),
      ...meta,
      id: l.id,
      handoff: l.handoff,
      taskTitle: l.title,
      taskId: l.task,
      subjectId: l.subject,
      durationMinutes: l.ms / 60000,
      completedAt: instant && day(instant) === l.date ? instant : l.date,
      qualityRating: l.rating,
    };
  });
  const wire = JSON.parse(await encodeRecords(d));
  out.notes = adapt('notes', d.notes, w.notes, (n, p) => {
    const assets: WireAsset[] = wire.notes.find((v: NoteItem) => v.id === n.id).assets;
    const pdf = assets.find((a) => a.file.startsWith('data:application/pdf;'));
    const data = pdf?.file.split(',')[1];
    const previous = p && files(p).find(a => a.file.startsWith('data:application/pdf;'));
    const samePdf = !!pdf && previous?.id === pdf.id && previous.file === pdf.file;
    const { pdfMarks, ...meta } = metadata('note', n);
    return {
      pinned: false,
      tags: [],
      linkedResources: [],
      attachments: [],
      ...p,
      pdfHighlights: samePdf ? p?.pdfHighlights ?? [] : [],
      ...meta,
      id: n.id,
      title: n.title,
      content: n.body,
      subjectId: n.subject,
      folderId: w.folders.find((f) => f.name === n.folder)?.id ?? p?.folderId ?? 'notes',
      updatedAt: new Date().toISOString(),
      phoneFolder: n.folder,
      phoneAssets: assets,
      phonePdfId: pdf?.id,
      phoneInk: n.ink,
      pdf:
        pdf && data
          ? {
              ...(samePdf ? p?.pdf : {}),
              name: pdf.name,
              data,
              marks: pdfMarks ?? (samePdf ? p?.pdf?.marks ?? [] : []),
            }
          : undefined,
    };
  });
  out.quizzes = d.quizzes.map((q) => {
    const p = w.quizzes.find((x) => x.id === q.id);
    const meta = metadata('quiz', q);
    const attempts = d.attempts.filter((t) => t.quizId === q.id);
    const questions: QuizQuestion[] = q.questions.map((v, i) => ({
      id: p?.questions[i]?.id ?? crypto.randomUUID(),
      type: v.choices.length ? 'mcq' : 'short',
      topic: p?.questions[i]?.topic ?? '',
      ...meta.questions?.[i],
      prompt: v.prompt,
      options: v.choices,
      correctAnswer: v.answer,
      explanation: v.reason,
    }));
    return {
      durationMinutes: 10,
      difficulty: 'Standard',
      ...p,
      ...meta,
      phoneAnswers: q.answers,
      phoneQuestions: !meta.questions,
      id: q.id,
      title: q.title,
      subjectId: q.subject,
      questions: p && !changed('quizzes', q.id) ? p.questions : questions,
      phoneAttempts: attempts,
      attempts: attempts.map((t) => {
        const prior = p?.attempts?.find((v, i) => (v.id || q.id + '-' + v.at + '-' + i) === t.id);
        return prior && !changed('attempts', t.id)
          ? prior
          : {
              id: t.id,
              at: t.date + 'T12:00:00.000Z',
              score: Math.round((t.score * 100) / t.questions.length),
            };
      }),
    };
  });
  out.quizzes.push(...w.quizzes.filter((q) => !q.questions.length));
  return out;
}
