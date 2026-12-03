import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';

export const GOOGLE_CALENDAR_APP_CREATED_SCOPE =
  'https://www.googleapis.com/auth/calendar.app.created' as const;
export const GOOGLE_DRIVE_APPDATA_SCOPE =
  'https://www.googleapis.com/auth/drive.appdata' as const;
export const GOOGLE_OIDC_OPENID_SCOPE = 'openid' as const;

export const ALLOWED_GOOGLE_SCOPES = new Set<string>([
  GOOGLE_OIDC_OPENID_SCOPE,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  GOOGLE_DRIVE_APPDATA_SCOPE,
]);

export const REQUIRED_GOOGLE_SCOPES = [
  GOOGLE_OIDC_OPENID_SCOPE,
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  GOOGLE_DRIVE_APPDATA_SCOPE,
] as const;

export const GOOGLE_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_OAUTH_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_OIDC_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface GoogleWorkspaceServerConfig {
  enabled: boolean;
  disabledReason: string | null;
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
  firebaseProjectId: string;
  stateDir: string;
  allowedRedirectUris: string[];
  allowedAppOrigins: string[];
  oauthAuthEndpoint: string;
  oauthTokenEndpoint: string;
  oauthRevokeEndpoint: string;
  googleJwksUrl: string;
  firebaseJwksUrl: string;
  calendarApiBaseUrl: string;
  driveApiBaseUrl: string;
  driveUploadBaseUrl: string;
}

