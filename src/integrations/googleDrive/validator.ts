import { canonicalJsonSha256 } from '../../assistant/pdfNoteContinuation';
import type { WorkspaceSnapshot } from '../../context/AppContext';
import {
  computeAccountSubHash,
  computeWorkspaceStats,
  isValidBase64Data,
  utf8ByteLength,
} from './serializer';
import {
  DEFAULT_MAX_DRIVE_BACKUP_BYTES,
  DRIVE_BACKUP_FORMAT,
  DRIVE_BACKUP_SCHEMA_VERSION,
  DriveBackupError,
  type BackupWorkspaceStats,
  type SanitizedBackupWorkspace,
  type StudyFlowBackupEnvelopeV1,
} from './types';

const VALID_THEMES = new Set(['light', 'dark', 'midnight', 'ocean', 'forest', 'warm', 'mist', 'plum', 'espresso']);
const VALID_DENSITIES = new Set(['compact', 'comfortable']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}

function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isClockTime(value: unknown): boolean {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isLegacyId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isAlarmSettings(value: unknown): boolean {
  return isPlainObject(value) && [0, 10, 15].some(minutes => minutes === value.advanceNoticeMin)
    && typeof value.ringAtStart === 'boolean' && typeof value.remindAtBedtime === 'boolean'
    && typeof value.wakeAtEnd === 'boolean';
}

function hasValidScheduleOptions(row: Record<string, unknown>): boolean {
  return (row.blockType == null || ['study', 'class', 'sleep', 'free'].some(type => type === row.blockType))
    && (row.countsTowardStudy == null || typeof row.countsTowardStudy === 'boolean')
    && (row.alarms == null || isAlarmSettings(row.alarms))
    && (row.location == null || typeof row.location === 'string')
    && (row.notes == null || typeof row.notes === 'string');
}

function isTask(row: unknown): boolean {
  return isPlainObject(row) && isNonemptyString(row.id) && typeof row.title === 'string'
    && typeof row.subjectId === 'string' && (row.dueDate === '' || isIsoDay(row.dueDate))
    && typeof row.dueLabel === 'string' && typeof row.description === 'string'
    && ['high', 'medium', 'low'].some(priority => priority === row.priority)
    && ['todo', 'in_progress', 'review', 'done'].some(status => status === row.status)
    && typeof row.estimatedMinutes === 'number' && Number.isFinite(row.estimatedMinutes)
    && row.estimatedMinutes >= 0 && Array.isArray(row.subtasks)
    && row.subtasks.every(subtask => isPlainObject(subtask) && isNonemptyString(subtask.id)
      && typeof subtask.title === 'string' && typeof subtask.done === 'boolean');
}

function isSession(row: unknown): boolean {
  return isPlainObject(row) && isNonemptyString(row.id) && typeof row.title === 'string'
    && typeof row.subjectId === 'string' && isIsoDay(row.date)
    && typeof row.dayIndex === 'number' && Number.isInteger(row.dayIndex)
    && row.dayIndex >= 0 && row.dayIndex <= 6
    && typeof row.startHour === 'number' && row.startHour >= 0 && row.startHour < 24
    && typeof row.durationHours === 'number' && row.durationHours > 0 && row.durationHours <= 24
    && ['upcoming', 'completed', 'missed'].some(status => status === row.status)
    && (row.recurring === undefined || typeof row.recurring === 'boolean')
    && hasValidScheduleOptions(row);
}

function isRecurrenceRule(row: unknown): boolean {
  return isPlainObject(row) && isLegacyId(row.id) && typeof row.title === 'string'
    && typeof row.weekdays === 'string' && /^\s*[0-6](?:\s*,\s*[0-6])*\s*$/.test(row.weekdays)
    && (row.valid_from == null || row.valid_from === '' || isIsoDay(row.valid_from))
    && (row.valid_until == null || row.valid_until === '' || isIsoDay(row.valid_until))
    && (!row.valid_from || !row.valid_until || String(row.valid_from) <= String(row.valid_until))
    && isClockTime(row.start_time) && (isClockTime(row.end_time) || row.end_time === '24:00')
    && (row.subject_id == null || isLegacyId(row.subject_id))
    && (row.studyflowSubjectId == null || typeof row.studyflowSubjectId === 'string')
    && hasValidScheduleOptions(row);
}

function validateRecords(value: unknown, label: string, isValid: (row: unknown) => boolean): void {
  if (!Array.isArray(value) || !value.every(isValid)) {
    throw new DriveBackupError('corrupt_payload', `Backup contains invalid ${label}.`);
  }
}

function validateLegacyArchive(archive: unknown): void {
  if (!isPlainObject(archive)) {
    throw new DriveBackupError('corrupt_payload', 'Backup contains an invalid legacy archive.');
  }
  if (archive.tasks !== undefined) {
    validateRecords(archive.tasks, 'legacy tasks', row => isPlainObject(row)
      && isLegacyId(row.id) && typeof row.title === 'string'
      && (row.subject_id == null || isLegacyId(row.subject_id))
      && (row.due_date == null || row.due_date === '' || isIsoDay(row.due_date))
      && (row.completed == null || typeof row.completed === 'boolean' || row.completed === 0 || row.completed === 1));
  }
  if (archive.recurring_events !== undefined) {
    validateRecords(archive.recurring_events, 'recurrence rules', isRecurrenceRule);
  }
  if (archive.recurrence_exceptions !== undefined) {
    validateRecords(archive.recurrence_exceptions, 'recurrence exceptions', row => isPlainObject(row)
      && isLegacyId(row.series_id) && isIsoDay(row.date));
  }
  if (archive.recurrence_overrides !== undefined) {
    validateRecords(archive.recurrence_overrides, 'recurrence overrides', row => isPlainObject(row)
      && isLegacyId(row.series_id) && isIsoDay(row.occurrence_date) && isIsoDay(row.scheduled_date)
      && isClockTime(row.start_time) && (isClockTime(row.end_time) || row.end_time === '24:00'));
  }
}

export function validateBackupPayloadShape(payload: unknown): asserts payload is SanitizedBackupWorkspace {
  if (!isPlainObject(payload)) {
    throw new DriveBackupError('corrupt_payload', 'Backup payload is missing or not an object.');
  }
  if (typeof payload.theme !== 'string' || !VALID_THEMES.has(payload.theme)) {
    throw new DriveBackupError('corrupt_payload', 'Backup workspace theme is invalid.');
  }
  if (typeof payload.density !== 'string' || !VALID_DENSITIES.has(payload.density)) {
    throw new DriveBackupError('corrupt_payload', 'Backup workspace density is invalid.');
  }
  if (typeof payload.accentColor !== 'string' || !payload.accentColor.trim()) {
    throw new DriveBackupError('corrupt_payload', 'Backup workspace accentColor is invalid.');
  }

  const requiredArrays = [
    'dashboardWidgets',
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
    'challenges',
    'notifications',
  ] as const;

  for (const key of requiredArrays) {
    if (!Array.isArray(payload[key])) {
      throw new DriveBackupError('corrupt_payload', `Backup payload is missing required list "${key}".`);
    }
  }

  if (!isPlainObject(payload.preferences)) {
    throw new DriveBackupError('corrupt_payload', 'Backup payload is missing preferences.');
  }

  validateRecords(payload.tasks, 'tasks or subtasks', isTask);
  validateRecords(payload.sessions, 'study sessions', isSession);
  if (payload.legacyArchive !== undefined) validateLegacyArchive(payload.legacyArchive);
  if (payload.removedOccurrences !== undefined) {
    validateRecords(payload.removedOccurrences, 'removed occurrences', isNonemptyString);
  }

  // Validate every note with an embedded PDF has well-formed base64 bytes so restore never corrupts PDFs.
  for (const note of payload.notes as unknown[]) {
    if (!isPlainObject(note) || typeof note.id !== 'string' || typeof note.title !== 'string') {
      throw new DriveBackupError('corrupt_payload', 'Backup contains an invalid note record.');
    }
    if (note.pdf !== undefined) {
      if (!isPlainObject(note.pdf) || typeof note.pdf.name !== 'string' || !isValidBase64Data(note.pdf.data)) {
        throw new DriveBackupError(
          'corrupt_payload',
          `Backup note "${note.title}" contains unreadable or truncated PDF bytes.`,
        );
      }
      if (!Array.isArray(note.pdf.marks)) {
        throw new DriveBackupError('corrupt_payload', `Backup PDF note "${note.title}" has invalid marks.`);
      }
    }
  }
}

export interface ValidatedBackupResult {
  envelope: StudyFlowBackupEnvelopeV1;
  byteLength: number;
  computedStats: BackupWorkspaceStats;
}

/**
 * Validates downloaded backup text strictly in memory without touching local storage.
 * Enforces size bounds, JSON syntax, format/schema compatibility, structural integrity,
 * PDF base64 validity, SHA-256 payload checksum, and account binding (`subHash`).
 */
export function parseAndValidateDriveBackup(input: {
  rawContent: string;
  expectedAccountSub: string;
  maxBytes?: number;
}): ValidatedBackupResult {
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_DRIVE_BACKUP_BYTES;
  const byteLength = utf8ByteLength(input.rawContent);
  if (byteLength > maxBytes) {
    throw new DriveBackupError(
      'size_limit_exceeded',
      'Downloaded backup exceeds StudyFlow’s maximum supported backup size and cannot be restored.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawContent);
  } catch {
    throw new DriveBackupError(
      'corrupt_json',
      'This backup file is not valid JSON and may be damaged. No local data was changed.',
    );
  }

  if (!isPlainObject(parsed)) {
    throw new DriveBackupError('corrupt_payload', 'Backup envelope is malformed. No local data was changed.');
  }

  if (parsed.format !== DRIVE_BACKUP_FORMAT) {
    throw new DriveBackupError(
      'corrupt_payload',
      'Unrecognized backup format. Choose a StudyFlow Drive backup snapshot.',
    );
  }

  const schemaVersion = parsed.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new DriveBackupError('unsupported_schema', 'Backup schema version is invalid.');
  }
  if (schemaVersion > DRIVE_BACKUP_SCHEMA_VERSION) {
    throw new DriveBackupError(
      'unsupported_schema',
      `This backup requires a newer StudyFlow version (schema v${schemaVersion}; this app supports v${DRIVE_BACKUP_SCHEMA_VERSION}).`,
    );
  }

  if (typeof parsed.backupId !== 'string' || !parsed.backupId.trim()) {
    throw new DriveBackupError('corrupt_payload', 'Backup envelope is missing its backupId.');
  }
  if (typeof parsed.createdAt !== 'string' || !parsed.createdAt.trim()) {
    throw new DriveBackupError('corrupt_payload', 'Backup envelope is missing its timestamp.');
  }
  if (typeof parsed.payloadSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(parsed.payloadSha256)) {
    throw new DriveBackupError('corrupt_payload', 'Backup envelope is missing a valid SHA-256 checksum.');
  }

  if (!isPlainObject(parsed.accountBinding) || typeof parsed.accountBinding.subHash !== 'string') {
    throw new DriveBackupError('corrupt_payload', 'Backup envelope is missing account binding metadata.');
  }

  const expectedSubHash = computeAccountSubHash(input.expectedAccountSub);
  if (parsed.accountBinding.subHash !== expectedSubHash) {
    throw new DriveBackupError(
      'wrong_account',
      'This backup belongs to a different Google account and cannot be restored into the current session.',
    );
  }

  validateBackupPayloadShape(parsed.payload);

  const recomputedSha = canonicalJsonSha256(parsed.payload);
  if (recomputedSha !== parsed.payloadSha256) {
    throw new DriveBackupError(
      'checksum_mismatch',
      'Backup integrity check failed (SHA-256 mismatch). The file may have been corrupted. No local data was changed.',
    );
  }

  const computedStats = computeWorkspaceStats(parsed.payload);
  const envelope: StudyFlowBackupEnvelopeV1 = {
    format: DRIVE_BACKUP_FORMAT,
    schemaVersion: DRIVE_BACKUP_SCHEMA_VERSION,
    backupId: parsed.backupId,
    createdAt: parsed.createdAt,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : 'unknown',
    accountBinding: { subHash: parsed.accountBinding.subHash },
    stats: computedStats,
    payloadSha256: parsed.payloadSha256,
    payload: parsed.payload,
  };

  return { envelope, byteLength, computedStats };
}

export function isWorkspaceNonEmpty(workspace: WorkspaceSnapshot): boolean {
  return (
    workspace.subjects.length > 0 ||
    workspace.tasks.length > 0 ||
    workspace.sessions.length > 0 ||
    workspace.notes.length > 0 ||
    workspace.goals.length > 0 ||
    workspace.flashcards.length > 0 ||
    workspace.exams.length > 0 ||
    workspace.quizzes.length > 0 ||
    workspace.focusHistory.length > 0
  );
}
