import type { WorkspaceSnapshot } from './domain/workspaceTypes';
import { localRecoveryHasEngagedFocus, LOCAL_RECOVERY_FOCUS } from './localRecovery';

const FORMAT = 'studyflow-portable-study-backup';
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5000;
const INVALID = 'This is not a valid StudyFlow portable study backup. Choose a version 1 backup exported with Download study backup.';
const OUTSIDE = 'This workspace has recurring calendar rules or imported legacy data. Version 1 only supports one-off calendar entries.';
const DEPENDENT = 'This workspace already has study resources or history that could lose their links. Restore this file in a new workspace instead.';

const keys = ['subjects', 'tasks', 'sessions', 'goals'] as const;
type Graph = Pick<WorkspaceSnapshot, typeof keys[number]>;
type Validator = (value: unknown) => boolean;
type Row = Record<string, unknown>;
type Schema = { required: Record<string, Validator>; optional?: Record<string, Validator> };

const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' && value.length <= 20000;
const id = (value: unknown) => typeof value === 'string' && value.length >= 1 && value.length <= 512 &&
  !['__proto__', 'constructor', 'prototype'].includes(value) && !/[\u0000-\u001f]/u.test(value);
const reference = (value: unknown) => value === '' || id(value);
const bool = (value: unknown) => typeof value === 'boolean';
const range = (min: number, max: number): Validator => value =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const exact = (...values: unknown[]): Validator => value => values.includes(value);
const date: Validator = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const utc = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+utc) && utc.toISOString().slice(0, 10) === value;
};
const dateOrEmpty: Validator = value => value === '' || date(value);
const timestamp: Validator = value => typeof value === 'string' && value.length <= 40 &&
  /^\d{4}-\d{2}-\d{2}T/u.test(value) && date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
const dateOrTime: Validator = value => date(value) || timestamp(value);

function readRow(value: unknown, schema: Schema, importing: boolean): Row {
  if (!object(value)) throw new Error(INVALID);
  const { required, optional = {} } = schema;
  if (importing && Object.keys(value).some(key => !Object.hasOwn(required, key) && !Object.hasOwn(optional, key))) {
    throw new Error(INVALID);
  }
  const row: Row = {};
  for (const [key, validate] of Object.entries(required)) {
    if (!Object.hasOwn(value, key) || !validate(value[key])) throw new Error(INVALID);
    row[key] = value[key];
  }
  for (const [key, validate] of Object.entries(optional)) {
    if (!Object.hasOwn(value, key) || value[key] === undefined && !importing) continue;
    if (!validate(value[key])) throw new Error(INVALID);
    row[key] = value[key];
  }
  return row;
}

function many(value: unknown, read: (item: unknown) => Row): Row[] {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw new Error(INVALID);
  const rows = value.map(read);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error(INVALID);
  return rows;
}

const unit: Schema = { required: { id, title: text }, optional: { archived: bool } };
const topic: Schema = {
  required: { id, title: text, completed: bool, difficulty: exact('easy', 'medium', 'hard'),
    confidence: range(1, 5), revisionStatus: exact('not_started', 'in_review', 'mastered') },
};
const subtask: Schema = { required: { id, title: text, done: bool } };
const milestone: Schema = { required: { id, label: text, date: dateOrEmpty, done: bool }, optional: { taskId: id } };
const alarms: Schema = { required: { advanceNoticeMin: exact(0, 10, 15), ringAtStart: bool, remindAtBedtime: bool, wakeAtEnd: bool } };

