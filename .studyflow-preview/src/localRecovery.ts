import { legacyOccurrences, type LegacyArchive } from './desktop/legacy';
import type { StudySession } from './types/studyflow';
import type { WorkspaceSnapshot } from './domain/workspaceTypes';

// This account-local sidecar is not a portable import format, and contains no preferences,
// auth/cloud metadata, current focus timer, Pip state or earlier checkpoint.
const collectionKeys = [
  'subjects', 'tasks', 'sessions', 'goals', 'folders', 'notes', 'decks', 'flashcards', 'exams',
  'quizzes', 'focusHistory', 'challenges', 'notifications',
] as const;
const dataKeys = [...collectionKeys, 'removedOccurrences', 'cardReviews', 'rewardLedger', 'xpPoints'] as const;
type RecoveryStudyData = Required<Pick<WorkspaceSnapshot, (typeof dataKeys)[number]>>;
export const LOCAL_RECOVERY_MAX_BYTES = 25 * 1024 * 1024;
export const LOCAL_RECOVERY_LEGACY_UNSUPPORTED =
  'Local recovery is not available for workspaces with imported legacy schedules.';
export const LOCAL_RECOVERY_STALE =
  'This workspace changed after you opened the review. Open a fresh restore preview before trying again.';
export const LOCAL_RECOVERY_STALE_TAB =
  'This workspace changed in another tab. Export any unsaved changes and reload before using local recovery.';
export const LOCAL_RECOVERY_FOCUS =
  'Finish or reset your running or paused focus timer before using local recovery.';
export const LOCAL_RECOVERY_RELOAD =
  'The restore was saved, but this tab changed during the operation. Reload before editing so the saved restore is not overwritten.';

export interface LocalRecoverySummary {
  id: string;
  capturedAt: number;
  kind: 'checkpoint' | 'before-restore';
  subjects: number;
  tasks: number;
  sessions: number;
  goals: number;
  notes: number;
  recurringSeries?: number;
}

export interface LocalRecoveryView {
  revision: number;
  checkpoint: LocalRecoverySummary | null;
  currentRecurringSeries?: number;
}

export type LocalRecoveryPreview = LocalRecoveryView & { rendererRevision: number };

export interface LocalRecoverySlot {
  version: 1 | 2;
  id: string;
  capturedAt: number;
  kind: LocalRecoverySummary['kind'];
  payloadJson: string;
}

export interface BrowserLocalRecovery {
  inspect: () => Promise<LocalRecoveryView>;
  write: (request: ({
    kind: 'capture';
    snapshot: WorkspaceSnapshot;
  } | {
    kind: 'swap';
    expectedRevision: number;
    checkpointId: string;
  } | {
    kind: 'restore-file';
    expectedRevision: number;
    json: string;
    snapshot: WorkspaceSnapshot;
  }) & { verify: () => void }) => Promise<{
    view: LocalRecoveryView;
    replacement?: WorkspaceSnapshot;
  }>;
}

