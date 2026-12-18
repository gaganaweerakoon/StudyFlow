import type { WorkspaceSnapshot as Workspace } from '../domain/workspaceTypes';
import { validateWorkspaceStructure } from '../domain/workspaceValidation';
import { canonicalJsonSha256 } from '../domain/canonicalJson';
import { inspect, plan, shift, remaining, validateCalendar } from './study';
import { applyExactFlashcardReview } from '../utils/flashcardReviewHistory';
import { gradePracticeTest } from '../utils/studyLogic';
import { readGeneratedObjectiveKey } from '../utils/objectiveQuiz';
import { computeInitialGoalProgress, syncGoalsForTaskStatusChange } from '../utils/goalProgress';
import { studyRecord, possibleOverlap } from '../utils/studyRecords';
import { activeIntervals, localClock } from '../study/intervals';
import { fields, request, type Collection } from './contract';

import { control } from './timer';
import { StudyError } from './errors';
export { StudyError } from './errors';
function check(value: unknown, message: string): asserts value {
  if (!value) throw new StudyError(message);
}
type Row = { id: string };
function one<T extends Row>(rows: readonly T[], id: string) {
  const found = rows.filter((r) => r.id === id);
  check(found.length === 1, 'Missing or ambiguous record ID. List records again.');
  return found[0];
}
function rows(w: Workspace, c: Collection): Row[] {
  switch (c) {
    case 'units':
      return w.subjects.flatMap((s) => (s.units ?? []).map((u) => ({ ...u, subjectId: s.id })));
    case 'chapters':
      return w.subjects.flatMap((s) => s.chapters.map((ch) => ({ ...ch, subjectId: s.id })));
    case 'topics':
      return w.subjects.flatMap((s) =>
        s.chapters.flatMap((ch) => ch.topics.map((t) => ({ ...t, subjectId: s.id, chapterId: ch.id }))),
      );
    default:
      return w[c];
  }
}
function pick(c: Collection, row: Row) {
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(fields[c].shape)) {
    if (Object.hasOwn(row, key)) values[key] = Reflect.get(row, key);
  }
  return values;
}
function project(c: Collection, row: Row) {
  const v = pick(c, row);
  if (c === 'focusHistory') {
    const f = row as Workspace['focusHistory'][number];
    const zone = f.interval?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const start = f.startedAtMs && localClock(zone)(f.startedAtMs);
    Object.assign(v, {
      date: start ? start.slice(0, 10) : f.completedAt,
      time: start ? start.slice(11) : undefined,
      seconds: Math.round(f.durationMinutes * 60),
      zone,
      completedAt: f.completedAt,
      durationMinutes: f.durationMinutes,
      breaks: f.interval?.breaks.map((b) => ({
        offsetSeconds: (Date.parse(b.start) - Date.parse(f.interval!.start)) / 1000,
        seconds: (Date.parse(b.end) - Date.parse(b.start)) / 1000,
      })),
    });
  }
  if (c === 'sessions') v.seriesId = (row as Workspace['sessions'][number]).seriesId;
  if (c === 'flashcards') {
    const f = row as Workspace['flashcards'][number];
    Object.assign(v, { mastery: f.mastery, reviewCount: f.reviewCount, intervalDays: f.intervalDays });
  }
  if (c === 'quizzes')
    v.scores = (row as Workspace['quizzes'][number]).attempts?.map(({ at, score }) => ({ at, score }));
  return { id: row.id, ...v };
}

