import { canonicalJsonSha256 } from '../../assistant/pdfNoteContinuation';
import type { ExactDesktopWorkspaceWriter, WorkspaceSnapshot } from '../../context/AppContext';
import {
  buildRestoredWorkspaceSnapshot,
  computeAccountSubHash,
  computeWorkspaceBackupFingerprint,
  computeWorkspaceStats,
  serializeWorkspaceBackup,
  type SerializedDriveBackup,
} from './serializer';
import {
  DRIVE_BACKUP_SCHEMA_VERSION,
  DriveBackupError,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_DRIVE_APPDATA_SPACE,
  type DriveAuthContext,
  type DriveBackupErrorCode,
  type DriveBackupErrorInfo,
  type DriveBackupVersionSummary,
  type DriveRestoreGuard,
  type DriveRestorePreview,
  type DriveTransport,
  type DriveUploadReceipt,
  type SanitizedBackupWorkspace,
} from './types';
import { isWorkspaceNonEmpty, parseAndValidateDriveBackup, validateBackupPayloadShape } from './validator';

const FORBIDDEN_BROAD_DRIVE_SCOPES = new Set([
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
]);

export function assertLeastPrivilegeDriveAuth(
  auth: DriveAuthContext | null,
  expectedAccountSub?: string | null,
): DriveAuthContext {
  if (!auth || !auth.accountSub.trim()) {
    throw new DriveBackupError(
      'revoked',
      'Google Drive backup authorization is missing or was revoked. Reconnect Google Drive to continue.',
      false,
    );
  }
  if (!auth.grantedScopes.includes(GOOGLE_DRIVE_APPDATA_SCOPE)) {
    throw new DriveBackupError(
      'scope_violation',
      `Google Drive backup requires only ${GOOGLE_DRIVE_APPDATA_SCOPE}.`,
      false,
    );
  }
  for (const scope of auth.grantedScopes) {
    if (FORBIDDEN_BROAD_DRIVE_SCOPES.has(scope)) {
      throw new DriveBackupError(
        'scope_violation',
        `Refusing over-broad Google Drive scope (${scope}); StudyFlow only uses drive.appdata.`,
        false,
      );
    }
  }
  if (expectedAccountSub && auth.accountSub !== expectedAccountSub) {
    throw new DriveBackupError(
      'wrong_account',
      'The signed-in Google account does not match the account bound to StudyFlow Drive backup. Switch back or reconnect.',
      false,
    );
  }
  return auth;
}

export function assertAppDataSpace(space: string): void {
  if (space !== GOOGLE_DRIVE_APPDATA_SPACE) {
    throw new DriveBackupError(
      'space_violation',
      `StudyFlow Drive backup only operates in ${GOOGLE_DRIVE_APPDATA_SPACE}; refused space "${space}".`,
      false,
    );
  }
}