export interface LocalRecoveryControls {
  restored?: { source: 'file' | 'checkpoint', acknowledge: () => void };
  status: () => Promise<LocalRecoveryView>;
  capture: () => Promise<LocalRecoveryView>;
  prepareRestore: () => Promise<LocalRecoveryPreview>;
  restore: (preview: LocalRecoveryPreview) => Promise<LocalRecoveryView>;
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 512;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const badData = () => new Error('This checkpoint has invalid study records and cannot be restored.');

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const archiveKeys = ['recurring_events', 'recurrence_exceptions', 'recurrence_overrides', 'tasks'] as const;
const requiredRuleKeys = ['id', 'title', 'weekdays', 'valid_from', 'start_time', 'end_time', 'subject_id', 'studyflowSubjectId'];
const optionalRuleKeys = ['valid_until', 'blockType', 'countsTowardStudy', 'alarms', 'location', 'notes'];
const clockText = (value: unknown) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const dateText = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  finite(Date.parse(value + 'T00:00:00Z')) &&
  new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const validAlarms = (value: unknown) => object(value) &&
  exactKeys(value, ['advanceNoticeMin', 'ringAtStart', 'remindAtBedtime', 'wakeAtEnd']) &&
  [0, 10, 15].some(n => n === value.advanceNoticeMin) &&
  typeof value.ringAtStart === 'boolean' && typeof value.remindAtBedtime === 'boolean' &&
  typeof value.wakeAtEnd === 'boolean';

// The planner uses a legacy-named field for its own rules. Only its exact
// shape is supported here; imported records are never reinterpreted.
function validatedArchive(value: unknown, subjects: WorkspaceSnapshot['subjects']): LegacyArchive {
  const fail = () => new Error(LOCAL_RECOVERY_LEGACY_UNSUPPORTED);
  if (!object(value) || !exactKeys(value, archiveKeys) ||
      !archiveKeys.slice(1).every(key => Array.isArray(value[key]) && value[key].length === 0) ||
      !Array.isArray(value.recurring_events)) throw fail();
  const ids = new Set<number>();
  const known = new Set(subjects.map(subject => subject.id));
  for (const rule of value.recurring_events) {
    if (!object(rule) || !requiredRuleKeys.every(key => Object.hasOwn(rule, key)) ||
        Object.keys(rule).some(key => !requiredRuleKeys.includes(key) && !optionalRuleKeys.includes(key)) ||
        typeof rule.id !== 'number' || !Number.isSafeInteger(rule.id) || rule.id < 1 || ids.has(rule.id) ||
        typeof rule.title !== 'string' || typeof rule.weekdays !== 'string' ||
        !/^[0-6](,[0-6])*$/.test(rule.weekdays) ||
        new Set(rule.weekdays.split(',')).size !== rule.weekdays.split(',').length ||
        !dateText(rule.valid_from) || (rule.valid_until !== undefined && (!dateText(rule.valid_until) || String(rule.valid_until) < String(rule.valid_from))) || !clockText(rule.start_time) || !clockText(rule.end_time) ||
        rule.subject_id !== null || typeof rule.studyflowSubjectId !== 'string' ||
        (rule.studyflowSubjectId !== '' && !known.has(rule.studyflowSubjectId)) ||
        (rule.blockType !== undefined && !['study', 'class', 'sleep', 'free'].some(kind => kind === rule.blockType)) ||
        (rule.countsTowardStudy !== undefined && typeof rule.countsTowardStudy !== 'boolean') ||
        (rule.alarms !== undefined && !validAlarms(rule.alarms)) ||
        (rule.location !== undefined && typeof rule.location !== 'string') ||
        (rule.notes !== undefined && typeof rule.notes !== 'string')) throw fail();
    ids.add(rule.id);
  }
  return value as LegacyArchive;
}

const occurrenceId = /^legacy-series-([1-9]\d*)-(\d{4}-\d{2}-\d{2})$/;
function validateOccurrenceLinks(archive: LegacyArchive, sessions: WorkspaceSnapshot['sessions'], removed: string[]) {
  const ids = new Set(archive.recurring_events.map(rule => String(rule.id)));
  const belongs = (id: string) => {
    const match = occurrenceId.exec(id);
    return Boolean(match && ids.has(match[1]) && dateText(match[2]));
  };
  if (!removed.every(belongs) || new Set(removed).size !== removed.length ||
      !sessions.every(row => !row.id.startsWith('legacy-series-') || belongs(row.id))) throw badData();
}

export function localRecoveryRecurringSeries(snapshot: WorkspaceSnapshot): number {
  if (snapshot.legacyArchive === undefined) return 0;
  const archive = validatedArchive(snapshot.legacyArchive, snapshot.subjects);
  validateOccurrenceLinks(archive, snapshot.sessions, snapshot.removedOccurrences ?? []);
  return archive.recurring_events.length;
}

type RecoverableData = RecoveryStudyData & { legacyArchive?: LegacyArchive };

function decodeStudyData(json: string, version: LocalRecoverySlot['version']): RecoverableData {
  if (json.length > LOCAL_RECOVERY_MAX_BYTES || new TextEncoder().encode(json).byteLength > LOCAL_RECOVERY_MAX_BYTES) {
    throw new Error('Local checkpoints can store up to 25 MB of study records.');
  }
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw badData(); }
  if (!object(value) || !exactKeys(value, version === 2 ? [...dataKeys, 'legacyArchive'] : dataKeys)) throw badData();
  for (const key of collectionKeys) {
    const rows = value[key];
    if (!Array.isArray(rows) || !rows.every(row => object(row) && validId(row.id)) ||
      new Set(rows.map(row => row.id)).size !== rows.length) throw badData();
  }
  const data = value as unknown as RecoveryStudyData;
  const subjectIds = new Set(data.subjects.map(row => row.id));
  const taskIds = new Set(data.tasks.map(row => row.id));
  const hasSubject = (value: unknown) => value === '' || (typeof value === 'string' && subjectIds.has(value));
  // The entire linked graph must move together. Accept intentionally unassigned rows,
  // but never restore a dangling planner/task/goal reference or an invalid calendar date.
  if (!data.subjects.every(subject => typeof subject.name === 'string' && Array.isArray(subject.chapters)) ||
      !data.tasks.every(task => typeof task.title === 'string' && typeof task.dueDate === 'string' &&
        Array.isArray(task.subtasks) && hasSubject(task.subjectId)) ||
      !data.sessions.every(session => typeof session.title === 'string' && hasSubject(session.subjectId) &&
        typeof session.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(session.date) &&
        finite(Date.parse(session.date + 'T00:00:00Z')) &&
        new Date(session.date + 'T00:00:00Z').toISOString().slice(0, 10) === session.date &&
        finite(session.startHour) && finite(session.durationHours) &&
        session.startHour >= 0 && session.startHour < 24 && session.durationHours > 0) ||
      !data.goals.every(goal => typeof goal.title === 'string' && (goal.subjectId === undefined || hasSubject(goal.subjectId)) &&
        finite(goal.current) && finite(goal.target) && Array.isArray(goal.milestones) &&
        goal.milestones.every(milestone => object(milestone) && validId(milestone.id) &&
          (milestone.taskId === undefined || (typeof milestone.taskId === 'string' && taskIds.has(milestone.taskId))))) ||
      !Array.isArray(data.removedOccurrences) || !data.removedOccurrences.every(value => typeof value === 'string') ||
      !object(data.cardReviews) || !object(data.rewardLedger) || !finite(data.xpPoints)) throw badData();
  if (version === 2) {
    try {
      const legacyArchive = validatedArchive(value.legacyArchive, data.subjects);
      validateOccurrenceLinks(legacyArchive, data.sessions, data.removedOccurrences);
      return { ...data, legacyArchive };
    }
    catch { throw badData(); }
  }
  return data;
}

