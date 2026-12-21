import { canonicalJsonSha256 } from '../../domain/canonicalJson';
import type { LegacyArchive, UserPreferences, WorkspaceSnapshot } from '../../domain/workspaceTypes';
import type { NoteItem } from '../../types/studyflow';
import {
  DEFAULT_MAX_DRIVE_BACKUP_BYTES,
  DRIVE_BACKUP_FORMAT,
  DRIVE_BACKUP_SCHEMA_VERSION,
  DriveBackupError,
  type BackupWorkspaceStats,
  type DriveBackupAppProperties,
  type SanitizedBackupWorkspace,
  type StudyFlowBackupEnvelopeV1,
} from './types';

const ALLOWED_LEGACY_TABLES = new Set([
  'subjects',
  'settings',
  'schedule_events',
  'recurring_events',
  'recurrence_exceptions',
  'recurrence_overrides',
  'study_sessions',
  'focus_intervals',
  'notes',
  'videos',
  'video_notes',
  'tasks',
  'learning_goals',
  'video_watch_history',
  'forest_plots',
  'forest_rewards',
]);

const SENSITIVE_KEY_RE = /(token|secret|apikey|api_key|password|credential|oauth|email|sub|journal|receipt|pip[_. -]?memory)/i;

const BASE64_CLEAN_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export function computeAccountSubHash(accountSub: string): string {
  const normalized = accountSub.trim();
  if (!normalized) {
    throw new DriveBackupError('revoked', 'A verified Google account is required for backup binding.');
  }
  return canonicalJsonSha256({ v: 1, purpose: 'studyflow-drive-account', sub: normalized });
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function estimateBase64DecodedBytes(base64: string): number {
  const trimmed = base64.replace(/\s+/g, '');
  if (!trimmed) return 0;
  const padding = trimmed.endsWith('==') ? 2 : trimmed.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
}

export function isValidBase64Data(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value.length % 4 !== 0) return false;
  return BASE64_CLEAN_RE.test(value);
}

function sanitizeLegacyArchiveForBackup(archive: LegacyArchive | undefined): LegacyArchive | undefined {
  if (!archive || typeof archive !== 'object') return undefined;
  const out: LegacyArchive = {};
  for (const [table, rows] of Object.entries(archive)) {
    if (!ALLOWED_LEGACY_TABLES.has(table) || !Array.isArray(rows)) continue;
    if (table === 'settings') {
      out[table] = rows
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row) => {
          const safeRow: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row)) {
            if (SENSITIVE_KEY_RE.test(k)) continue;
            if (k === 'key' && typeof v === 'string' && SENSITIVE_KEY_RE.test(v)) {
              return null;
            }
            safeRow[k] = v;
          }
          return safeRow;
        })
        .filter((row): row is Record<string, unknown> => row !== null);
    } else {
      out[table] = rows.map((row) => ({ ...row }));
    }
  }
  return out;
}

/**
 * Strict allowlist sanitizer for UserPreferences.
 * Excludes Google account identity (`googleAccount`, `email`), OAuth/Calendar/Drive
 * bindings, saved Pip memory, phone relay settings (`pipCheckIns`), offline receipts, and any unknown keys.
 */
