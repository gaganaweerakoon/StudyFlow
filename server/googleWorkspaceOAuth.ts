import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  REQUIRED_GOOGLE_SCOPES,
  resolveRequestAppOrigin,
  validateGrantedScopes,
  validateMutationCsrf,
  type GoogleWorkspaceServerConfig,
} from './googleWorkspaceConfig.ts';
import {
  createPkcePair,
  randomToken,
  sha256Hex,
  signSessionCookieValue,
  verifyFirebaseIdToken,
  verifyGoogleIdToken,
  verifySessionCookieValue,
  type FetchLike,
} from './googleWorkspaceCrypto.ts';
import type { EncryptedGoogleWorkspaceStore } from './googleWorkspaceStore.ts';

export const SESSION_COOKIE_NAME = 'sf_google_session';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface GoogleWorkspaceRouteContext {
  config: GoogleWorkspaceServerConfig;
  store: EncryptedGoogleWorkspaceStore | null;
  fetchImpl: FetchLike;
  nowMs: () => number;
}

export function jsonNoStore(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(val);
    } catch {
      out[name] = val;
    }
  }
  return out;
}

export function buildSessionSetCookieHeader(value: string, isHttps: boolean): string {
  const encoded = encodeURIComponent(value);
  if (isHttps) {
    return `${SESSION_COOKIE_NAME}=${encoded}; Path=/api/integrations/google; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=2592000`;
  }
  return `${SESSION_COOKIE_NAME}=${encoded}; Path=/api/integrations/google; HttpOnly; SameSite=Lax; Max-Age=2592000`;
}

export function buildSessionClearCookieHeader(isHttps: boolean): string {
  if (isHttps) {
    return `${SESSION_COOKIE_NAME}=; Path=/api/integrations/google; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`;
  }
  return `${SESSION_COOKIE_NAME}=; Path=/api/integrations/google; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function extractBearerToken(req: IncomingMessage): string | null {
  const raw = req.headers.authorization;
  if (typeof raw !== 'string') return null;
  const match = raw.match(/^Bearer\s+([A-Za-z0-9._~+/=-]{20,8192})$/);
  return match ? match[1] : null;
}

export function canonicalWebWorkspaceId(studyflowUid: string): string {
  return `web:${studyflowUid}`;
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 32 * 1024 * 1024,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendOAuthPopupHtml(
  res: ServerResponse,
  status: number,
  input: {
    targetOrigin: string | null;
    payload: { type: 'studyflow:google-oauth-result'; ok: boolean; accountSub?: string; errorCode?: string; message?: string };
    heading: string;
    detail: string;
  },
): void {
  const serializedPayload = JSON.stringify(input.payload).replace(/</g, '\\u003c');
  const serializedOrigin = input.targetOrigin ? JSON.stringify(input.targetOrigin).replace(/</g, '\\u003c') : 'null';

  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  );
  res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>StudyFlow Google Connection</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; color: #111827; background: #f8fafc; }
    .card { max-width: 420px; margin: 40px auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
    h1 { font-size: 16px; margin: 0 0 8px; }
    p { font-size: 13px; color: #475569; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(input.heading)}</h1>
    <p>${escapeHtml(input.detail)}</p>
  </main>
  <script>
    (function () {
      var targetOrigin = ${serializedOrigin};
      var payload = ${serializedPayload};
      try {
        if (window.opener && targetOrigin) {
          window.opener.postMessage(payload, targetOrigin);
        }
      } catch (_) {}
      try {
        window.setTimeout(function () { window.close(); }, 250);
      } catch (_) {}
    })();
  </script>
</body>
</html>`);
}