export function localRecoverySummary(slot: LocalRecoverySlot): LocalRecoverySummary {
  const data = decodeStudyData(slot.payloadJson, slot.version);
  return {
    id: slot.id, capturedAt: slot.capturedAt, kind: slot.kind,
    subjects: data.subjects.length, tasks: data.tasks.length, sessions: data.sessions.length,
    goals: data.goals.length, notes: data.notes.length,
    ...(data.legacyArchive && { recurringSeries: data.legacyArchive.recurring_events.length }),
  };
}

export function readLocalRecoverySlot(raw: unknown): LocalRecoverySlot | null {
  if (raw === undefined) return null;
  if (!object(raw) || !exactKeys(raw, ['version', 'id', 'capturedAt', 'kind', 'payloadJson']) ||
      (raw.version !== 1 && raw.version !== 2) || !validId(raw.id) || !finite(raw.capturedAt) ||
      raw.capturedAt <= 0 || raw.capturedAt > 8.64e15 ||
      (raw.kind !== 'checkpoint' && raw.kind !== 'before-restore') || typeof raw.payloadJson !== 'string') {
    throw badData();
  }
  return raw as unknown as LocalRecoverySlot;
}

export function makeLocalRecoverySlot(
  snapshot: WorkspaceSnapshot, id: string, capturedAt: number, kind: LocalRecoverySlot['kind'],
): LocalRecoverySlot {
  localRecoveryRecurringSeries(snapshot);
  const data: Record<string, unknown> = Object.fromEntries(dataKeys.map(key => [key, snapshot[key]]));
  data.removedOccurrences ??= [];
  data.cardReviews ??= {};
  data.rewardLedger ??= {};
  if (snapshot.legacyArchive) data.legacyArchive = snapshot.legacyArchive;
  const slot = readLocalRecoverySlot({ version: snapshot.legacyArchive ? 2 : 1, id, capturedAt, kind, payloadJson: JSON.stringify(data) })!;
  decodeStudyData(slot.payloadJson, slot.version);
  return slot;
}

