import type { WorkspaceSnapshot } from './context/AppContext';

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
}

export interface LocalRecoveryView {
  revision: number;
  checkpoint: LocalRecoverySummary | null;
}

export type LocalRecoveryPreview = LocalRecoveryView & { rendererRevision: number };

export interface LocalRecoverySlot {
  version: 1;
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

function decodeStudyData(json: string): RecoveryStudyData {
  if (json.length > LOCAL_RECOVERY_MAX_BYTES || new TextEncoder().encode(json).byteLength > LOCAL_RECOVERY_MAX_BYTES) {
    throw new Error('Local checkpoints can store up to 25 MB of study records.');
  }
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw badData(); }
  if (!object(value) || !exactKeys(value, dataKeys)) throw badData();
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
  return data;
}

export function localRecoverySummary(slot: LocalRecoverySlot): LocalRecoverySummary {
  const data = decodeStudyData(slot.payloadJson);
  return {
    id: slot.id, capturedAt: slot.capturedAt, kind: slot.kind,
    subjects: data.subjects.length, tasks: data.tasks.length, sessions: data.sessions.length,
    goals: data.goals.length, notes: data.notes.length,
  };
}

export function readLocalRecoverySlot(raw: unknown): LocalRecoverySlot | null {
  if (raw === undefined) return null;
  if (!object(raw) || !exactKeys(raw, ['version', 'id', 'capturedAt', 'kind', 'payloadJson']) ||
      raw.version !== 1 || !validId(raw.id) || !finite(raw.capturedAt) ||
      raw.capturedAt <= 0 || raw.capturedAt > 8.64e15 ||
      (raw.kind !== 'checkpoint' && raw.kind !== 'before-restore') || typeof raw.payloadJson !== 'string') {
    throw badData();
  }
  return raw as unknown as LocalRecoverySlot;
}

export function makeLocalRecoverySlot(
  snapshot: WorkspaceSnapshot, id: string, capturedAt: number, kind: LocalRecoverySlot['kind'],
): LocalRecoverySlot {
  if (snapshot.legacyArchive) throw new Error(LOCAL_RECOVERY_LEGACY_UNSUPPORTED);
  const data = Object.fromEntries(dataKeys.map(key => [key, snapshot[key]]));
  data.removedOccurrences ??= [];
  data.cardReviews ??= {};
  data.rewardLedger ??= {};
  const slot = readLocalRecoverySlot({ version: 1, id, capturedAt, kind, payloadJson: JSON.stringify(data) })!;
  decodeStudyData(slot.payloadJson);
  return slot;
}

export function applyLocalRecoverySlot(slot: LocalRecoverySlot, current: WorkspaceSnapshot): WorkspaceSnapshot {
  if (current.legacyArchive) throw new Error(LOCAL_RECOVERY_LEGACY_UNSUPPORTED);
  // Keep the live account, preferences, focus clock and unrelated metadata exactly as-is.
  // The checkpoint has no fields that can replace them.
  return { ...current, ...decodeStudyData(slot.payloadJson) };
}

export function localRecoveryHasEngagedFocus(snapshot: WorkspaceSnapshot): boolean {
  const timer = snapshot.focusClock?.timer;
  return Boolean(timer && (timer.running || timer.pausedFocus || timer.elapsedSeconds > 0 ||
    timer.completionModalOpen || timer.phase === 'break' || timer.startedAtMs !== undefined));
}