export function readPortableGraph(value: unknown, importing: boolean, version: 1 | 2 = 1): Graph {
  if (!object(value) || (importing && (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))))) {
    throw new Error(INVALID);
  }
  const subject = (input: unknown) => {
    const row = readRow(input, {
      required: { id, code: text, name: text, instructor: text, color: input => typeof input === 'string' && /^#[a-f\d]{6}$/iu.test(input),
        icon: exact('code', 'sigma', 'flask', 'brain', 'chart'), totalHours: range(0, 1_000_000),
        weeklyTargetHours: range(0, 168), lastStudied: text, nextExamDate: dateOrEmpty, nextExamTitle: text,
        currentGrade: text, targetGrade: text, chapters: Array.isArray },
      optional: { units: Array.isArray, archived: bool },
    }, importing);
    if (row.units !== undefined) row.units = many(row.units, input => readRow(input, unit, importing));
    const units = new Set(((row.units ?? []) as Row[]).map(unit => unit.id));
    row.chapters = many(row.chapters, input => {
      const chapter = readRow(input, { required: { id, title: text, topics: Array.isArray }, optional: { unitId: id, archived: bool } }, importing);
      if (chapter.unitId !== undefined && !units.has(chapter.unitId)) throw new Error(INVALID);
      return { ...chapter, topics: many(chapter.topics, row => readRow(row, topic, importing)) };
    });
    return row;
  };
  const subjects = many(value.subjects, subject);
  const tasks = many(value.tasks, input => {
    const row = readRow(input, {
      required: { id, title: text, subjectId: reference, dueDate: dateOrEmpty, dueLabel: text,
        priority: exact('high', 'medium', 'low'), status: exact('todo', 'in_progress', 'review', 'done'),
        estimatedMinutes: range(0, 100_000), description: text, subtasks: Array.isArray },
    }, importing);
    return { ...row, subtasks: many(row.subtasks, sub => readRow(sub, subtask, importing)) };
  });
  const sessions = many(value.sessions, input => {
    const row = readRow(input, {
      required: { id, title: text, subjectId: reference, dayIndex: exact(0, 1, 2, 3, 4, 5, 6), date,
        startHour: value => range(0, 24)(value) && value !== 24, durationHours: range(1 / 60, 24),
        status: exact('upcoming', 'completed', 'missed') },
      optional: { linkedTaskId: id, countsTowardStudy: bool, blockType: exact('study', 'class', 'sleep', 'free'),
        alarms: object, recurring: version === 1 ? exact(false) : bool, location: text,
        ...(version === 1 ? { notes: text } : {}) },
    }, importing);
    if (row.dayIndex !== (new Date(row.date + 'T00:00:00Z').getUTCDay() + 6) % 7) throw new Error(INVALID);
    if (row.alarms !== undefined) row.alarms = readRow(row.alarms, alarms, importing);
    return row;
  });
  const goals = many(value.goals, input => {
    const row = readRow(input, {
      required: { id, title: text, category: exact('daily', 'weekly', 'subject', 'tasks', 'syllabus', 'revision'),
        current: range(0, 1_000_000), target: range(0, 1_000_000), unit: text, deadline: dateOrEmpty, milestones: Array.isArray },
      optional: { subjectId: reference, createdAt: dateOrTime, completedAt: dateOrTime },
    }, importing);
    return { ...row, milestones: many(row.milestones, step => readRow(step, milestone, importing)) };
  });
  const subjectIds = new Set(subjects.map(row => row.id));
  const taskIds = new Set(tasks.map(row => row.id));
  const subjectExists = (sid: unknown) => sid === '' || subjectIds.has(sid);
  if (!tasks.every(row => subjectExists(row.subjectId)) || !sessions.every(row => subjectExists(row.subjectId) &&
      (row.linkedTaskId === undefined || taskIds.has(row.linkedTaskId))) || !goals.every(row =>
      (row.subjectId === undefined || subjectExists(row.subjectId)) &&
      (row.milestones as Row[]).every(step => step.taskId === undefined || taskIds.has(step.taskId)))) {
    throw new Error(INVALID);
  }
  return { subjects, tasks, sessions, goals } as unknown as Graph;
}

export function portableRecordCounts(graph: Graph) {
  return {
    subjects: graph.subjects.length, tasks: graph.tasks.length, sessions: graph.sessions.length, goals: graph.goals.length,
    units: graph.subjects.reduce((n, row) => n + (row.units?.length ?? 0), 0),
    chapters: graph.subjects.reduce((n, row) => n + row.chapters.length, 0),
    subtasks: graph.tasks.reduce((n, row) => n + row.subtasks.length, 0),
    milestones: graph.goals.reduce((n, row) => n + row.milestones.length, 0),
  };
}
export type PortableCounts = ReturnType<typeof portableRecordCounts>;
type ReviewedRow = Readonly<{ id: string; label: string; date?: string }>;
export type PortableReviewedItems = Readonly<Record<(typeof keys)[number], readonly ReviewedRow[]>>;
export interface PortableRestorePreview {
  readonly createdAt: number;
  readonly incoming: PortableCounts;
  readonly current: PortableCounts;
  readonly items: PortableReviewedItems;
}
export interface PortableBackupControls {
  download: () => void;
  prepare: (file: File) => Promise<PortableRestorePreview>;
  confirm: (preview: PortableRestorePreview) => Promise<import('./localRecovery').LocalRecoveryView>;
  cancel: (preview: PortableRestorePreview) => void;
}

const bounded = (json: string) => {
  if (json.length > MAX_BYTES || new TextEncoder().encode(json).byteLength > MAX_BYTES) {
    throw new Error('Portable study backups can be up to 5 MB.');
  }
};
function readFileContent(json: string) {
  bounded(json);
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error(INVALID); }
  const head = readRow(raw, {
    required: { format: exact(FORMAT), version: exact(1), createdAt: value =>
      Number.isSafeInteger(value) && range(1, 8.64e15)(value), data: object },
  }, true);
  return { createdAt: head.createdAt as number, data: readPortableGraph(head.data, true) };
}