function findCalendarSelection(snapshot: WorkspaceSnapshot, id: string): StudySession | undefined {
  const saved = snapshot.sessions.find(row => row.id === id);
  if (saved) return saved;
  if (!snapshot.legacyArchive || snapshot.removedOccurrences?.includes(id)) return;
  const match = occurrenceId.exec(id);
  if (match && dateText(match[2])) return legacyOccurrences(snapshot.legacyArchive, [match[2]]).find(row => row.id === id);
}

const focusEligible = (row: StudySession | undefined): row is StudySession =>
  Boolean(row && row.status === 'upcoming' && row.countsTowardStudy !== false &&
    row.blockType !== 'sleep' && row.blockType !== 'free');

export function applyLocalRecoverySlot(slot: LocalRecoverySlot, current: WorkspaceSnapshot): WorkspaceSnapshot {
  localRecoveryRecurringSeries(current);
  const payload = decodeStudyData(slot.payloadJson, slot.version);
  // Keep live sign-in, settings, and unrelated metadata. A v1 restore clears
  // recurring rules, while an undo can recover the previous full calendar.
  const next = { ...current, ...payload, legacyArchive: payload.legacyArchive };
  const clock = current.focusClock;
  if (clock && !localRecoveryHasEngagedFocus(current)) {
    const timer = clock.timer;
    const beforeSubject = current.subjects.find(row => row.id === timer.subjectId);
    const afterSubject = next.subjects.find(row => row.id === timer.subjectId);
    const sameSubject = !timer.subjectId || Boolean(beforeSubject && afterSubject && !beforeSubject.archived && !afterSubject.archived &&
      beforeSubject.name === afterSubject.name && beforeSubject.code === afterSubject.code);
    const before = timer.calendarSessionId ? findCalendarSelection(current, timer.calendarSessionId) : undefined;
    const after = timer.calendarSessionId ? findCalendarSelection(next, timer.calendarSessionId) : undefined;
    const sameSession = !timer.calendarSessionId || (focusEligible(before) && focusEligible(after) &&
      before.title === after.title && before.date === after.date && before.startHour === after.startHour &&
      before.durationHours === after.durationHours && before.subjectId === after.subjectId);
    if (!sameSubject || !sameSession) {
      next.focusClock = { ...clock, timer: { ...timer, taskTitle: '', calendarSessionId: null,
        subjectId: sameSubject ? timer.subjectId : '' } };
    }
  }
  return next;
}

export function localRecoveryHasEngagedFocus(snapshot: WorkspaceSnapshot): boolean {
  const timer = snapshot.focusClock?.timer;
  return Boolean(timer && (timer.running || timer.pausedFocus || timer.elapsedSeconds > 0 ||
    timer.completionModalOpen || timer.phase === 'break' || timer.startedAtMs !== undefined));
}
