import type { WorkspaceSnapshot } from '../../domain/workspaceTypes';

export const GOOGLE_DRIVE_APPDATA_SCOPE =
  'https://www.googleapis.com/auth/drive.appdata' as const;

export const GOOGLE_DRIVE_APPDATA_SPACE = 'appDataFolder' as const;

export const DRIVE_BACKUP_FORMAT = 'studyflow.drive.backup' as const;

export const DRIVE_BACKUP_SCHEMA_VERSION = 1 as const;

/** Default bounded payload size ceiling (25 MiB UTF-8 serialized JSON). */
export const DEFAULT_MAX_DRIVE_BACKUP_BYTES = 25 * 1024 * 1024;
export const MAX_DRIVE_BACKUP_REQUEST_BYTES = DEFAULT_MAX_DRIVE_BACKUP_BYTES + 256 * 1024;
export const DRIVE_BACKUP_REQUEST_LIMIT_MESSAGE =
  'The encoded Drive backup request exceeds 25.25 MiB. Use local export or trim workspace content and attachments.';

export type DriveBackupErrorCode =
  | 'offline'
  | 'revoked'
  | 'wrong_account'
  | 'scope_violation'
  | 'space_violation'
  | 'size_limit_exceeded'
  | 'receipt_mismatch'
  | 'corrupt_json'
  | 'corrupt_payload'
  | 'checksum_mismatch'
  | 'unsupported_schema'
  | 'active_focus_blocked'
  | 'workspace_unavailable'
  | 'stale_preview'
  | 'restore_failed'
  | 'not_found'
  | 'transport_error';

export interface DriveBackupErrorInfo {
  code: DriveBackupErrorCode;
  message: string;
  occurredAt: string;
  retryable: boolean;
}

export class DriveBackupError extends Error {
  readonly code: DriveBackupErrorCode;
  readonly retryable: boolean;

  constructor(code: DriveBackupErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'DriveBackupError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface DriveAuthContext {
  accountSub: string;
  /** Optional display label for UI only — NEVER written into uploaded backup payloads. */
  accountLabel?: string;
  grantedScopes: readonly string[];
}

export interface BackupWorkspaceStats {
  subjects: number;
  tasks: number;
  sessions: number;
  goals: number;
  notes: number;
  pdfNotes: number;
  pdfTotalBytes: number;
  flashcards: number;
  exams: number;
  quizzes: number;
  focusHistory: number;
}

/**
 * Sanitized StudyFlow workspace subset safe for backup in Google Drive appDataFolder.
 * Excludes OAuth tokens, secrets, Pip chats, A04 recovery journals/receipts,
 * transient focusClock, recursive previousWorkspace, and unnecessary Google identifiers.
 */
export type SanitizedBackupWorkspace = Omit<
  WorkspaceSnapshot,
  | 'pipWriteReceipts'
  | 'pipRecovery'
  | 'previousWorkspace'
  | 'focusClock'
  | 'companionOutreachLedger'
  | 'companionFollowUps'
>;

export interface StudyFlowBackupEnvelopeV1 {
  format: typeof DRIVE_BACKUP_FORMAT;
  schemaVersion: typeof DRIVE_BACKUP_SCHEMA_VERSION;
  backupId: string;
  createdAt: string;
  appVersion: string;
  accountBinding: {
    /** SHA-256 hash of the bound Google account `sub` (no raw Google ID or email stored). */
    subHash: string;
  };
  stats: BackupWorkspaceStats;
  payloadSha256: string;
  payload: SanitizedBackupWorkspace;
}

export interface DriveBackupAppProperties {
  studyflowManaged: 'true';
  studyflowFormat: typeof DRIVE_BACKUP_FORMAT;
  studyflowSchemaVersion: string;
  studyflowBackupId: string;
  studyflowIdempotencyKey: string;
  studyflowAccountSubHash: string;
  studyflowPayloadSha256: string;
  studyflowEnvelopeSha256: string;
}

export interface DriveBackupVersionSummary {
  driveFileId: string;
  fileName: string;
  backupId: string;
  idempotencyKey: string;
  createdAt: string;
  byteLength: number;
  envelopeSha256: string;
  payloadSha256: string;
  accountSubHash: string;
  schemaVersion: number;
  appVersion: string;
  stats?: BackupWorkspaceStats;
}

export interface DriveUploadReceipt {
  driveFileId: string;
  fileName: string;
  backupId: string;
  idempotencyKey: string;
  createdAt: string;
  byteLength: number;
  envelopeSha256: string;
  payloadSha256: string;
  accountSubHash: string;
  deduplicated: boolean;
}

export interface DriveTransport {
  readonly mode: 'mock' | 'server' | 'tauri_native';
  getAuthContext(): Promise<DriveAuthContext | null>;
  listVersions(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
  }): Promise<DriveBackupVersionSummary[]>;
  uploadVersion(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
    fileName: string;
    content: string;
    byteLength: number;
    appProperties: DriveBackupAppProperties;
    stats: BackupWorkspaceStats;
    appVersion: string;
  }): Promise<DriveUploadReceipt>;
  downloadVersion(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
    driveFileId: string;
  }): Promise<{
    driveFileId: string;
    content: string;
    byteLength: number;
  }>;
  revokeLocalSession(): Promise<void>;
}

export interface DriveRestorePreview {
  driveFileId: string;
  backupId: string;
  createdAt: string;
  appVersion: string;
  byteLength: number;
  schemaVersion: typeof DRIVE_BACKUP_SCHEMA_VERSION;
  envelope: StudyFlowBackupEnvelopeV1;
  remoteStats: BackupWorkspaceStats;
  localStats: BackupWorkspaceStats;
  /** Bound account verified when the preview was prepared. Rechecked at confirm time. */
  capturedAccountSub: string;
  /** Canonical sanitized hash of local workspace when preview opened. Rechecked at confirm time. */
  capturedWorkspaceHash: string;
  /** Exact local workspace revision when preview opened. Rechecked at confirm time. */
  capturedRevision: number;
  /** True when local workspace differs from the last verified backup receipt (or has local items with no verified backup). */
  hasUnsyncedLocalChanges: boolean;
  /** True if an active focus timer was running when preview was built. */
  activeFocusRunningAtPreview: boolean;
}

export interface DriveRestoreGuard {
  expectedRevision: number;
  expectedWorkspaceHash: string;
}