function sanitizePreferencesForBackup(prefs: UserPreferences): UserPreferences {
  return {
    name: typeof prefs.name === 'string' ? prefs.name : 'Student',
    email: '', // Excluded: unnecessary Google/account email identifier
    major: typeof prefs.major === 'string' ? prefs.major : '',
    ...(prefs.dailyGoalHours !== undefined ? { dailyGoalHours: prefs.dailyGoalHours } : {}),
    ...(prefs.weeklyGoalHours !== undefined ? { weeklyGoalHours: prefs.weeklyGoalHours } : {}),
    pomodoroFocusMin: Number.isFinite(prefs.pomodoroFocusMin) ? prefs.pomodoroFocusMin : 25,
    pomodoroBreakMin: Number.isFinite(prefs.pomodoroBreakMin) ? prefs.pomodoroBreakMin : 5,
    ...(prefs.breaksEnabled !== undefined ? { breaksEnabled: prefs.breaksEnabled } : {}),
    autoStartBreaks: Boolean(prefs.autoStartBreaks),
    ambientSound: prefs.ambientSound ?? 'None',
    desktopNotifications: Boolean(prefs.desktopNotifications),
    examReminders: Boolean(prefs.examReminders),
    weeklyDigest: Boolean(prefs.weeklyDigest),
    reducedMotion: Boolean(prefs.reducedMotion),
    highContrastText: Boolean(prefs.highContrastText),
    showFocusStreak: Boolean(prefs.showFocusStreak),
    localBackupAuto: Boolean(prefs.localBackupAuto),
    ...(prefs.appLanguage ? { appLanguage: prefs.appLanguage } : {}),
    ...(prefs.focusScene ? { focusScene: prefs.focusScene } : {}),
    ...(prefs.focusTrack ? { focusTrack: prefs.focusTrack } : {}),
    ...(prefs.musicVolume !== undefined ? { musicVolume: prefs.musicVolume } : {}),
    ...(prefs.musicMuted !== undefined ? { musicMuted: prefs.musicMuted } : {}),
    ...(prefs.onboarding ? { onboarding: prefs.onboarding } : {}),
    ...(prefs.goalsPrefs ? { goalsPrefs: structuredClone(prefs.goalsPrefs) } : {}),
  };
}

function cloneNotePreservingPdfBytes(note: NoteItem): NoteItem {
  return {
    id: note.id,
    folderId: note.folderId,
    subjectId: note.subjectId,
    title: note.title,
    updatedAt: note.updatedAt,
    pinned: Boolean(note.pinned),
    content: note.content,
    tags: Array.isArray(note.tags) ? [...note.tags] : [],
    linkedResources: Array.isArray(note.linkedResources) ? [...note.linkedResources] : [],
    attachments: Array.isArray(note.attachments) ? note.attachments.map((a) => ({ ...a })) : [],
    pdfHighlights: Array.isArray(note.pdfHighlights) ? note.pdfHighlights.map((h) => ({ ...h })) : [],
    ...(note.originalFont ? { originalFont: note.originalFont } : {}),
    ...(note.fontMode ? { fontMode: note.fontMode } : {}),
    ...(note.previousAiRewrite ? { previousAiRewrite: { ...note.previousAiRewrite } } : {}),
    ...(note.syllabusLinks ? { syllabusLinks: structuredClone(note.syllabusLinks) } : {}),
    ...(note.pdf
      ? {
          pdf: {
            name: note.pdf.name,
            // Preserve local PDF bytes verbatim (base64 payload).
            data: note.pdf.data,
            marks: Array.isArray(note.pdf.marks) ? structuredClone(note.pdf.marks) : [],
            ...(note.pdf.originalFont ? { originalFont: note.pdf.originalFont } : {}),
            ...(note.pdf.viewer ? { viewer: { ...note.pdf.viewer } } : {}),
            ...(note.pdf.pages ? { pages: structuredClone(note.pdf.pages) } : {}),
          },
        }
      : {}),
  };
}

/**
 * Produces a strictly allowlisted StudyFlow backup payload.
 * Preserves local PDF bytes and all study data while excluding tokens, secrets,
 * Pip chats, A04 recovery journals/receipts, transient focusClock, previousWorkspace,
 * and unnecessary Google identifiers.
 */
export function sanitizeWorkspaceForBackup(workspace: WorkspaceSnapshot): SanitizedBackupWorkspace {
  const sanitizedLegacy = sanitizeLegacyArchiveForBackup(workspace.legacyArchive);
  return {
    theme: workspace.theme,
    accentColor: workspace.accentColor,
    density: workspace.density,
    dashboardWidgets: structuredClone(workspace.dashboardWidgets ?? []),
    subjects: structuredClone(workspace.subjects ?? []),
    tasks: structuredClone(workspace.tasks ?? []),
    sessions: structuredClone(workspace.sessions ?? []),
    ...(sanitizedLegacy ? { legacyArchive: sanitizedLegacy } : {}),
    ...(workspace.removedOccurrences?.length
      ? { removedOccurrences: [...workspace.removedOccurrences] }
      : {}),
    goals: structuredClone(workspace.goals ?? []),
    folders: structuredClone(workspace.folders ?? []),
    notes: (workspace.notes ?? []).map(cloneNotePreservingPdfBytes),
    decks: structuredClone(workspace.decks ?? []),
    flashcards: structuredClone(workspace.flashcards ?? []),
    ...(workspace.cardReviews ? { cardReviews: { ...workspace.cardReviews } } : {}),
    exams: structuredClone(workspace.exams ?? []),
    quizzes: structuredClone(workspace.quizzes ?? []),
    focusHistory: structuredClone(workspace.focusHistory ?? []),
    challenges: structuredClone(workspace.challenges ?? []),
    xpPoints: Number.isFinite(workspace.xpPoints) ? workspace.xpPoints : 0,
    ...(workspace.rewardLedger ? { rewardLedger: structuredClone(workspace.rewardLedger) } : {}),
    notifications: structuredClone(workspace.notifications ?? []),
    preferences: sanitizePreferencesForBackup(workspace.preferences),
  };
}

