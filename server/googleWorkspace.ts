import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  loadGoogleWorkspaceConfig,
  type GoogleWorkspaceServerConfig,
} from './googleWorkspaceConfig.ts';
import type { FetchLike } from './googleWorkspaceCrypto.ts';
import {
  handleGoogleDisconnect,
  handleGoogleOAuthCallback,
  handleGoogleOAuthStart,
  handleGoogleStatus,
  jsonNoStore,
  type GoogleWorkspaceRouteContext,
} from './googleWorkspaceOAuth.ts';
import { EncryptedGoogleWorkspaceStore } from './googleWorkspaceStore.ts';
import {
  handleCalendarCancel,
  handleCalendarEnsure,
  handleCalendarUpsert,
  handleDriveBackup,
  handleDriveDownload,
  handleDriveListVersions,
} from './googleWorkspaceTransports.ts';

export const GOOGLE_STATUS_ENDPOINT = '/api/integrations/google/status';
export const GOOGLE_OAUTH_START_ENDPOINT = '/api/integrations/google/oauth/start';
export const GOOGLE_OAUTH_CALLBACK_ENDPOINT = '/api/integrations/google/oauth/callback';
export const GOOGLE_OAUTH_DISCONNECT_ENDPOINT = '/api/integrations/google/oauth/disconnect';
export const GOOGLE_CALENDAR_ENSURE_ENDPOINT = '/api/integrations/google/calendar/ensure';
export const GOOGLE_CALENDAR_UPSERT_ENDPOINT = '/api/integrations/google/calendar/upsert';
export const GOOGLE_CALENDAR_CANCEL_ENDPOINT = '/api/integrations/google/calendar/cancel';
export const GOOGLE_DRIVE_VERSIONS_ENDPOINT = '/api/integrations/google/drive/versions';
export const GOOGLE_DRIVE_BACKUP_ENDPOINT = '/api/integrations/google/drive/backup';
export const GOOGLE_DRIVE_DOWNLOAD_ENDPOINT = '/api/integrations/google/drive/download';

export interface CreateGoogleWorkspaceMiddlewareOptions {
  env?: Record<string, string | undefined>;
  config?: GoogleWorkspaceServerConfig;
  fetchImpl?: FetchLike;
  nowMs?: () => number;
  cwd?: string;
}

export function createGoogleWorkspaceMiddleware(
  options: CreateGoogleWorkspaceMiddlewareOptions = {},
) {
  const config =
    options.config ?? loadGoogleWorkspaceConfig(options.env ?? process.env, options.cwd);
  const nowMs = options.nowMs ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const store = config.enabled
    ? new EncryptedGoogleWorkspaceStore(config, nowMs)
    : null;

  const ctx: GoogleWorkspaceRouteContext = {
    config,
    store,
    fetchImpl,
    nowMs,
  };

  return (
    req: IncomingMessage & { originalUrl?: string },
    res: ServerResponse,
    next: () => void,
  ) => {
    const rawUrl = req.originalUrl ?? req.url ?? '';
    const pathname = rawUrl.split('?')[0];
    if (!pathname.startsWith('/api/integrations/google/')) {
      next();
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();

    const dispatch = async () => {
      if (pathname === GOOGLE_STATUS_ENDPOINT && method === 'GET') {
        await handleGoogleStatus(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_OAUTH_START_ENDPOINT && method === 'POST') {
        await handleGoogleOAuthStart(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_OAUTH_CALLBACK_ENDPOINT && method === 'GET') {
        await handleGoogleOAuthCallback(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_OAUTH_DISCONNECT_ENDPOINT && method === 'POST') {
        await handleGoogleDisconnect(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_CALENDAR_ENSURE_ENDPOINT && method === 'POST') {
        await handleCalendarEnsure(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_CALENDAR_UPSERT_ENDPOINT && method === 'POST') {
        await handleCalendarUpsert(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_CALENDAR_CANCEL_ENDPOINT && method === 'POST') {
        await handleCalendarCancel(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_DRIVE_VERSIONS_ENDPOINT && method === 'GET') {
        await handleDriveListVersions(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_DRIVE_BACKUP_ENDPOINT && method === 'POST') {
        await handleDriveBackup(req, res, ctx);
        return;
      }
      if (pathname === GOOGLE_DRIVE_DOWNLOAD_ENDPOINT && method === 'POST') {
        await handleDriveDownload(req, res, ctx);
        return;
      }
      jsonNoStore(res, 405, { code: 'method_not_allowed', message: 'Method or endpoint not supported.' });
    };

    void dispatch().catch(() => {
      if (!res.headersSent) {
        jsonNoStore(res, 500, { code: 'transport_error', message: 'Internal Google Workspace error.' });
      } else {
        res.end();
      }
    });
  };
}