export const tables = [
  'subjects',
  'tasks',
  'sessions',
  'goals',
  'folders',
  'notes',
  'decks',
  'flashcards',
  'exams',
  'quizzes',
  'focusHistory',
  'cardReviews',
  'xpPoints',
  'mcpReceipts',
] as const;
// Ignore timer ticks, UI preferences and private binary payloads. The native writer
// separately compares the actual SQLite revision before replacing a snapshot.
export function version(w: Workspace) {
  const t = w.focusClock?.timer;
  return canonicalJsonSha256([
    [t?.runId, t?.phase, t?.running, t?.taskId, t?.subjectId, t?.totalSeconds, t?.completionModalOpen],
    tables.map((k) =>
      k === 'notes'
        ? w.notes.map((n) => [n.id, pick('notes', n), !!n.pdf, n.attachments?.length, n.drawings?.length])
        : w[k],
    ),
    w.legacyArchive?.recurring_events,
    w.legacyArchive?.recurrence_exceptions,
    w.legacyArchive?.recurrence_overrides,
    w.removedOccurrences,
  ]);
}
function resolveReferences(values: Record<string, unknown>, aliases: Map<string, string>) {
  function visit(value: unknown, key: string, depth: number): unknown {
    check(depth < 8, 'Nested fields are too deep.');
    if (Array.isArray(value)) return value.map((v) => visit(v, key, depth + 1));
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, visit(v, k, depth + 1)]));
    if (typeof value === 'string' && /Ids?$/.test(key) && value.startsWith('$')) {
      const id = aliases.get(value.slice(1));
      check(id, 'Reference an earlier alias.');
      return id;
    }
    return value;
  }
  return visit(values, '', 0) as Record<string, unknown>;
}
function withIds<T extends { id?: string }>(items: T[], original: Row[] = []) {
  const ids = new Set<string>();
  return items.map((item) => {
    if (item.id) one(original, item.id);
    const id = item.id ?? crypto.randomUUID();
    check(!ids.has(id), 'Duplicate child ID.');
    ids.add(id);
    return { ...item, id };
  });
}
function replace<T extends Row>(items: T[], item: T) {
  return items.some((r) => r.id === item.id)
    ? items.map((r) => (r.id === item.id ? item : r))
    : [...items, item];
}