export function computeWorkspaceStats(
  workspace: Pick<
    WorkspaceSnapshot,
    | 'subjects'
    | 'tasks'
    | 'sessions'
    | 'goals'
    | 'notes'
    | 'flashcards'
    | 'exams'
    | 'quizzes'
    | 'focusHistory'
  >,
): BackupWorkspaceStats {
  let pdfNotes = 0;
  let pdfTotalBytes = 0;
  for (const note of workspace.notes ?? []) {
    if (note.pdf?.data) {
      pdfNotes += 1;
      pdfTotalBytes += estimateBase64DecodedBytes(note.pdf.data);
    }
  }
  return {
    subjects: workspace.subjects?.length ?? 0,
    tasks: workspace.tasks?.length ?? 0,
    sessions: workspace.sessions?.length ?? 0,
    goals: workspace.goals?.length ?? 0,
    notes: workspace.notes?.length ?? 0,
    pdfNotes,
    pdfTotalBytes,
    flashcards: workspace.flashcards?.length ?? 0,
    exams: workspace.exams?.length ?? 0,
    quizzes: workspace.quizzes?.length ?? 0,
    focusHistory: workspace.focusHistory?.length ?? 0,
  };
}

export function computeWorkspaceBackupFingerprint(workspace: WorkspaceSnapshot): string {
  return canonicalJsonSha256(sanitizeWorkspaceForBackup(workspace));
}

export function computeBackupIdempotencyKey(accountSubHash: string, payloadSha256: string, attemptId?: string): string {
  return canonicalJsonSha256({
    v: 1,
    accountSubHash,
    payloadSha256,
    ...(attemptId ? { attemptId } : {}),
  }).slice(0, 32);
}

export interface SerializedDriveBackup {
  envelope: StudyFlowBackupEnvelopeV1;
  serialized: string;
  byteLength: number;
  envelopeSha256: string;
  idempotencyKey: string;
  fileName: string;
  appProperties: DriveBackupAppProperties;
}