function readDefaultFirebaseProjectId(cwd = process.cwd()): string {
  try {
    const configPath = path.resolve(cwd, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return '';
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    return '';
  }
}

function parseExactHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hash) return null;
    const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase());
    if (url.protocol === 'http:' && !isLoopback) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function splitNonEmptyList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function isWritableDirectory(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    const stat = fs.statSync(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

export function loadGoogleWorkspaceConfig(
  env: Record<string, string | undefined> = process.env,
  cwd = process.cwd(),
): GoogleWorkspaceServerConfig {
  const liveRequested = env.STUDYFLOW_GOOGLE_WORKSPACE_LIVE?.trim().toLowerCase() === 'true';
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? '';
  const sessionSecret = env.STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET?.trim() ?? '';
  const firebaseProjectId =
    env.STUDYFLOW_FIREBASE_PROJECT_ID?.trim() || readDefaultFirebaseProjectId(cwd);
  const stateDir = env.STUDYFLOW_GOOGLE_OAUTH_STATE_DIR?.trim() ?? '';

  const rawRedirectCandidates = [
    env.STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI ?? '',
    ...splitNonEmptyList(env.STUDYFLOW_GOOGLE_OAUTH_ALLOWED_REDIRECT_URIS),
  ].filter(Boolean);

  if (!rawRedirectCandidates.length && env.APP_URL) {
    const parsedAppUrl = parseExactHttpUrl(env.APP_URL);
    if (parsedAppUrl) {
      rawRedirectCandidates.push(`${parsedAppUrl.origin}/api/integrations/google/oauth/callback`);
    }
  }

  const allowedRedirectUris: string[] = [];
  const allowedOriginSet = new Set<string>();
  let invalidRedirectFound = false;

  for (const candidate of rawRedirectCandidates) {
    const parsed = parseExactHttpUrl(candidate);
    if (!parsed || parsed.pathname !== '/api/integrations/google/oauth/callback' || parsed.search) {
      invalidRedirectFound = true;
      continue;
    }
    const normalized = `${parsed.origin}${parsed.pathname}`;
    if (!allowedRedirectUris.includes(normalized)) {
      allowedRedirectUris.push(normalized);
      allowedOriginSet.add(parsed.origin.toLowerCase());
    }
  }

  for (const rawAppUrl of [env.APP_URL, env.SHARED_APP_URL]) {
    if (!rawAppUrl) continue;
    const parsed = parseExactHttpUrl(rawAppUrl);
    if (parsed) {
      allowedOriginSet.add(parsed.origin.toLowerCase());
    }
  }

  let disabledReason: string | null = null;
  if (!liveRequested) {
    disabledReason =
      'Live Google Workspace integrations are disabled by default on this server.';
  } else if (!clientId || !clientSecret) {
    disabledReason =
      'Google OAuth client credentials are not configured on the server.';
  } else if (Buffer.byteLength(sessionSecret, 'utf8') < 32) {
    disabledReason =
      'Server OAuth session encryption secret is missing or too short (minimum 32 bytes).';
  } else if (!firebaseProjectId) {
    disabledReason =
      'Firebase project ID is missing, so StudyFlow user identity cannot be verified.';
  } else if (invalidRedirectFound || allowedRedirectUris.length === 0) {
    disabledReason =
      'Exact OAuth callback redirect URI allowlist is missing or invalid.';
  } else if (!stateDir || !path.isAbsolute(stateDir) || !isWritableDirectory(stateDir)) {
    disabledReason =
      'Durable server OAuth state directory (STUDYFLOW_GOOGLE_OAUTH_STATE_DIR) is missing or not writable.';
  }

  const enabled = disabledReason === null;

  return {
    enabled,
    disabledReason,
    clientId: enabled ? clientId : '',
    clientSecret: enabled ? clientSecret : '',
    sessionSecret: enabled ? sessionSecret : '',
    firebaseProjectId,
    stateDir: enabled ? stateDir : '',
    allowedRedirectUris: enabled ? allowedRedirectUris : [],
    allowedAppOrigins: Array.from(allowedOriginSet),
    oauthAuthEndpoint: env.STUDYFLOW_GOOGLE_OAUTH_AUTH_ENDPOINT?.trim() || GOOGLE_OAUTH_AUTH_ENDPOINT,
    oauthTokenEndpoint: env.STUDYFLOW_GOOGLE_OAUTH_TOKEN_ENDPOINT?.trim() || GOOGLE_OAUTH_TOKEN_ENDPOINT,
    oauthRevokeEndpoint: env.STUDYFLOW_GOOGLE_OAUTH_REVOKE_ENDPOINT?.trim() || GOOGLE_OAUTH_REVOKE_ENDPOINT,
    googleJwksUrl: env.STUDYFLOW_GOOGLE_OIDC_JWKS_URL?.trim() || GOOGLE_OIDC_JWKS_URL,
    firebaseJwksUrl: env.STUDYFLOW_FIREBASE_JWKS_URL?.trim() || FIREBASE_JWKS_URL,
    calendarApiBaseUrl:
      env.STUDYFLOW_GOOGLE_CALENDAR_API_BASE_URL?.trim() || 'https://www.googleapis.com/calendar/v3',
    driveApiBaseUrl:
      env.STUDYFLOW_GOOGLE_DRIVE_API_BASE_URL?.trim() || 'https://www.googleapis.com/drive/v3',
    driveUploadBaseUrl:
      env.STUDYFLOW_GOOGLE_DRIVE_UPLOAD_BASE_URL?.trim() || 'https://www.googleapis.com/upload/drive/v3',
  };
}

export function validateGrantedScopes(rawScopeString: unknown): {
  ok: true;
  scopes: string[];
} | {
  ok: false;
  reason: string;
} {
  if (typeof rawScopeString !== 'string' || !rawScopeString.trim()) {
    return { ok: false, reason: 'Granted OAuth scope string is missing.' };
  }
  const scopes = Array.from(new Set(rawScopeString.trim().split(/\s+/).filter(Boolean)));
  for (const scope of scopes) {
    if (!ALLOWED_GOOGLE_SCOPES.has(scope)) {
      return {
        ok: false,
        reason: `Refusing unapproved Google OAuth scope: ${scope}`,
      };
    }
  }
  for (const required of REQUIRED_GOOGLE_SCOPES) {
    if (!scopes.includes(required)) {
      return {
        ok: false,
        reason: `Missing required Google OAuth scope: ${required}`,
      };
    }
  }
  return { ok: true, scopes };
}

export function resolveRequestAppOrigin(
  req: Pick<IncomingMessage, 'headers' | 'socket'>,
  config: GoogleWorkspaceServerConfig,
): { ok: true; appOrigin: string; redirectUri: string; isHttps: boolean } | { ok: false; reason: string } {
  const hostHeader = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .split(',')[0]
    .trim();
  const protoHeader = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (!hostHeader) {
    return { ok: false, reason: 'Missing Host header.' };
  }

  const isLoopbackHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(hostHeader);
  const scheme = protoHeader === 'https' || protoHeader === 'http'
    ? protoHeader
    : isLoopbackHost
      ? 'http'
      : 'https';

  if (scheme === 'http' && !isLoopbackHost) {
    return { ok: false, reason: 'Non-loopback OAuth requires HTTPS.' };
  }

  const candidateOrigin = `${scheme}://${hostHeader}`.toLowerCase();
  const matchedRedirect = config.allowedRedirectUris.find((uri) => {
    try {
      return new URL(uri).origin.toLowerCase() === candidateOrigin;
    } catch {
      return false;
    }
  });

  if (!matchedRedirect) {
    return {
      ok: false,
      reason: 'Request origin is not in the server OAuth redirect URI allowlist.',
    };
  }

  return {
    ok: true,
    appOrigin: new URL(matchedRedirect).origin,
    redirectUri: matchedRedirect,
    isHttps: scheme === 'https',
  };
}

export function validateMutationCsrf(
  req: Pick<IncomingMessage, 'headers' | 'socket'>,
  config: GoogleWorkspaceServerConfig,
): { ok: true } | { ok: false; reason: string } {
  const secFetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, reason: 'Cross-site request blocked by Sec-Fetch-Site policy.' };
  }

  const originInfo = resolveRequestAppOrigin(req, config);
  if (!originInfo.ok) {
    return { ok: false, reason: originInfo.reason };
  }
  const expectedOrigin = originInfo.appOrigin.toLowerCase();

  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const rawReferer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';

  if (rawOrigin) {
    try {
      const parsedOrigin = new URL(rawOrigin);
      if (parsedOrigin.origin.toLowerCase() !== expectedOrigin) {
        return { ok: false, reason: 'Origin header does not match StudyFlow host.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Malformed Origin header.' };
    }
  }

  if (rawReferer) {
    try {
      const parsedReferer = new URL(rawReferer);
      if (parsedReferer.origin.toLowerCase() !== expectedOrigin) {
        return { ok: false, reason: 'Referer origin does not match StudyFlow host.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'Malformed Referer header.' };
    }
  }

  return { ok: false, reason: 'Missing Origin or Referer header on state-changing request.' };
}