export function toDriveBackupErrorInfo(
  error: unknown,
  nowIso = new Date().toISOString(),
): DriveBackupErrorInfo {
  if (error instanceof DriveBackupError) {
    return {
      code: error.code,
      message: error.message,
      occurredAt: nowIso,
      retryable: error.retryable,
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  const code: DriveBackupErrorCode = /offline|network|fetch|timed out|lost response/i.test(message)
    ? 'offline'
    : 'transport_error';
  return {
    code,
    message,
    occurredAt: nowIso,
    retryable: code === 'offline',
  };
}

export type CreateDriveBackupResult =
  | {
      ok: true;
      receipt: DriveUploadReceipt;
      payloadSha256: string;
    }
  | {
      ok: false;
      error: DriveBackupErrorInfo;
      /** Reuse these keys on retry so a lost upload response never creates a duplicate version. */
      retryIdempotencyKey?: string;
      retryBackupId?: string;
      retryCreatedAt?: string;
      retryPrepared?: SerializedDriveBackup;
    };

export async function createDriveBackupVersion(input: {
  transport: DriveTransport;
  workspace: WorkspaceSnapshot;
  expectedAccountSub?: string | null;
  idempotencyKey?: string;
  retryPrepared?: SerializedDriveBackup;
  backupId?: string;
  createdAt?: string;
  appVersion?: string;
  maxBytes?: number;
}): Promise<CreateDriveBackupResult> {
  const nowIso = input.createdAt ?? new Date().toISOString();
  let retryIdempotencyKey = input.idempotencyKey;
  let retryBackupId = input.backupId;
  let retryCreatedAt = nowIso;
  let prepared = input.retryPrepared;
  try {
    const auth = assertLeastPrivilegeDriveAuth(
      await input.transport.getAuthContext(),
      input.expectedAccountSub,
    );
    prepared ??= serializeWorkspaceBackup({
      workspace: input.workspace,
      accountSub: auth.accountSub,
      createdAt: nowIso,
      appVersion: input.appVersion,
      backupId: input.backupId,
      idempotencyKey: input.idempotencyKey,
      maxBytes: input.maxBytes,
    });
    if (prepared.envelope.accountBinding.subHash !== computeAccountSubHash(auth.accountSub)) {
      throw new DriveBackupError('wrong_account', 'The pending backup belongs to another Google account.');
    }
    retryIdempotencyKey = prepared.idempotencyKey;
    retryBackupId = prepared.envelope.backupId;
    retryCreatedAt = prepared.envelope.createdAt;

    const receipt = await input.transport.uploadVersion({
      accountSub: auth.accountSub,
      space: GOOGLE_DRIVE_APPDATA_SPACE,
      fileName: prepared.fileName,
      content: prepared.serialized,
      byteLength: prepared.byteLength,
      appProperties: prepared.appProperties,
      stats: prepared.envelope.stats,
      appVersion: prepared.envelope.appVersion,
    });

    const expectedSubHash = computeAccountSubHash(auth.accountSub);
    const coreReceiptMatches =
      Boolean(receipt.driveFileId) &&
      receipt.byteLength > 0 &&
      receipt.payloadSha256 === prepared.envelope.payloadSha256 &&
      receipt.accountSubHash === expectedSubHash &&
      receipt.idempotencyKey === prepared.idempotencyKey;
    const freshEnvelopeMatches =
      receipt.deduplicated ||
      (receipt.byteLength === prepared.byteLength &&
        receipt.envelopeSha256 === prepared.envelopeSha256);

    if (!coreReceiptMatches || !freshEnvelopeMatches) {
      throw new DriveBackupError(
        'receipt_mismatch',
        'Google Drive returned an upload receipt that does not match the serialized backup checksum or size. Backup was not marked verified.',
        true,
      );
    }

    return {
      ok: true,
      receipt,
      payloadSha256: prepared.envelope.payloadSha256,
    };
  } catch (error) {
    const info = toDriveBackupErrorInfo(error, nowIso);
    return {
      ok: false,
      error: info,
      retryPrepared: info.retryable ? prepared : undefined,
      retryIdempotencyKey,
      retryBackupId,
      retryCreatedAt,
    };
  }
}

export async function listDriveBackups(input: {
  transport: DriveTransport;
  expectedAccountSub?: string | null;
}): Promise<
  | { ok: true; accountSub: string; versions: DriveBackupVersionSummary[] }
  | { ok: false; error: DriveBackupErrorInfo }
> {
  try {
    const auth = assertLeastPrivilegeDriveAuth(
      await input.transport.getAuthContext(),
      input.expectedAccountSub,
    );
    const versions = await input.transport.listVersions({
      accountSub: auth.accountSub,
      space: GOOGLE_DRIVE_APPDATA_SPACE,
    });
    const sorted = [...versions].sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) ||
        b.backupId.localeCompare(a.backupId),
    );
    return { ok: true, accountSub: auth.accountSub, versions: sorted };
  } catch (error) {
    return { ok: false, error: toDriveBackupErrorInfo(error) };
  }
}

/**
 * Downloads and validates a backup version strictly in memory and produces a
 * Restore Preview anchored to the current account, local workspace hash, and
 * workspace revision. Performs ZERO local writes.
 */
export async function prepareDriveRestorePreview(input: {
  transport: DriveTransport;
  driveFileId: string;
  expectedAccountSub: string;
  currentWorkspace: WorkspaceSnapshot;
  currentRevision: number;
  activeFocusRunning: boolean;
  lastVerifiedBackupPayloadSha256?: string | null;
  maxBytes?: number;
}): Promise<
  | { ok: true; preview: DriveRestorePreview }
  | { ok: false; error: DriveBackupErrorInfo }
> {
  try {
    const auth = assertLeastPrivilegeDriveAuth(
      await input.transport.getAuthContext(),
      input.expectedAccountSub,
    );

    const downloaded = await input.transport.downloadVersion({
      accountSub: auth.accountSub,
      space: GOOGLE_DRIVE_APPDATA_SPACE,
      driveFileId: input.driveFileId,
    });

    const validated = parseAndValidateDriveBackup({
      rawContent: downloaded.content,
      expectedAccountSub: auth.accountSub,
      maxBytes: input.maxBytes,
    });

    const capturedWorkspaceHash = computeWorkspaceBackupFingerprint(input.currentWorkspace);
    const localStats = computeWorkspaceStats(input.currentWorkspace);
    const hasUnsyncedLocalChanges = input.lastVerifiedBackupPayloadSha256
      ? capturedWorkspaceHash !== input.lastVerifiedBackupPayloadSha256
      : isWorkspaceNonEmpty(input.currentWorkspace);

    return {
      ok: true,
      preview: {
        driveFileId: downloaded.driveFileId,
        backupId: validated.envelope.backupId,
        createdAt: validated.envelope.createdAt,
        appVersion: validated.envelope.appVersion,
        byteLength: validated.byteLength,
        schemaVersion: DRIVE_BACKUP_SCHEMA_VERSION,
        envelope: validated.envelope,
        remoteStats: validated.computedStats,
        localStats,
        capturedAccountSub: auth.accountSub,
        capturedWorkspaceHash,
        capturedRevision: input.currentRevision,
        hasUnsyncedLocalChanges,
        activeFocusRunningAtPreview: input.activeFocusRunning,
      },
    };
  } catch (error) {
    return { ok: false, error: toDriveBackupErrorInfo(error) };
  }
}