export async function revokeGoogleTokenBestEffort(
  config: GoogleWorkspaceServerConfig,
  fetchImpl: FetchLike,
  token: string | null | undefined,
): Promise<void> {
  if (!token) return;
  try {
    await fetchImpl(config.oauthRevokeEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    // Ignore revocation network failures so local session cleanup still completes fail-closed.
  }
}

export async function handleGoogleStatus(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  if (!ctx.config.enabled || !ctx.store) {
    return jsonNoStore(res, 200, {
      enabled: false,
      disabledReason: ctx.config.disabledReason,
      connected: false,
      accountSub: null,
      grantedScopes: [],
      calendarBinding: null,
    });
  }

  const bearer = extractBearerToken(req);
  if (!bearer) {
    return jsonNoStore(res, 200, {
      enabled: true,
      disabledReason: null,
      authenticated: false,
      connected: false,
      accountSub: null,
      grantedScopes: [],
      calendarBinding: null,
    });
  }

  let caller;
  try {
    caller = await verifyFirebaseIdToken({
      idToken: bearer,
      projectId: ctx.config.firebaseProjectId,
      jwksUrl: ctx.config.firebaseJwksUrl,
      fetchImpl: ctx.fetchImpl,
      nowMs: ctx.nowMs(),
    });
  } catch {
    return jsonNoStore(res, 401, {
      code: 'revoked',
      message: 'StudyFlow authentication could not be verified.',
    });
  }

  const workspaceId = canonicalWebWorkspaceId(caller.uid);
  const cookies = parseCookieHeader(req.headers.cookie);
  const sessionId = verifySessionCookieValue(ctx.config.sessionSecret, cookies[SESSION_COOKIE_NAME]);
  if (!sessionId) {
    return jsonNoStore(res, 200, {
      enabled: true,
      disabledReason: null,
      authenticated: true,
      connected: false,
      accountSub: null,
      grantedScopes: [],
      calendarBinding: null,
    });
  }

  const session = await ctx.store.getSession(sessionId);
  if (
    !session ||
    session.studyflowUid !== caller.uid ||
    session.workspaceId !== workspaceId
  ) {
    return jsonNoStore(res, 200, {
      enabled: true,
      disabledReason: null,
      authenticated: true,
      connected: false,
      accountSub: null,
      grantedScopes: [],
      calendarBinding: null,
    });
  }

  const scopeCheck = validateGrantedScopes(session.grantedScopes.join(' '));
  if (!scopeCheck.ok) {
    return jsonNoStore(res, 200, {
      enabled: true,
      disabledReason: null,
      authenticated: true,
      connected: false,
      accountSub: null,
      grantedScopes: [],
      calendarBinding: null,
    });
  }

  const binding = await ctx.store.getCalendarBinding(caller.uid, workspaceId, session.googleSub);

  return jsonNoStore(res, 200, {
    enabled: true,
    disabledReason: null,
    authenticated: true,
    connected: true,
    accountSub: session.googleSub,
    grantedScopes: [...session.grantedScopes],
    calendarBinding: binding
      ? {
          calendarId: binding.calendarId,
          summary: binding.summary,
          timeZone: binding.timeZone,
          lastSyncedAt: binding.lastSyncedAt,
          ownedEventCount: Object.keys(binding.ownedEventIds).length,
        }
      : null,
  });
}

export async function handleGoogleOAuthStart(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  if (!ctx.config.enabled || !ctx.store) {
    return jsonNoStore(res, 503, {
      code: 'disabled',
      message: ctx.config.disabledReason ?? 'Google integrations are disabled on this server.',
    });
  }

  const csrf = validateMutationCsrf(req, ctx.config);
  if (!csrf.ok) {
    return jsonNoStore(res, 403, { code: 'csrf_denied', message: csrf.reason });
  }

  const bearer = extractBearerToken(req);
  if (!bearer) {
    return jsonNoStore(res, 401, { code: 'unauthenticated', message: 'Sign in to StudyFlow first.' });
  }

  let caller;
  try {
    caller = await verifyFirebaseIdToken({
      idToken: bearer,
      projectId: ctx.config.firebaseProjectId,
      jwksUrl: ctx.config.firebaseJwksUrl,
      fetchImpl: ctx.fetchImpl,
      nowMs: ctx.nowMs(),
    });
  } catch (err) {
    return jsonNoStore(res, 401, {
      code: 'unauthenticated',
      message: err instanceof Error ? err.message : 'Invalid StudyFlow auth token.',
    });
  }

  const originInfo = resolveRequestAppOrigin(req, ctx.config);
  if (!originInfo.ok) {
    return jsonNoStore(res, 403, { code: 'redirect_not_allowed', message: originInfo.reason });
  }

  const rawState = randomToken(32);
  const nonce = randomToken(24);
  const pkce = createPkcePair();
  const workspaceId = canonicalWebWorkspaceId(caller.uid);

  await ctx.store.savePendingState({
    stateHash: sha256Hex(rawState),
    studyflowUid: caller.uid,
    workspaceId,
    pkceVerifier: pkce.verifier,
    nonce,
    redirectUri: originInfo.redirectUri,
    appOrigin: originInfo.appOrigin,
    expiresAtMs: ctx.nowMs() + OAUTH_STATE_TTL_MS,
  });

  const authUrl = new URL(ctx.config.oauthAuthEndpoint);
  authUrl.searchParams.set('client_id', ctx.config.clientId);
  authUrl.searchParams.set('redirect_uri', originInfo.redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', REQUIRED_GOOGLE_SCOPES.join(' '));
  authUrl.searchParams.set('state', rawState);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', pkce.challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'false');

  return jsonNoStore(res, 200, { authUrl: authUrl.toString() });
}

export async function handleGoogleOAuthCallback(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  if (!ctx.config.enabled || !ctx.store) {
    return sendOAuthPopupHtml(res, 503, {
      targetOrigin: null,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'disabled' },
      heading: 'Google Integrations Unavailable',
      detail: 'Live Google Workspace integrations are disabled on this server.',
    });
  }

  const requestOrigin = resolveRequestAppOrigin(req, ctx.config);
  const url = new URL(req.url ?? '/', 'http://localhost');
  const rawState = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  const oauthError = url.searchParams.get('error') ?? '';

  if (!rawState) {
    return sendOAuthPopupHtml(res, 400, {
      targetOrigin: requestOrigin.ok ? requestOrigin.appOrigin : null,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'invalid_state' },
      heading: 'Connection Could Not Be Verified',
      detail: 'OAuth state parameter is missing. Close this window and try connecting again.',
    });
  }

  // Consume single-use state immediately before any upstream call or error exit.
  const stateRecord = await ctx.store.consumePendingState(rawState);
  if (!stateRecord) {
    return sendOAuthPopupHtml(res, 400, {
      targetOrigin: requestOrigin.ok ? requestOrigin.appOrigin : null,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'invalid_state' },
      heading: 'Connection Session Expired',
      detail: 'This Google sign-in link expired or was already used. Close this window and try again.',
    });
  }

  if (!requestOrigin.ok || requestOrigin.redirectUri !== stateRecord.redirectUri) {
    return sendOAuthPopupHtml(res, 403, {
      targetOrigin: stateRecord.appOrigin,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'redirect_mismatch' },
      heading: 'Connection Host Mismatch',
      detail: 'The OAuth callback host did not match the starting StudyFlow host.',
    });
  }

  if (oauthError || !code) {
    return sendOAuthPopupHtml(res, 400, {
      targetOrigin: stateRecord.appOrigin,
      payload: {
        type: 'studyflow:google-oauth-result',
        ok: false,
        errorCode: oauthError === 'access_denied' ? 'access_denied' : 'oauth_error',
      },
      heading: 'Google Connection Cancelled',
      detail: 'No Google permissions were granted. Close this window to return to StudyFlow.',
    });
  }

  let tokenJson: Record<string, unknown>;
  try {
    const tokenRes = await ctx.fetchImpl(ctx.config.oauthTokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: ctx.config.clientId,
        client_secret: ctx.config.clientSecret,
        redirect_uri: stateRecord.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: stateRecord.pkceVerifier,
      }).toString(),
    });
    if (!tokenRes.ok) {
      throw new Error(`TOKEN_EXCHANGE_HTTP_${tokenRes.status}`);
    }
    tokenJson = (await tokenRes.json()) as Record<string, unknown>;
  } catch {
    return sendOAuthPopupHtml(res, 502, {
      targetOrigin: stateRecord.appOrigin,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'token_exchange_failed' },
      heading: 'Could Not Complete Google Sign-In',
      detail: 'Google authorization exchange failed. Close this window and try again.',
    });
  }

  const accessToken = typeof tokenJson.access_token === 'string' ? tokenJson.access_token : '';
  const refreshToken = typeof tokenJson.refresh_token === 'string' ? tokenJson.refresh_token : null;
  const idToken = typeof tokenJson.id_token === 'string' ? tokenJson.id_token : '';
  const expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600;

  if (!accessToken || !idToken) {
    await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, refreshToken || accessToken);
    return sendOAuthPopupHtml(res, 400, {
      targetOrigin: stateRecord.appOrigin,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'missing_tokens' },
      heading: 'Incomplete Google Authorization',
      detail: 'Google did not return a verified identity token. Close this window and try again.',
    });
  }

  const scopeValidation = validateGrantedScopes(tokenJson.scope);
  if (!scopeValidation.ok) {
    await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, refreshToken || accessToken);
    return sendOAuthPopupHtml(res, 403, {
      targetOrigin: stateRecord.appOrigin,
      payload: {
        type: 'studyflow:google-oauth-result',
        ok: false,
        errorCode: 'scope_violation',
        message: scopeValidation.reason,
      },
      heading: 'Permission Check Failed',
      detail: 'StudyFlow rejected the Google grant because requested scopes did not match strictly allowed permissions.',
    });
  }

  let googleIdentity;
  try {
    googleIdentity = await verifyGoogleIdToken({
      idToken,
      clientId: ctx.config.clientId,
      expectedNonce: stateRecord.nonce,
      jwksUrl: ctx.config.googleJwksUrl,
      fetchImpl: ctx.fetchImpl,
      nowMs: ctx.nowMs(),
    });
  } catch {
    await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, refreshToken || accessToken);
    return sendOAuthPopupHtml(res, 403, {
      targetOrigin: stateRecord.appOrigin,
      payload: { type: 'studyflow:google-oauth-result', ok: false, errorCode: 'identity_verification_failed' },
      heading: 'Identity Verification Failed',
      detail: 'Google account identity could not be verified. Close this window and try again.',
    });
  }

  const nowIso = new Date(ctx.nowMs()).toISOString();
  const sessionId = randomToken(32);
  const { installed, replacedSessions } = await ctx.store.installSession({
    sessionId,
    studyflowUid: stateRecord.studyflowUid,
    workspaceId: stateRecord.workspaceId,
    googleSub: googleIdentity.sub,
    grantedScopes: scopeValidation.scopes,
    accessToken,
    refreshToken,
    tokenExpiresAtMs: ctx.nowMs() + Math.max(60, expiresInSec) * 1000,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  // If the user switched to a different Google account, best-effort revoke only
  // the replaced different-account grant so the newly installed grant stays intact.
  for (const replaced of replacedSessions) {
    if (replaced.googleSub === installed.googleSub) continue;
    const staleToken = replaced.refreshToken || replaced.accessToken;
    if (staleToken && staleToken !== installed.refreshToken && staleToken !== installed.accessToken) {
      await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, staleToken);
    }
  }

  const signedCookie = signSessionCookieValue(ctx.config.sessionSecret, sessionId);
  res.setHeader('Set-Cookie', buildSessionSetCookieHeader(signedCookie, requestOrigin.isHttps));

  return sendOAuthPopupHtml(res, 200, {
    targetOrigin: stateRecord.appOrigin,
    payload: {
      type: 'studyflow:google-oauth-result',
      ok: true,
      accountSub: googleIdentity.sub,
    },
    heading: 'Google Connected',
    detail: 'StudyFlow connected your Google account without modifying any Calendar events or Drive backups.',
  });
}