function checkOneOff(snapshot: WorkspaceSnapshot) {
  if (snapshot.legacyArchive || snapshot.removedOccurrences?.length || snapshot.sessions.some(row => row.recurring)) throw new Error(OUTSIDE);
}
export function createPortableStudyBackup(snapshot: WorkspaceSnapshot, createdAt: number) {
  checkOneOff(snapshot);
  const json = JSON.stringify({ format: FORMAT, version: 1, createdAt, data: readPortableGraph(snapshot, false) });
  bounded(json);
  return json;
}
export async function readPortableStudyBackup(file: Pick<File, 'size' | 'arrayBuffer'>) {
  if (file.size > MAX_BYTES) throw new Error('Portable study backups can be up to 5 MB.');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error('Portable study backups can be up to 5 MB.');
  let json: string;
  try { json = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error(INVALID); }
  const { createdAt, data } = readFileContent(json);
  // Preserve these validated bytes independently of file input, live UI or workspace objects.
  const freezeRows = (rows: ReviewedRow[]) => Object.freeze(rows.map(row => Object.freeze(row)));
  const items: PortableReviewedItems = Object.freeze({
    subjects: freezeRows(data.subjects.map(row => ({ id: row.id, label: row.name }))),
    tasks: freezeRows(data.tasks.map(row => ({ id: row.id, label: row.title, date: row.dueDate }))),
    sessions: freezeRows(data.sessions.map(row => ({ id: row.id, label: row.title, date: row.date }))),
    goals: freezeRows(data.goals.map(row => ({ id: row.id, label: row.title, date: row.deadline }))),
  });
  return { json, createdAt, incoming: portableRecordCounts(data), items };
}
function checkPortableDestination(current: WorkspaceSnapshot) {
  checkOneOff(current);
  if (current.notes.length || current.flashcards.length || current.quizzes.length || current.exams.length ||
      current.focusHistory.length || current.notifications.length || current.challenges.length ||
      current.folders.some(row => row.id !== 'notes' || Boolean(row.subjectId || row.unitId)) ||
      current.decks.some(row => row.id !== 'review' || Boolean(row.subjectId)) ||
      Object.keys(current.cardReviews ?? {}).length || Object.keys(current.rewardLedger ?? {}).length || current.xpPoints) {
    throw new Error(DEPENDENT);
  }
}
export function previewPortableStudyBackup(current: WorkspaceSnapshot) {
  checkPortableDestination(current);
  return portableRecordCounts(current);
}
const PORTABLE_UNDO_PREFIX = 'portable-file-';
export function isPortableUndoCheckpoint(id: string) {
  return id.startsWith(PORTABLE_UNDO_PREFIX);
}
export function makePortableUndoId() {
  return PORTABLE_UNDO_PREFIX + crypto.randomUUID();
}

function replacePortableGraph(data: Graph, current: WorkspaceSnapshot): WorkspaceSnapshot {
  checkPortableDestination(current);
  if (localRecoveryHasEngagedFocus(current)) throw new Error(LOCAL_RECOVERY_FOCUS);
  const next = { ...current, subjects: data.subjects, tasks: data.tasks, sessions: data.sessions, goals: data.goals };
  const clock = next.focusClock;
  if (clock) {
    const timer = clock.timer;
    const oldSubject = current.subjects.find(row => row.id === timer.subjectId);
    const newSubject = data.subjects.find(row => row.id === timer.subjectId);
    const oldSession = current.sessions.find(row => row.id === timer.calendarSessionId);
    const newSession = data.sessions.find(row => row.id === timer.calendarSessionId);
    const sameSubject = !timer.subjectId || Boolean(oldSubject && newSubject &&
      oldSubject.name === newSubject.name && oldSubject.code === newSubject.code);
    const sameSession = !timer.calendarSessionId || Boolean(oldSession && newSession &&
      oldSession.title === newSession.title && oldSession.subjectId === newSession.subjectId &&
      oldSession.date === newSession.date && oldSession.startHour === newSession.startHour &&
      oldSession.durationHours === newSession.durationHours);
    if (!sameSubject || !sameSession) {
      // Keep the idle clock and duration settings, not a removed or changed
      // association. A coincidentally reused ID does not prove the same scope.
      next.focusClock = { ...clock, timer: { ...timer, taskTitle: '', calendarSessionId: null,
        subjectId: sameSubject ? timer.subjectId : '' } };
    }
  }
  return next;
}

export function applyPortableStudyBackup(json: string, current: WorkspaceSnapshot): WorkspaceSnapshot {
  return replacePortableGraph(readFileContent(json).data, current);
}

export function undoPortableStudyBackup(checkpoint: WorkspaceSnapshot, current: WorkspaceSnapshot): WorkspaceSnapshot {
  // The same-browser checkpoint already validated its original local data.
  // Restore only this file format's graph, never unrelated new study data.
  return replacePortableGraph(checkpoint, current);
}