function edit(w: Workspace, c: Collection, id: string, old: Row | undefined, patch: Record<string, unknown>) {
  check(Object.keys(patch).length, 'Supply at least one writable field.');
  const previous = old ? pick(c, old) : {};
  if (old && c === 'focusHistory') {
    const { id: _, durationMinutes, completedAt, ...data } = project(c, old) as Record<string, unknown>;
    Object.assign(previous, data);
  }
  const raw = { ...previous, ...patch };
  const subject = raw.subjectId ? one(w.subjects, String(raw.subjectId)) : undefined;
  if (old && ['units', 'chapters', 'topics', 'folders', 'tasks'].includes(c)) {
    check(
      (previous.subjectId ?? '') === (raw.subjectId ?? ''),
      'Cannot move this linked record between subjects.',
    );
  }
  switch (c) {
    case 'subjects': {
      const v = fields.subjects.parse(raw);
      const existing = old ? one(w.subjects, id) : undefined;
      w.subjects = replace(w.subjects, {
        totalHours: 0,
        lastStudied: '',
        chapters: [],
        units: [],
        ...existing,
        ...v,
        id,
      });
      break;
    }
    case 'units':
    case 'chapters':
    case 'topics': {
      check(subject, 'Supply a subject ID.');
      let next = { ...subject };
      if (c === 'units') {
        const { subjectId, ...v } = fields.units.parse(raw);
        next.units = replace(subject.units ?? [], { ...v, id });
      } else if (c === 'chapters') {
        const { subjectId, ...v } = fields.chapters.parse(raw);
        one(subject.units ?? [], v.unitId);
        next.chapters = replace(subject.chapters, {
          ...v,
          id,
          topics: old ? one(subject.chapters, id).topics : [],
        });
      } else {
        const { subjectId, chapterId, ...v } = fields.topics.parse(raw);
        if (old && previous.chapterId !== chapterId) {
          const source = one(subject.chapters, String(previous.chapterId));
          next.chapters = replace(subject.chapters, {
            ...source,
            topics: source.topics.filter((t) => t.id !== id),
          });
        }
        const ch = one(subject.chapters, chapterId);
        next.chapters = replace(next.chapters, { ...ch, topics: replace(ch.topics, { ...v, id }) });
      }
      w.subjects = replace(w.subjects, next);
      break;
    }
    case 'folders': {
      const v = fields.folders.parse(raw);
      if (v.unitId) one(subject?.units ?? [], v.unitId);
      check(!old || v.unitId === previous.unitId, 'Cannot change an existing folder unit.');
      w.folders = replace(w.folders, { ...v, id });
      break;
    }
    case 'notes': {
      const v = fields.notes.parse(raw);
      if (old && previous.subjectId !== v.subjectId)
        check(
          !w.tasks.some((t) => t.noteId === id) && !w.quizzes.some((q) => q.sourceNoteId === id),
          'Unlink tasks and quizzes before changing note subject.',
        );
      const folder = one(w.folders, v.folderId);
      check(!folder.subjectId || folder.subjectId === v.subjectId, 'Note and folder subjects differ.');
      if (folder.unitId)
        v.syllabusLinks = {
          ...v.syllabusLinks,
          unitIds: [...new Set([...(v.syllabusLinks?.unitIds ?? []), folder.unitId])],
        };
      w.notes = replace(w.notes, {
        attachments: [],
        linkedResources: [],
        pdfHighlights: [],
        ...old,
        ...v,
        id,
        updatedAt: 'Just now',
      });
      break;
    }
    case 'tasks': {
      const v = fields.tasks.parse(raw);
      const before = old ? one(w.tasks, id) : undefined;
      if (v.recording) {
        check(v.recording.watchedSeconds <= v.recording.totalSeconds, 'Watched duration exceeds recording.');
        if ('recording' in patch && !('estimatedMinutes' in patch))
          v.estimatedMinutes = remaining(v.recording);
      }
      if (v.noteId)
        check(one(w.notes, v.noteId).subjectId === v.subjectId, 'Note belongs to another subject.');
      if (v.topicId) one(subject?.chapters.flatMap((ch) => ch.topics) ?? [], v.topicId);
      if (v.lessonSessionId) {
        check(
          one(w.sessions, v.lessonSessionId).subjectId === v.subjectId,
          'Lesson belongs to another subject.',
        );
        check(
          !w.tasks.some((t) => t.id !== id && t.lessonSessionId === v.lessonSessionId),
          'Lesson already has a catch-up task.',
        );
      }
      const seen = new Set<string>();
      const pending = [...(v.prerequisiteIds ?? [])];
      while (pending.length) {
        const dep = pending.pop()!;
        check(dep !== id, 'Circular task dependency.');
        if (seen.has(dep)) continue;
        seen.add(dep);
        pending.push(...(one(w.tasks, dep).prerequisiteIds ?? []));
      }
      w.tasks = replace(w.tasks, {
        ...before,
        ...v,
        id,
        dueLabel: v.dueDate || 'No due date',
        subtasks: withIds(v.subtasks, before?.subtasks),
      });
      if (before && v.status !== before.status)
        w.goals = syncGoalsForTaskStatusChange(w.goals, id, v.status === 'done');
      break;
    }
    case 'sessions': {
      const v = fields.sessions.parse(raw);
      check(!old || !one(w.sessions, id).recurring, 'Edit recurring blocks in the planner.');
      if (old && previous.subjectId !== v.subjectId)
        check(
          !w.tasks.some((t) => t.lessonSessionId === id) &&
            !w.focusHistory.some((h) => h.calendarSessionId === id) &&
            w.focusClock?.timer.calendarSessionId !== id,
          'This session is linked to a task or focus record.',
        );
      if (v.linkedTaskId)
        check(one(w.tasks, v.linkedTaskId).subjectId === v.subjectId, 'Planner task subject mismatch.');
      if (v.blockType !== 'study') v.countsTowardStudy = false;
      w.sessions = replace(w.sessions, {
        ...old,
        ...v,
        id,
        dayIndex: (new Date(v.date).getUTCDay() + 6) % 7,
      });
      break;
    }
    case 'goals': {
      const v = fields.goals.parse(raw);
      check(v.current <= v.target, 'Goal progress exceeds target.');
      const before = old ? one(w.goals, id) : undefined;
      const milestones = withIds(v.milestones, before?.milestones);
      for (const m of milestones)
        if (m.taskId) {
          const task = one(w.tasks, m.taskId);
          check(!v.subjectId || v.subjectId === task.subjectId, 'Milestone subject mismatch.');
          m.done = task.status === 'done';
        }
      const linked = milestones.flatMap((m) => (m.taskId ? [m.taskId] : []));
      check(new Set(linked).size === linked.length, 'Duplicate milestone task.');
      if (!('current' in patch) && ('milestones' in patch || 'target' in patch)) {
        const auto = computeInitialGoalProgress(v.target, v.unit, v.category, milestones);
        const previous = before
          ? computeInitialGoalProgress(before.target, before.unit, before.category, before.milestones)
          : 0;
        v.current = Math.min(v.target, Math.max(0, v.current + auto - previous));
      }
      const now = new Date().toISOString();
      w.goals = replace(w.goals, {
        createdAt: now,
        ...before,
        ...v,
        id,
        milestones,
        completedAt: v.current === v.target ? (before?.completedAt ?? now) : undefined,
      });
      break;
    }
    case 'decks': {
      const v = fields.decks.parse(raw);
      w.decks = replace(w.decks, { lastReviewed: '', retentionRate: 0, ...old, ...v, id });
      break;
    }
    case 'flashcards': {
      const v = fields.flashcards.parse(raw);
      one(w.decks, v.deckId);
      w.flashcards = replace(w.flashcards, {
        intervalDays: 0,
        easeFactor: 2.5,
        dueToday: true,
        mastery: 'new',
        ...old,
        ...v,
        id,
      });
      break;
    }
    case 'exams':
      w.exams = replace(w.exams, { ...old, ...fields.exams.parse(raw), id });
      break;
    case 'quizzes': {
      const v = fields.quizzes.parse(raw);
      const questions = withIds(v.questions, old ? one(w.quizzes, id).questions : undefined);
      if (v.sourceNoteId)
        check(one(w.notes, v.sourceNoteId).subjectId === v.subjectId, 'Quiz and note subjects differ.');
      for (const q of questions)
        if (q.type !== 'short') {
          const key = readGeneratedObjectiveKey(q.type, q.options, q.correctAnswer);
          check(key, 'Invalid or ambiguous answer key.');
          Object.assign(q, key);
        }
      w.quizzes = replace(w.quizzes, { ...old, ...v, id, questions });
      break;
    }
    case 'focusHistory': {
      const v = fields.focusHistory.parse(raw);
      check(!w.focusClock?.timer.running, 'Pause the focus timer before editing history.');
      const task = v.taskId ? one(w.tasks, v.taskId) : undefined;
      const original = old ? one(w.focusHistory, id) : undefined;
      const row = studyRecord(id, { ...v, task }, original);
      if ('breaks' in patch || (v.breaks?.length && row.interval?.breaks !== original?.interval?.breaks)) {
        const start = row.startedAtMs!;
        const iso = (offset: number) => new Date(start + offset).toISOString();
        const pauses = (v.breaks ?? []).map((b) => ({
          offset: Math.round(b.offsetSeconds * 1000),
          duration: Math.round(b.seconds * 1000),
        }));
        const span = v.seconds * 1000 + pauses.reduce((sum, b) => sum + b.duration, 0);
        const interval = {
          ...row.interval!,
          start: iso(0),
          end: iso(span),
          breaks: pauses.map((b) => ({ start: iso(b.offset), end: iso(b.offset + b.duration) })),
        };
        check(
          activeIntervals(interval, Date.now()),
          'Check break order, overlap and total elapsed time, including pauses.',
        );
        row.interval = interval;
        row.endedAtMs = start + span;
        row.completedAt = localClock(interval.zone)(row.endedAtMs).slice(0, 10);
      }
      check(!possibleOverlap(row, w.focusHistory), 'Recorded time overlaps an existing session.');
      w.focusHistory = replace(w.focusHistory, {
        ...row,
        taskTitle: task?.title || v.taskTitle || row.taskTitle,
        qualityRating: v.qualityRating,
      });
      break;
    }
  }
  if (c === 'notes' || c === 'decks' || c === 'quizzes') {
    const links = one<{
      id: string;
      syllabusLinks?: { unitIds?: string[]; chapterIds?: string[]; topicIds?: string[] };
    }>(w[c], id).syllabusLinks;
    for (const key of links?.unitIds ?? []) one(subject?.units ?? [], key);
    for (const key of links?.chapterIds ?? []) one(subject?.chapters ?? [], key);
    for (const key of links?.topicIds ?? []) one(subject?.chapters.flatMap((ch) => ch.topics) ?? [], key);
  }
}