export async function handleGoogleDisconnect(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  if (!ctx.config.enabled || !ctx.store) {
    return jsonNoStore(res, 503, {
      code: 'disabled',
      message: ctx.config.disabledReason ?? 'Google integrations are disabled on this server.',
    });
  }

  const csrf = validateMutationCsrf(req, ctx.config);
  if (!csrf.ok) {
    return jsonNoStore(res, 403, { code: 'csrf_denied', message: csrf.reason });
  }

  const bearer = extractBearerToken(req);
  if (!bearer) {
    return jsonNoStore(res, 401, { code: 'unauthenticated', message: 'Sign in to StudyFlow first.' });
  }

  let caller;
  try {
    caller = await verifyFirebaseIdToken({
      idToken: bearer,
      projectId: ctx.config.firebaseProjectId,
      jwksUrl: ctx.config.firebaseJwksUrl,
      fetchImpl: ctx.fetchImpl,
      nowMs: ctx.nowMs(),
    });
  } catch {
    return jsonNoStore(res, 401, { code: 'unauthenticated', message: 'Invalid StudyFlow auth token.' });
  }

  const originInfo = resolveRequestAppOrigin(req, ctx.config);
  const isHttps = originInfo.ok ? originInfo.isHttps : false;
  const cookies = parseCookieHeader(req.headers.cookie);
  const sessionId = verifySessionCookieValue(ctx.config.sessionSecret, cookies[SESSION_COOKIE_NAME]);

  if (sessionId) {
    const deletion = await ctx.store.deleteSessionForCaller(
      sessionId,
      caller.uid,
      canonicalWebWorkspaceId(caller.uid),
    );
    if (deletion.status === 'deleted') {
      await revokeGoogleTokenBestEffort(
        ctx.config,
        ctx.fetchImpl,
        deletion.session.refreshToken || deletion.session.accessToken,
      );
    } else if (deletion.status === 'wrong_account') {
      return jsonNoStore(res, 403, {
        code: 'wrong_account',
        message: 'Session does not belong to the signed-in StudyFlow user.',
      });
    }
  }

  res.setHeader('Set-Cookie', buildSessionClearCookieHeader(isHttps));
  return jsonNoStore(res, 200, { ok: true });
}