export function serializeWorkspaceBackup(input: {
  workspace: WorkspaceSnapshot;
  accountSub: string;
  createdAt?: string;
  appVersion?: string;
  backupId?: string;
  /** Optional stable key reused across retries of a lost response to prevent duplicate versions. */
  idempotencyKey?: string;
  maxBytes?: number;
}): SerializedDriveBackup {
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_DRIVE_BACKUP_BYTES;
  const accountSubHash = computeAccountSubHash(input.accountSub);
  const payload = sanitizeWorkspaceForBackup(input.workspace);
  const payloadSha256 = canonicalJsonSha256(payload);
  const idempotencyKey =
    input.idempotencyKey?.trim() || computeBackupIdempotencyKey(accountSubHash, payloadSha256);
  const backupId = input.backupId?.trim() || `sf-backup-${idempotencyKey.slice(0, 16)}`;
  const createdAt = input.createdAt ?? new Date().toISOString();
  const appVersion = input.appVersion ?? '2.0.0';
  const stats = computeWorkspaceStats(payload);

  const envelope: StudyFlowBackupEnvelopeV1 = {
    format: DRIVE_BACKUP_FORMAT,
    schemaVersion: DRIVE_BACKUP_SCHEMA_VERSION,
    backupId,
    createdAt,
    appVersion,
    accountBinding: { subHash: accountSubHash },
    stats,
    payloadSha256,
    payload,
  };

  const serialized = JSON.stringify(envelope);
  const byteLength = utf8ByteLength(serialized);
  if (byteLength > maxBytes) {
    const actualMb = (byteLength / (1024 * 1024)).toFixed(2);
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(2);
    throw new DriveBackupError(
      'size_limit_exceeded',
      `Workspace backup (${actualMb} MB) exceeds the ${limitMb} MB Google Drive backup limit. Export locally or trim large PDF attachments before backing up.`,
      false,
    );
  }

  const envelopeSha256 = canonicalJsonSha256(serialized);
  const safeStamp = createdAt.replace(/[:.]/g, '-');
  const fileName = `studyflow-backup-v${DRIVE_BACKUP_SCHEMA_VERSION}-${safeStamp}-${backupId.slice(-8)}.json`;

  const appProperties: DriveBackupAppProperties = {
    studyflowManaged: 'true',
    studyflowFormat: DRIVE_BACKUP_FORMAT,
    studyflowSchemaVersion: String(DRIVE_BACKUP_SCHEMA_VERSION),
    studyflowBackupId: backupId,
    studyflowIdempotencyKey: idempotencyKey,
    studyflowAccountSubHash: accountSubHash,
    studyflowPayloadSha256: payloadSha256,
    studyflowEnvelopeSha256: envelopeSha256,
  };

  return {
    envelope,
    serialized,
    byteLength,
    envelopeSha256,
    idempotencyKey,
    fileName,
    appProperties,
  };
}

/**
 * Combines a validated restored backup payload with the local workspace's safe
 * rollback copy and local session bindings, clearing transient focusClock and
 * resetting pipWriteReceipts without touching external A04 recovery journals.
 */
export function buildRestoredWorkspaceSnapshot(
  restoredPayload: SanitizedBackupWorkspace,
  currentWorkspace: WorkspaceSnapshot,
): WorkspaceSnapshot {
  const { previousWorkspace: _ignoredPrevious, ...rollback } = currentWorkspace;
  // Local assessment records are excluded in both directions, even if an
  // imported object contains extra fields. The existing local rollback retains them.
  const { legacyArchive, pipRecovery: _excluded, ...restored } =
    structuredClone(restoredPayload) as SanitizedBackupWorkspace & Pick<WorkspaceSnapshot, 'pipRecovery'>;
  const sanitizedLegacy = sanitizeLegacyArchiveForBackup(legacyArchive);
  const restoredPreferences: UserPreferences = {
    ...sanitizePreferencesForBackup(restoredPayload.preferences),
    ...(currentWorkspace.preferences.pipMemoryEnabled !== undefined
      ? { pipMemoryEnabled: currentWorkspace.preferences.pipMemoryEnabled }
      : {}),
    ...(currentWorkspace.preferences.pipMemory
      ? { pipMemory: structuredClone(currentWorkspace.preferences.pipMemory) }
      : {}),
    // Preserve local device session identity & Calendar binding rather than importing identity from backup.
    ...(currentWorkspace.preferences.googleAccount
      ? { googleAccount: currentWorkspace.preferences.googleAccount }
      : {}),
    ...(currentWorkspace.preferences.email ? { email: currentWorkspace.preferences.email } : {}),
    ...(currentWorkspace.preferences.googleCalendarSync
      ? { googleCalendarSync: currentWorkspace.preferences.googleCalendarSync }
      : {}),
    ...(currentWorkspace.preferences.googleCalendarSyncByAccount
      ? { googleCalendarSyncByAccount: currentWorkspace.preferences.googleCalendarSyncByAccount }
      : {}),
    ...(currentWorkspace.preferences.pipCheckIns
      ? { pipCheckIns: currentWorkspace.preferences.pipCheckIns }
      : {}),
  };

  return {
    ...restored,
    ...(sanitizedLegacy ? {
      legacyArchive: {
        recurring_events: [],
        recurrence_exceptions: [],
        recurrence_overrides: [],
        tasks: [],
        ...sanitizedLegacy,
      },
    } : {}),
    preferences: restoredPreferences,
    previousWorkspace: rollback,
    focusClock: undefined,
    pipWriteReceipts: {},
  };
}