/**
 * Executes an explicit user-confirmed restore from a prepared preview.
 * Rechecks active focus, live Google account & scope, local workspace revision,
 * local workspace fingerprint, and envelope integrity BEFORE calling the atomic
 * replacement handler. Preserves original local state if any check or write fails.
 */
export async function confirmDriveRestore(input: {
  preview: DriveRestorePreview;
  transport: DriveTransport;
  currentAccountSub: string | null;
  currentWorkspace: WorkspaceSnapshot;
  currentRevision: number;
  activeFocusRunning: boolean;
  applyAtomicRestore: (
    payload: SanitizedBackupWorkspace,
    guard: DriveRestoreGuard,
  ) => Promise<void>;
}): Promise<{ ok: true } | { ok: false; error: DriveBackupErrorInfo }> {
  try {
    if (input.activeFocusRunning) {
      throw new DriveBackupError(
        'active_focus_blocked',
        'Pause or finish your active focus timer before restoring a backup. No local data was changed.',
        false,
      );
    }

    const auth = assertLeastPrivilegeDriveAuth(
      await input.transport.getAuthContext(),
      input.preview.capturedAccountSub,
    );
    if (!input.currentAccountSub || input.currentAccountSub !== input.preview.capturedAccountSub) {
      throw new DriveBackupError(
        'wrong_account',
        'Your active Google account changed after this preview was loaded. Re-open Restore Preview under the matching account.',
        false,
      );
    }
    if (input.preview.envelope.accountBinding.subHash !== computeAccountSubHash(auth.accountSub)) {
      throw new DriveBackupError(
        'wrong_account',
        'Backup account binding does not match the active Google account. No local data was changed.',
        false,
      );
    }

    const liveWorkspaceHash = computeWorkspaceBackupFingerprint(input.currentWorkspace);
    if (
      input.currentRevision !== input.preview.capturedRevision ||
      liveWorkspaceHash !== input.preview.capturedWorkspaceHash
    ) {
      throw new DriveBackupError(
        'stale_preview',
        'Your local workspace changed after this restore preview opened. Refresh the preview before restoring so local changes are not overwritten silently.',
        false,
      );
    }

    const recomputedSha = canonicalJsonSha256(input.preview.envelope.payload);
    if (recomputedSha !== input.preview.envelope.payloadSha256) {
      throw new DriveBackupError(
        'checksum_mismatch',
        'Prepared backup payload failed integrity verification at confirm time. No local data was changed.',
        false,
      );
    }

    validateBackupPayloadShape(input.preview.envelope.payload);
    await input.applyAtomicRestore(input.preview.envelope.payload, {
      expectedRevision: input.preview.capturedRevision,
      expectedWorkspaceHash: input.preview.capturedWorkspaceHash,
    });

    return { ok: true };
  } catch (error) {
    if (error instanceof DriveBackupError) {
      return { ok: false, error: toDriveBackupErrorInfo(error) };
    }
    return {
      ok: false,
      error: toDriveBackupErrorInfo(
        new DriveBackupError(
          'restore_failed',
          `Restore could not be committed atomically; your original local workspace is unchanged. (${error instanceof Error ? error.message : String(error)})`,
          false,
        ),
      ),
    };
  }
}

/**
 * Pure atomic restore executor bound to an `ExactDesktopWorkspaceWriter` (CAS-fenced
 * `saveExact`) for desktop/test verification. Rechecks revision and workspace hash
 * immediately before `saveExact` and never mutates local state if `saveExact` fails.
 */
export function createAtomicExactWriterRestoreHandler(deps: {
  exactWriter: ExactDesktopWorkspaceWriter;
  getCurrentWorkspace: () => WorkspaceSnapshot;
  isActiveFocusRunning: () => boolean;
  onCommitted?: (restored: WorkspaceSnapshot) => void;
}) {
  return async (payload: SanitizedBackupWorkspace, guard: DriveRestoreGuard): Promise<void> => {
    if (deps.isActiveFocusRunning()) {
      throw new DriveBackupError(
        'active_focus_blocked',
        'Pause or finish your active focus timer before restoring a backup.',
        false,
      );
    }
    const current = deps.getCurrentWorkspace();
    if (deps.exactWriter.getRevision() !== guard.expectedRevision) {
      throw new DriveBackupError(
        'stale_preview',
        'Local workspace revision advanced before restore confirmation. Refresh the preview and try again.',
        false,
      );
    }
    if (computeWorkspaceBackupFingerprint(current) !== guard.expectedWorkspaceHash) {
      throw new DriveBackupError(
        'stale_preview',
        'Local workspace changed before restore confirmation. Refresh the preview and try again.',
        false,
      );
    }
    const replacement = buildRestoredWorkspaceSnapshot(payload, current);
    await deps.exactWriter.saveExact(replacement, () => {
      deps.onCommitted?.(replacement);
    });
  };
}
