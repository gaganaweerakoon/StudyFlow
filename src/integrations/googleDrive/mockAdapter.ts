import { canonicalJsonSha256 } from '../../assistant/pdfNoteContinuation';
import { assertAppDataSpace } from './backupEngine';
import { computeAccountSubHash, utf8ByteLength } from './serializer';
import {
  DRIVE_BACKUP_SCHEMA_VERSION,
  DriveBackupError,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_DRIVE_APPDATA_SPACE,
  type BackupWorkspaceStats,
  type DriveAuthContext,
  type DriveBackupAppProperties,
  type DriveBackupVersionSummary,
  type DriveTransport,
  type DriveUploadReceipt,
} from './types';

interface MockDriveStoredFile {
  driveFileId: string;
  accountSub: string;
  fileName: string;
  content: string;
  byteLength: number;
  envelopeSha256: string;
  payloadSha256: string;
  backupId: string;
  idempotencyKey: string;
  accountSubHash: string;
  createdAt: string;
  schemaVersion: number;
  appVersion: string;
  stats?: BackupWorkspaceStats;
}

export interface MockDriveCall {
  method: 'getAuthContext' | 'listVersions' | 'uploadVersion' | 'downloadVersion' | 'revokeLocalSession';
  space?: string;
  driveFileId?: string;
  idempotencyKey?: string;
}

/**
 * Deterministic in-memory mock Google Drive `appDataFolder` transport for Phase 2A
 * browser preview and automated tests. Does NOT contact Google Drive, store live
 * credentials, or persist real cloud backups across reloads.
 */
export class MockGoogleDriveAppDataAdapter implements DriveTransport {
  readonly mode = 'mock' as const;

  private auth: DriveAuthContext | null;
  private files = new Map<string, MockDriveStoredFile>();
  private callLog: MockDriveCall[] = [];
  private nextFileSeq = 1;
  private offline = false;
  private lostResponseOnNextUpload = false;
  private receiptMismatchOnNextUpload = false;

  constructor(initialAuth?: DriveAuthContext | null) {
    this.auth =
      initialAuth === undefined
        ? {
            accountSub: 'mock-drive-student-sub-001',
            accountLabel: 'preview.student@example.test',
            grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
          }
        : initialAuth;
  }

  getCallLog(): readonly MockDriveCall[] {
    return this.callLog;
  }

  clearCallLog(): void {
    this.callLog = [];
  }

  getStoredVersionCount(accountSub?: string): number {
    if (!accountSub) return this.files.size;
    let count = 0;
    for (const file of this.files.values()) {
      if (file.accountSub === accountSub) count += 1;
    }
    return count;
  }

  setOffline(offline: boolean): void {
    this.offline = offline;
  }

  hasMockSession(accountSub: string): boolean {
    return this.auth?.accountSub === accountSub;
  }

  setAuthContext(auth: DriveAuthContext | null): void {
    this.auth = auth;
  }

  revokeAuth(): void {
    this.auth = null;
  }

  switchAccount(
    accountSub: string,
    accountLabel?: string,
    grantedScopes: readonly string[] = [GOOGLE_DRIVE_APPDATA_SCOPE],
  ): void {
    this.auth = { accountSub, accountLabel, grantedScopes };
  }

  /**
   * Simulates the server persisting the uploaded backup into `appDataFolder`, then
   * dropping the network response before the client receives the receipt.
   */
  simulateLostResponseOnNextUpload(): void {
    this.lostResponseOnNextUpload = true;
  }

  simulateReceiptMismatchOnNextUpload(): void {
    this.receiptMismatchOnNextUpload = true;
  }

  /**
   * Injects a raw (potentially corrupt, oversized, newer-schema, or wrong-account) file
   * directly into the mock `appDataFolder` container for validation testing.
   */
  injectRawFile(input: {
    accountSub: string;
    fileName?: string;
    content: string;
    backupId?: string;
    idempotencyKey?: string;
    createdAt?: string;
    schemaVersion?: number;
    appVersion?: string;
  }): string {
    const driveFileId = `mock-appdata-file-${this.nextFileSeq++}`;
    const byteLength = utf8ByteLength(input.content);
    const envelopeSha256 = canonicalJsonSha256(input.content);
    this.files.set(driveFileId, {
      driveFileId,
      accountSub: input.accountSub,
      fileName: input.fileName ?? `injected-${driveFileId}.json`,
      content: input.content,
      byteLength,
      envelopeSha256,
      payloadSha256: envelopeSha256,
      backupId: input.backupId ?? `injected-${driveFileId}`,
      idempotencyKey: input.idempotencyKey ?? `injected-key-${driveFileId}`,
      accountSubHash: computeAccountSubHash(input.accountSub),
      createdAt: input.createdAt ?? new Date().toISOString(),
      schemaVersion: input.schemaVersion ?? DRIVE_BACKUP_SCHEMA_VERSION,
      appVersion: input.appVersion ?? '2.0.0',
    });
    return driveFileId;
  }

  private assertOnlineAndAuthed(): DriveAuthContext {
    if (this.offline) {
      throw new DriveBackupError('offline', 'Network offline. Reconnect and try again.', true);
    }
    if (!this.auth) {
      throw new DriveBackupError(
        'revoked',
        'Google Drive backup access was revoked (401). Reconnect to continue.',
        false,
      );
    }
    return this.auth;
  }

  async getAuthContext(): Promise<DriveAuthContext | null> {
    this.callLog.push({ method: 'getAuthContext' });
    if (this.offline) {
      throw new DriveBackupError('offline', 'Network offline. Cannot verify Google Drive session.', true);
    }
    return this.auth ? { ...this.auth, grantedScopes: [...this.auth.grantedScopes] } : null;
  }

