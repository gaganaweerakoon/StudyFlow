import { GoogleWorkspaceApiError, type GoogleWorkspaceClient } from '../googleWorkspaceClient';
import { assertAppDataSpace } from './backupEngine';
import {
  DriveBackupError,
  DRIVE_BACKUP_REQUEST_LIMIT_MESSAGE,
  MAX_DRIVE_BACKUP_REQUEST_BYTES,
  GOOGLE_DRIVE_APPDATA_SPACE,
  type BackupWorkspaceStats,
  type DriveAuthContext,
  type DriveBackupAppProperties,
  type DriveBackupErrorCode,
  type DriveBackupVersionSummary,
  type DriveTransport,
  type DriveUploadReceipt,
} from './types';

function toDriveError(err: unknown): DriveBackupError {
  if (err instanceof DriveBackupError) return err;
  if (err instanceof GoogleWorkspaceApiError) {
    const codeMap: Record<string, DriveBackupErrorCode> = {
      offline: 'offline',
      revoked: 'revoked',
      wrong_account: 'wrong_account',
      scope_violation: 'scope_violation',
      space_violation: 'space_violation',
      size_limit_exceeded: 'size_limit_exceeded',
      receipt_mismatch: 'receipt_mismatch',
      not_found: 'not_found',
      disabled: 'revoked',
    };
    const code = codeMap[err.code] ?? 'transport_error';
    return new DriveBackupError(code, err.message, err.retryable);
  }
  return new DriveBackupError(
    'transport_error',
    err instanceof Error ? err.message : String(err),
    false,
  );
}

/**
 * Narrow client DriveTransport backed exclusively by StudyFlow's
 * server-side OAuth + `/api/integrations/google/drive/*` (`appDataFolder` only).
 */
export class ServerGoogleDriveAppDataAdapter implements DriveTransport {
  readonly mode = 'server' as const;
  private readonly client: GoogleWorkspaceClient;

  constructor(client: GoogleWorkspaceClient) {
    this.client = client;
  }

  async getAuthContext(): Promise<DriveAuthContext | null> {
    try {
      const status = await this.client.getStatus();
      if (!status.enabled || !status.connected || !status.accountSub) {
        return null;
      }
      return {
        accountSub: status.accountSub,
        accountLabel: 'Google account verified',
        grantedScopes: status.grantedScopes,
      };
    } catch (err) {
      throw toDriveError(err);
    }
  }

  async listVersions(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
  }): Promise<DriveBackupVersionSummary[]> {
    assertAppDataSpace(input.space);
    try {
      const query = new URLSearchParams({ accountSub: input.accountSub }).toString();
      const res = await this.client.get<{ versions: DriveBackupVersionSummary[] }>(
        `/api/integrations/google/drive/versions?${query}`,
      );
      return res.versions ?? [];
    } catch (err) {
      throw toDriveError(err);
    }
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
    try {
      const { stats: _stats, ...backup } = input;
      return await this.client.post<DriveUploadReceipt>(
        '/api/integrations/google/drive/backup',
        backup,
        { bytes: MAX_DRIVE_BACKUP_REQUEST_BYTES, message: DRIVE_BACKUP_REQUEST_LIMIT_MESSAGE },
      );
    } catch (err) {
      throw toDriveError(err);
    }
  }

  async downloadVersion(input: {
    accountSub: string;
    space: typeof GOOGLE_DRIVE_APPDATA_SPACE;
    driveFileId: string;
  }): Promise<{ driveFileId: string; content: string; byteLength: number }> {
    assertAppDataSpace(input.space);
    try {
      return await this.client.post<{
        driveFileId: string;
        content: string;
        byteLength: number;
      }>('/api/integrations/google/drive/download', input);
    } catch (err) {
      throw toDriveError(err);
    }
  }

  async revokeLocalSession(): Promise<void> {
    try {
      await this.client.disconnect();
    } catch (err) {
      throw toDriveError(err);
    }
  }
}