function remove(w: Workspace, c: Collection, id: string) {
  const target = one(rows(w, c), id);
  const resources = [...w.notes, ...w.quizzes, ...w.decks];
  const timer = w.focusClock?.timer;
  const free = (used: unknown) =>
    check(!used, 'Record has dependents or protected data. Unlink first or archive it.');
  switch (c) {
    case 'subjects': {
      const s = one(w.subjects, id);
      free(
        s.chapters.length ||
          s.units?.length ||
          timer?.subjectId === id ||
          [
            ...resources,
            ...w.sessions,
            ...w.tasks,
            ...w.goals,
            ...w.folders,
            ...w.exams,
            ...w.focusHistory,
          ].some((r) => r.subjectId === id),
      );
      break;
    }
    case 'units':
    case 'chapters':
    case 'topics': {
      const { subjectId, chapterId } = pick(c, target);
      const s = one(w.subjects, String(subjectId));
      if (c === 'units') {
        free(
          s.chapters.some((r) => r.unitId === id) ||
            w.folders.some((r) => r.unitId === id) ||
            resources.some((r) => r.syllabusLinks?.unitIds?.includes(id)),
        );
        w.subjects = replace(w.subjects, { ...s, units: s.units?.filter((r) => r.id !== id) });
      } else if (c === 'chapters') {
        free(
          one(s.chapters, id).topics.length ||
            resources.some((r) => r.syllabusLinks?.chapterIds?.includes(id)),
        );
        w.subjects = replace(w.subjects, { ...s, chapters: s.chapters.filter((r) => r.id !== id) });
      } else {
        free(
          w.tasks.some((t) => t.topicId === id) ||
            resources.some((r) => r.syllabusLinks?.topicIds?.includes(id)),
        );
        const ch = one(s.chapters, String(chapterId));
        w.subjects = replace(w.subjects, {
          ...s,
          chapters: replace(s.chapters, { ...ch, topics: ch.topics.filter((r) => r.id !== id) }),
        });
      }
      return;
    }
    case 'folders':
      free(id === 'notes' || w.notes.some((n) => n.folderId === id));
      break;
    case 'notes': {
      const n = one(w.notes, id);
      free(
        w.tasks.some((t) => t.noteId === id) ||
          n.pdf ||
          n.attachments.length ||
          n.drawings?.length ||
          w.quizzes.some((q) => q.sourceNoteId === id),
      );
      break;
    }
    case 'tasks':
      free(
        w.tasks.some((t) => t.prerequisiteIds?.includes(id)) ||
          timer?.taskId === id ||
          w.focusHistory.some((f) => f.taskId === id) ||
          w.sessions.some((s) => s.linkedTaskId === id) ||
          w.goals.some((g) => g.milestones.some((m) => m.taskId === id)),
      );
      break;
    case 'sessions':
      free(
        w.tasks.some((t) => t.lessonSessionId === id) ||
          one(w.sessions, id).recurring ||
          timer?.calendarSessionId === id ||
          w.focusHistory.some((f) => f.calendarSessionId === id),
      );
      break;
    case 'quizzes':
      free(one(w.quizzes, id).attempts?.length);
      break;
    case 'flashcards':
      free(one(w.flashcards, id).reviewCount || one(w.flashcards, id).lastReviewedAt);
      break;
    case 'decks':
      free(id === 'review' || w.flashcards.some((f) => f.deckId === id));
      break;
    case 'focusHistory':
      free(timer?.running);
      break;
  }
  Object.assign(w, { [c]: w[c].filter((r) => r.id !== id) });
}