  async listVersions(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
  }): Promise<DriveBackupVersionSummary[]> {
    assertAppDataSpace(input.space);
    this.assertOnlineAndAuthed();
    this.callLog.push({ method: 'listVersions', space: input.space });

    const results: DriveBackupVersionSummary[] = [];
    for (const file of this.files.values()) {
      if (file.accountSub !== input.accountSub) continue;
      results.push({
        driveFileId: file.driveFileId,
        fileName: file.fileName,
        backupId: file.backupId,
        idempotencyKey: file.idempotencyKey,
        createdAt: file.createdAt,
        byteLength: file.byteLength,
        envelopeSha256: file.envelopeSha256,
        payloadSha256: file.payloadSha256,
        accountSubHash: file.accountSubHash,
        schemaVersion: file.schemaVersion,
        appVersion: file.appVersion,
        ...(file.stats ? { stats: { ...file.stats } } : {}),
      });
    }
    return results;
  }

  async uploadVersion(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
    fileName: string;
    content: string;
    byteLength: number;
    appProperties: DriveBackupAppProperties;
    stats: BackupWorkspaceStats;
    appVersion: string;
  }): Promise<DriveUploadReceipt> {
    assertAppDataSpace(input.space);
    this.assertOnlineAndAuthed();
    this.callLog.push({
      method: 'uploadVersion',
      space: input.space,
      idempotencyKey: input.appProperties.studyflowIdempotencyKey,
    });

    // Idempotent deduplication: if a lost-response upload already committed in appDataFolder
    // with the same account + idempotencyKey, return its verified receipt without creating a duplicate version.
    for (const existing of this.files.values()) {
      if (
        existing.accountSub === input.accountSub &&
        existing.idempotencyKey === input.appProperties.studyflowIdempotencyKey
      ) {
        return {
          driveFileId: existing.driveFileId,
          fileName: existing.fileName,
          backupId: existing.backupId,
          idempotencyKey: existing.idempotencyKey,
          createdAt: existing.createdAt,
          byteLength: existing.byteLength,
          envelopeSha256: existing.envelopeSha256,
          payloadSha256: existing.payloadSha256,
          accountSubHash: existing.accountSubHash,
          deduplicated: true,
        };
      }
    }

    const driveFileId = `mock-appdata-file-${this.nextFileSeq++}`;
    const storedByteLength = utf8ByteLength(input.content);
    const storedEnvelopeSha256 = canonicalJsonSha256(input.content);
    const createdAt = new Date().toISOString();

    const record: MockDriveStoredFile = {
      driveFileId,
      accountSub: input.accountSub,
      fileName: input.fileName,
      content: input.content,
      byteLength: storedByteLength,
      envelopeSha256: storedEnvelopeSha256,
      payloadSha256: input.appProperties.studyflowPayloadSha256,
      backupId: input.appProperties.studyflowBackupId,
      idempotencyKey: input.appProperties.studyflowIdempotencyKey,
      accountSubHash: input.appProperties.studyflowAccountSubHash,
      createdAt,
      schemaVersion: Number(input.appProperties.studyflowSchemaVersion) || DRIVE_BACKUP_SCHEMA_VERSION,
      appVersion: input.appVersion,
      stats: { ...input.stats },
    };
    this.files.set(driveFileId, record);

    if (this.lostResponseOnNextUpload) {
      this.lostResponseOnNextUpload = false;
      throw new DriveBackupError(
        'offline',
        'Upload response was lost after sending data. Retry to verify or complete the backup without creating a duplicate version.',
        true,
      );
    }

    if (this.receiptMismatchOnNextUpload) {
      this.receiptMismatchOnNextUpload = false;
      return {
        driveFileId,
        fileName: record.fileName,
        backupId: record.backupId,
        idempotencyKey: record.idempotencyKey,
        createdAt: record.createdAt,
        byteLength: Math.max(0, record.byteLength - 1),
        envelopeSha256: '0'.repeat(64),
        payloadSha256: record.payloadSha256,
        accountSubHash: record.accountSubHash,
        deduplicated: false,
      };
    }

    return {
      driveFileId,
      fileName: record.fileName,
      backupId: record.backupId,
      idempotencyKey: record.idempotencyKey,
      createdAt: record.createdAt,
      byteLength: record.byteLength,
      envelopeSha256: record.envelopeSha256,
      payloadSha256: record.payloadSha256,
      accountSubHash: record.accountSubHash,
      deduplicated: false,
    };
  }

  async downloadVersion(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
    driveFileId: string;
  }): Promise<{ driveFileId: string; content: string; byteLength: number }> {
    assertAppDataSpace(input.space);
    this.assertOnlineAndAuthed();
    this.callLog.push({
      method: 'downloadVersion',
      space: input.space,
      driveFileId: input.driveFileId,
    });

    const record = this.files.get(input.driveFileId);
    if (!record || record.accountSub !== input.accountSub) {
      throw new DriveBackupError(
        'not_found',
        'The requested backup version could not be found in Google Drive appDataFolder.',
        false,
      );
    }
    return {
      driveFileId: record.driveFileId,
      content: record.content,
      byteLength: record.byteLength,
    };
  }

  async revokeLocalSession(): Promise<void> {
    this.callLog.push({ method: 'revokeLocalSession' });
    this.auth = null;
  }
}

let browserPreviewDriveAdapter: MockGoogleDriveAppDataAdapter | null = null;

/**
 * Strictly in-memory session mock adapter for browser UI preview.
 * Resets on page reload and never implies real cloud persistence.
 */
export function getBrowserPreviewDriveAdapter(): MockGoogleDriveAppDataAdapter {
  if (!browserPreviewDriveAdapter) {
    browserPreviewDriveAdapter = new MockGoogleDriveAppDataAdapter(null);
  }
  return browserPreviewDriveAdapter;
}