// Only use a checkpoint captured by this renderer. An imported document must
// never be able to supply a replacement snapshot via an MCP argument.
export type Checkpoint = { before: Workspace; after: Workspace; epoch: number };
export function prepare(
  base: Workspace,
  input: unknown,
  checkpoint?: Checkpoint,
): { next?: Workspace; result: Record<string, unknown> } {
  const call = request.parse(input);
  const current = version(base);
  if (call.name === 'studyflow_list') {
    const { collection: c, offset, limit, subjectId, query } = call.args;
    const matches = rows(base, c)
      .map((r) => project(c, r) as Record<string, unknown>)
      .filter(
        (r) =>
          (!subjectId ||
            r.subjectId === subjectId ||
            (c === 'subjects' && r.id === subjectId) ||
            (c === 'flashcards' && base.decks.some((d) => d.id === r.deckId && d.subjectId === subjectId))) &&
          (!query || JSON.stringify(r).toLowerCase().includes(query.toLowerCase())),
      );
    const items = matches.slice(offset, offset + limit).map((r) => ({
      id: r.id,
      title: String(r.title ?? r.name ?? r.front ?? r.taskTitle ?? '').slice(0, 160),
      subjectId: r.subjectId,
      chapterId: r.chapterId,
      unitId: r.unitId,
      folderId: r.folderId,
      deckId: r.deckId,
      date: r.date ?? r.dueDate ?? r.deadline,
      status: r.status,
      seriesId: r.seriesId,
      linkedTaskId: r.linkedTaskId,
      priority: r.priority,
      estimatedMinutes: r.estimatedMinutes,
      nextReviewDate: r.nextReviewDate,
      mastery: r.mastery,
      archived: r.archived,
      completed: r.completed,
      startHour: r.startHour,
      durationHours: r.durationHours,
      durationMinutes: r.durationMinutes,
    }));
    return { result: { version: current, total: matches.length, items } };
  }
  if (call.name === 'studyflow_read') {
    const { collection: c, id, offset } = call.args;
    const record = project(c, one(rows(base, c), id));
    const json = JSON.stringify(record);
    return {
      result: {
        version: current,
        ...(json.length <= 16000
          ? { record }
          : {
              chunk: json.slice(offset, offset + 16000),
              nextOffset: offset + 16000 < json.length ? offset + 16000 : null,
            }),
      },
    };
  }
  if (call.name === 'studyflow_inspect') return { result: { version: current, ...inspect(base, call.args) } };
  if (call.name === 'studyflow_plan') return { result: { version: current, ...plan(base, call.args) } };
  const digest = canonicalJsonSha256(call);
  const operationId = call.args.operationId ?? crypto.randomUUID();
  const previous = base.mcpReceipts?.find((r) => r.id === operationId);
  if (previous) {
    check(previous.digest === digest, 'Operation ID already used with different arguments.');
    return {
      result: { replayed: true, operationId, version: current, recordedAt: previous.at, ids: previous.ids },
    };
  }
  check(
    current === call.args.version,
    'Workspace changed. Read the latest version and review the proposed edits.',
  );
  const next = { ...base };
  function finish(details: object, ids: string[]) {
    validateWorkspaceStructure(next);
    if (!('preview' in call.args)) throw new StudyError('Expected write.');
    if (call.args.preview) return { result: { ...details, preview: true, version: current } };
    next.mcpReceipts = [
      ...(base.mcpReceipts ?? []).slice(-127),
      { id: operationId, digest, at: new Date().toISOString(), action: call.name, ids },
    ];
    return { next, result: { ...details, operationId, version: version(next) } };
  }
  if (call.name === 'studyflow_timer') return finish(control(next, call.args), []);
  if (call.name === 'studyflow_undo') {
    check(
      checkpoint &&
        checkpoint.after.mcpReceipts?.at(-1)?.id === call.args.targetOperationId &&
        base.mcpReceipts?.at(-1)?.id === call.args.targetOperationId,
      'Undo unavailable for this operation.',
    );
    check(checkpoint.after.focusClock === checkpoint.before.focusClock, 'Timer commands cannot be undone.');
    check(
      !base.focusClock?.timer.running && !base.focusClock?.timer.elapsedSeconds,
      'Finish active focus first.',
    );
    for (const key of tables) {
      if (key === 'mcpReceipts') continue;
      check(
        base[key] === checkpoint.after[key],
        'Local records changed since this operation. Undo would overwrite edits.',
      );
      if (checkpoint.before[key] !== checkpoint.after[key])
        Object.assign(next, { [key]: checkpoint.before[key] });
    }
    return finish({ undone: call.args.targetOperationId }, []);
  }
  if (call.name === 'studyflow_delete') {
    remove(next, call.args.collection, call.args.id);
    return finish({ deleted: call.args.id }, [call.args.id]);
  }
  const aliases = new Map<string, string>();
  let count = 0;
  const results = call.args.changes.map(
    ({ collection: c, id, alias, values, position, replaceText, rating, answers, repeatWeeks, scope }) => {
      const old = id ? one(rows(next, c), id) : undefined;
      const key = id ?? 'mcp-' + crypto.randomUUID();
      const patch = resolveReferences(values, aliases);
      check(
        [position, replaceText, rating, answers, repeatWeeks, scope].filter((x) => x !== undefined).length <=
          1,
        'Use one special action per change.',
      );
      count++;
      let detail: object = {};
      if (replaceText) {
        check(c === 'notes' && id && !('content' in patch), 'Supply one existing note and omit content.');
        const source = one(next.notes, id).content;
        const at = source.indexOf(replaceText.find);
        check(
          at >= 0 && source.indexOf(replaceText.find, at + 1) < 0,
          'Expected exactly one matching passage.',
        );
        patch.content =
          source.slice(0, at) + replaceText.replacement + source.slice(at + replaceText.find.length);
      }
      if (rating) {
        check(
          c === 'flashcards' && id && !Object.keys(patch).length,
          'Rate a single existing card without other edits.',
        );
        const card = one(next.flashcards, id);
        one(next.decks, card.deckId);
        const reviewed = applyExactFlashcardReview(
          { cards: next.flashcards, history: next.cardReviews ?? {} },
          card,
          rating,
          new Date(),
          true,
        );
        check(reviewed, 'Could not review this card.');
        next.flashcards = reviewed.cards;
        next.cardReviews = reviewed.history;
        detail = { nextReviewDate: one(next.flashcards, id).nextReviewDate };
      } else if (answers) {
        check(
          c === 'quizzes' && id && !Object.keys(patch).length,
          'Grade an existing quiz without changing it.',
        );
        const q = one(next.quizzes, id);
        check(
          q.questions.length > 0 && Object.keys(answers).length === q.questions.length,
          'Answer every question. Use an empty string for skipped items.',
        );
        for (const k of Object.keys(answers)) one(q.questions, k);
        const graded = gradePracticeTest(q.questions, answers);
        const attempt = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          score: graded.scorePercent,
          review: {
            objectiveScoring: 'exact-v1' as const,
            questions: structuredClone(q.questions),
            answers,
            marks: {},
          },
        };
        next.quizzes = replace(next.quizzes, {
          ...q,
          lastScore: attempt.score,
          attempts: [...(q.attempts ?? []), attempt],
        });
        next.xpPoints = (next.xpPoints ?? 0) + 80;
        detail = {
          ...graded,
          attemptId: attempt.id,
          shortAnswerMethod: 'exact text ignoring case and outer spaces',
        };
      } else if (scope) {
        check(
          c === 'sessions' && id && !('date' in patch) && !('linkedTaskId' in patch),
          'Series edits require an existing block. Move dates or links individually.',
        );
        const anchor = one(next.sessions, id);
        check(anchor.seriesId, 'Select a weekly series created through MCP.');
        const group = next.sessions.filter(
          (s) =>
            s.seriesId === anchor.seriesId &&
            s.status === 'upcoming' &&
            (scope === 'series' || s.date >= anchor.date),
        );
        check(group.length, 'No upcoming matches.');
        count += group.length - 1;
        for (const block of group) edit(next, c, block.id, block, patch);
        detail = { affectedIds: group.map((b) => b.id) };
      } else {
        edit(next, c, key, old, patch);
        if (position !== undefined) {
          check(
            c === 'units' || c === 'chapters' || c === 'topics',
            'Position is only available for syllabus rows.',
          );
          const ref = pick(c, one(rows(next, c), key));
          const s = one(next.subjects, String(ref.subjectId));
          function ordered<T extends Row>(all: T[]) {
            const item = one(all, key);
            const rest = all.filter((x) => x.id !== key);
            check(position! <= rest.length, 'Position is outside the destination.');
            rest.splice(position!, 0, item);
            return rest;
          }
          if (c === 'units') s.units = ordered(s.units ?? []);
          else if (c === 'topics') {
            const ch = one(s.chapters, String(ref.chapterId));
            s.chapters = replace(s.chapters, { ...ch, topics: ordered(ch.topics) });
          } else {
            const group = ordered(s.chapters.filter((ch) => ch.unitId === ref.unitId));
            s.chapters = s.chapters.map((ch) => (ch.unitId === ref.unitId ? group.shift()! : ch));
          }
        }
        if (repeatWeeks) {
          check(c === 'sessions' && !old, 'Repeat only new sessions.');
          const first = one(next.sessions, key);
          check(!first.linkedTaskId, 'Repeating classes cannot reuse a single task.');
          count += repeatWeeks - 1;
          const seriesId = crypto.randomUUID();
          next.sessions = next.sessions.filter((s) => s !== first);
          const ids: string[] = [];
          for (let n = 0; n < repeatWeeks; n++) {
            const item = {
              ...first,
              seriesId,
              date: shift(first.date, 7 * n),
              id: n ? 'mcp-' + crypto.randomUUID() : key,
            };
            next.sessions.push(item);
            ids.push(item.id);
          }
          detail = { seriesId, affectedIds: ids };
        }
      }
      check(count <= 100, 'A batch may affect up to 100 requested records.');
      if (alias) {
        check(!aliases.has(alias), 'Alias already used.');
        aliases.set(alias, key);
      }
      return {
        collection: c,
        id: key,
        alias,
        action: old ? 'update' : 'create',
        fields: Object.keys(patch),
        ...detail,
      };
    },
  );
  if (next.sessions !== base.sessions) validateCalendar(base, next);
  return finish(
    { results },
    results.map((item) => item.id),
  );
}
