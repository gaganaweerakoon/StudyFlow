import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  validateGrantedScopes,
  validateMutationCsrf,
  type GoogleWorkspaceServerConfig,
} from './googleWorkspaceConfig.ts';
import {
  canonicalJsonSha256,
  computeDriveAccountSubHash,
  sha256BytesHex,
  verifyFirebaseIdToken,
  verifySessionCookieValue,
} from './googleWorkspaceCrypto.ts';
import {
  canonicalWebWorkspaceId,
  extractBearerToken,
  jsonNoStore,
  parseCookieHeader,
  readJsonBody,
  revokeGoogleTokenBestEffort,
  SESSION_COOKIE_NAME,
  type GoogleWorkspaceRouteContext,
} from './googleWorkspaceOAuth.ts';
import type { StoredOAuthSession } from './googleWorkspaceStore.ts';

import {
  DEFAULT_MAX_DRIVE_BACKUP_BYTES as MAX_DRIVE_BACKUP_BYTES,
  DRIVE_BACKUP_REQUEST_LIMIT_MESSAGE,
  MAX_DRIVE_BACKUP_REQUEST_BYTES,
} from '../src/integrations/googleDrive/types.ts';
const refreshInFlight = new Map<string, Promise<StoredOAuthSession>>();
// In-process per-scope queue to serialize Calendar ensure and Drive idempotent backup steps.
const scopedOperationLocks = new Map<string, Promise<void>>();

function withScopedOperationLock<T>(scopeKey: string, task: () => Promise<T>): Promise<T> {
  const prev = scopedOperationLocks.get(scopeKey) ?? Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  scopedOperationLocks.set(scopeKey, tail);
  tail.finally(() => {
    if (scopedOperationLocks.get(scopeKey) === tail) {
      scopedOperationLocks.delete(scopeKey);
    }
  });
  return run;
}

const HEX_64_RE = /^[a-f0-9]{64}$/;

function isSafeSecondaryCalendarId(calendarId: string): boolean {
  const trimmed = calendarId.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower === 'primary') return false;
  if (lower.includes('@') && !lower.endsWith('@group.calendar.google.com')) return false;
  return /^[A-Za-z0-9_.@+-]{4,256}$/.test(trimmed);
}

function isValidEventId(eventId: unknown): eventId is string {
  return typeof eventId === 'string' && /^[a-v0-9]{5,1024}$/.test(eventId);
}

function isValidDriveFileId(driveFileId: unknown): driveFileId is string {
  return typeof driveFileId === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(driveFileId);
}

async function revokeStaleRefreshTokensSafely(
  ctx: GoogleWorkspaceRouteContext,
  session: StoredOAuthSession,
  nextAccess: string,
  rotatedRefreshToken: string | null,
  reason: 'deleted' | 'superseded' | 'version_mismatch',
  replacementSession?: StoredOAuthSession,
): Promise<void> {
  // Never revoke if a newer active session on the same Google account exists
  // (Google OAuth revocation revokes the grant for the (client_id, sub) pair).
  if (reason === 'version_mismatch') {
    return;
  }
  if (reason === 'superseded') {
    if (!replacementSession || replacementSession.googleSub === session.googleSub) {
      return;
    }
    if (
      rotatedRefreshToken &&
      rotatedRefreshToken !== replacementSession.refreshToken &&
      rotatedRefreshToken !== replacementSession.accessToken
    ) {
      await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, rotatedRefreshToken);
      return;
    }
    if (
      nextAccess &&
      nextAccess !== replacementSession.accessToken &&
      nextAccess !== replacementSession.refreshToken
    ) {
      await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, nextAccess);
    }
    return;
  }

  // reason === 'deleted': session was disconnected and no active replacement exists on this workspace.
  if (rotatedRefreshToken && rotatedRefreshToken !== session.refreshToken) {
    await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, rotatedRefreshToken);
  }
  if (nextAccess) {
    await revokeGoogleTokenBestEffort(ctx.config, ctx.fetchImpl, nextAccess);
  }
}

async function refreshSessionToken(
  session: StoredOAuthSession,
  ctx: GoogleWorkspaceRouteContext,
): Promise<StoredOAuthSession> {
  const flightKey = `${session.sessionId}:${session.sessionVersion}`;
  const existing = refreshInFlight.get(flightKey);
  if (existing) return existing;

  const task = (async () => {
    if (!ctx.store) {
      throw new Error('REVOKED');
    }
    const latest = await ctx.store.getSession(session.sessionId);
    if (
      !latest ||
      latest.studyflowUid !== session.studyflowUid ||
      latest.workspaceId !== session.workspaceId ||
      latest.googleSub !== session.googleSub ||
      latest.sessionVersion !== session.sessionVersion
    ) {
      throw new Error('REVOKED');
    }
    if (!latest.refreshToken) {
      throw new Error('REVOKED');
    }

    const res = await ctx.fetchImpl(ctx.config.oauthTokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: ctx.config.clientId,
        client_secret: ctx.config.clientSecret,
        refresh_token: latest.refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        await ctx.store.deleteSession(latest.sessionId, latest.sessionVersion);
        throw new Error('REVOKED');
      }
      throw new Error(`TOKEN_REFRESH_HTTP_${res.status}`);
    }

    const json = (await res.json()) as Record<string, unknown>;
    const nextAccess = typeof json.access_token === 'string' ? json.access_token : '';
    const rotatedRefreshToken =
      typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null;
    if (!nextAccess) {
      throw new Error('REVOKED');
    }

    let nextScopes = latest.grantedScopes;
    if (typeof json.scope === 'string' && json.scope.trim()) {
      const check = validateGrantedScopes(json.scope);
      if (!check.ok) {
        await ctx.store.deleteSession(latest.sessionId, latest.sessionVersion);
        throw new Error('SCOPE_VIOLATION');
      }
      nextScopes = check.scopes;
    }

    const expiresInSec = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    const cas = await ctx.store.compareAndSetRefreshedSession({
      expectedSessionId: latest.sessionId,
      expectedStudyflowUid: latest.studyflowUid,
      expectedWorkspaceId: latest.workspaceId,
      expectedGoogleSub: latest.googleSub,
      expectedSessionVersion: latest.sessionVersion,
      expectedPreviousRefreshToken: latest.refreshToken,
      updated: {
        accessToken: nextAccess,
        refreshToken: rotatedRefreshToken ?? latest.refreshToken,
        grantedScopes: nextScopes,
        tokenExpiresAtMs: ctx.nowMs() + Math.max(60, expiresInSec) * 1000,
        updatedAt: new Date(ctx.nowMs()).toISOString(),
      },
    });

    if (!cas.ok) {
      await revokeStaleRefreshTokensSafely(
        ctx,
        latest,
        nextAccess,
        rotatedRefreshToken,
        cas.reason,
        cas.replacementSession,
      );
      throw new Error('REVOKED');
    }

    return cas.session;
  })().finally(() => {
    refreshInFlight.delete(flightKey);
  });

  refreshInFlight.set(flightKey, task);
  return task;
}

async function ensureSessionActiveOrRespondRevoked(
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
  session: StoredOAuthSession,
): Promise<boolean> {
  if (!ctx.store) {
    jsonNoStore(res, 503, { code: 'disabled', message: 'Google integrations are disabled on this server.' });
    return false;
  }
  const current = await ctx.store.getSession(session.sessionId);
  if (
    !current ||
    current.studyflowUid !== session.studyflowUid ||
    current.workspaceId !== session.workspaceId ||
    current.googleSub !== session.googleSub ||
    current.sessionVersion !== session.sessionVersion
  ) {
    jsonNoStore(res, 401, {
      code: 'revoked',
      message: 'Google Workspace session changed or was disconnected. Retry or reconnect.',
    });
    return false;
  }
  return true;
}

async function requireSession(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
  options: { requireCsrf: boolean; expectedAccountSub?: string | null },
): Promise<{ session: StoredOAuthSession; studyflowUid: string; workspaceId: string } | null> {
  if (!ctx.config.enabled || !ctx.store) {
    jsonNoStore(res, 503, {
      code: 'disabled',
      message: ctx.config.disabledReason ?? 'Google integrations are disabled on this server.',
    });
    return null;
  }

  if (options.requireCsrf) {
    const csrf = validateMutationCsrf(req, ctx.config);
    if (!csrf.ok) {
      jsonNoStore(res, 403, { code: 'csrf_denied', message: csrf.reason });
      return null;
    }
  }

  const bearer = extractBearerToken(req);
  if (!bearer) {
    jsonNoStore(res, 401, { code: 'revoked', message: 'StudyFlow authorization is required.' });
    return null;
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
    jsonNoStore(res, 401, { code: 'revoked', message: 'StudyFlow authentication is invalid.' });
    return null;
  }

  const workspaceId = canonicalWebWorkspaceId(caller.uid);
  const cookies = parseCookieHeader(req.headers.cookie);
  const sessionId = verifySessionCookieValue(ctx.config.sessionSecret, cookies[SESSION_COOKIE_NAME]);
  if (!sessionId) {
    jsonNoStore(res, 401, { code: 'revoked', message: 'Google Workspace is not connected.' });
    return null;
  }

  let session = await ctx.store.getSession(sessionId);
  if (!session || session.studyflowUid !== caller.uid || session.workspaceId !== workspaceId) {
    jsonNoStore(res, 403, {
      code: 'wrong_account',
      message: 'Google Workspace session does not match the signed-in StudyFlow account.',
    });
    return null;
  }

  const scopeCheck = validateGrantedScopes(session.grantedScopes.join(' '));
  if (!scopeCheck.ok) {
    jsonNoStore(res, 403, { code: 'scope_violation', message: scopeCheck.reason });
    return null;
  }

  if (options.expectedAccountSub && session.googleSub !== options.expectedAccountSub) {
    jsonNoStore(res, 403, {
      code: 'wrong_account',
      message: 'Connected Google account does not match expected account.',
    });
    return null;
  }

  if (session.tokenExpiresAtMs <= ctx.nowMs() + 60_000) {
    try {
      session = await refreshSessionToken(session, ctx);
    } catch (err) {
      const tag = err instanceof Error ? err.message : '';
      if (tag === 'SCOPE_VIOLATION') {
        jsonNoStore(res, 403, {
          code: 'scope_violation',
          message: 'Refreshed Google token violated allowed scopes.',
        });
        return null;
      }
      jsonNoStore(res, 401, {
        code: 'revoked',
        message: 'Google authorization expired or was revoked. Reconnect to continue.',
      });
      return null;
    }
  }

  if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, session))) {
    return null;
  }

  return { session, studyflowUid: caller.uid, workspaceId };
}

function mapGoogleApiStatus(status: number, fallbackCode: string): { httpStatus: number; code: string; retryable: boolean } {
  if (status === 401) return { httpStatus: 401, code: 'revoked', retryable: false };
  if (status === 403) return { httpStatus: 403, code: 'scope_violation', retryable: false };
  if (status === 429 || status === 503) return { httpStatus: status, code: 'rate_limited', retryable: true };
  if (status === 404 || status === 410) return { httpStatus: status, code: 'not_found', retryable: false };
  return { httpStatus: 502, code: fallbackCode, retryable: true };
}

export async function handleCalendarEnsure(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 64 * 1024);
  } catch {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid request body.' });
  }

  const accountSub = typeof body.accountSub === 'string' ? body.accountSub.trim() : null;
  const authCtx = await requireSession(req, res, ctx, { requireCsrf: true, expectedAccountSub: accountSub });
  if (!authCtx || !ctx.store) return;

  const summary = typeof body.summary === 'string' && body.summary.trim() ? body.summary.trim().slice(0, 120) : 'StudyFlow';
  const timeZone = typeof body.timeZone === 'string' && body.timeZone.trim() ? body.timeZone.trim().slice(0, 100) : 'UTC';
  const clientCalendarId = typeof body.existingCalendarId === 'string' && body.existingCalendarId.trim()
    ? body.existingCalendarId.trim()
    : null;

  if (clientCalendarId && !isSafeSecondaryCalendarId(clientCalendarId)) {
    return jsonNoStore(res, 403, {
      code: 'primary_calendar_forbidden',
      message: 'StudyFlow only operates on its dedicated secondary calendar.',
    });
  }

  const lockKey = `cal:${authCtx.studyflowUid}:${authCtx.workspaceId}:${authCtx.session.googleSub}`;
  await withScopedOperationLock(lockKey, async () => {
    const store = ctx.store!;
    let ensureState: Awaited<ReturnType<typeof store.getCalendarEnsureState>>;
    try {
      ensureState = await store.getCalendarEnsureState(
        authCtx.studyflowUid,
        authCtx.workspaceId,
        authCtx.session.googleSub,
      );
    } catch {
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'StudyFlow calendar ownership record is inaccessible; failing closed without creating a calendar.',
      });
    }

    if (ensureState.pending) {
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'Dedicated StudyFlow calendar creation outcome is indeterminate; failing closed to prevent duplicates.',
      });
    }

    // Never trust client-supplied existingCalendarId as a fallback binding target.
    const boundCalendarId = ensureState.binding?.calendarId ?? null;
    if (boundCalendarId) {
      if (!isSafeSecondaryCalendarId(boundCalendarId)) {
        return jsonNoStore(res, 403, {
          code: 'primary_calendar_forbidden',
          message: 'Refused unsafe bound calendar ID.',
        });
      }
      if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

      let verifyRes: Response;
      try {
        verifyRes = await ctx.fetchImpl(
          `${ctx.config.calendarApiBaseUrl}/calendars/${encodeURIComponent(boundCalendarId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
          },
        );
      } catch {
        return jsonNoStore(res, 502, {
          code: 'transport_error',
          retryable: true,
          message: 'Could not reach Google Calendar to verify dedicated StudyFlow calendar.',
        });
      }

      if (verifyRes.ok) {
        let calData: { id?: string; primary?: boolean };
        try {
          calData = (await verifyRes.json()) as { id?: string; primary?: boolean };
        } catch {
          return jsonNoStore(res, 502, {
            code: 'transport_error',
            retryable: false,
            message: 'Invalid response while verifying dedicated StudyFlow calendar.',
          });
        }
        if (calData.primary) {
          return jsonNoStore(res, 403, {
            code: 'primary_calendar_forbidden',
            message: 'Refused primary Google Calendar.',
          });
        }
        if (!calData.id || calData.id !== boundCalendarId || !isSafeSecondaryCalendarId(calData.id)) {
          return jsonNoStore(res, 502, {
            code: 'transport_error',
            retryable: false,
            message: 'Provider calendar ID did not match bound StudyFlow calendar.',
          });
        }
        let ownedEventIds: string[];
        try {
          const binding = await store.setCalendarBinding({
            studyflowUid: authCtx.studyflowUid,
            workspaceId: authCtx.workspaceId,
            googleSub: authCtx.session.googleSub,
            calendarId: boundCalendarId,
            summary,
            timeZone,
          });
          ownedEventIds = Object.keys(binding.ownedEventIds);
        } catch {
          return jsonNoStore(res, 503, {
            code: 'transport_error',
            retryable: false,
            message: 'Failed to update durable calendar binding.',
          });
        }
        return jsonNoStore(res, 200, {
          calendarId: boundCalendarId,
          created: false,
          recreatedFromDeleted: false,
          ownedEventIds,
        });
      }

      if (verifyRes.status !== 404 && verifyRes.status !== 410) {
        if (verifyRes.status === 401) {
          await store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
        }
        const mapped = mapGoogleApiStatus(verifyRes.status, 'transport_error');
        return jsonNoStore(res, mapped.httpStatus, {
          code: mapped.code,
          retryable: mapped.retryable,
          message: 'Could not verify dedicated StudyFlow calendar.',
        });
      }
    }

    if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

    const recreatedFromDeleted = Boolean(boundCalendarId);
    const operationId = crypto.randomUUID();
    let reserveRes: Awaited<ReturnType<typeof store.reserveCalendarCreation>>;
    try {
      reserveRes = await store.reserveCalendarCreation({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        summary,
        timeZone,
        recreatedFromDeleted,
        priorCalendarId: boundCalendarId,
      });
    } catch {
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'Could not persist durable pending calendar record; failing closed.',
      });
    }

    if (!reserveRes.ok) {
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'Dedicated StudyFlow calendar creation state conflicted or is indeterminate; failing closed.',
      });
    }

    if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) {
      await store.abortCalendarCreationPreRequest({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
      }).catch(() => undefined);
      return;
    }

    // Create dedicated secondary calendar via POST /calendars (never reads calendarList or primary).
    let createRes: Response;
    try {
      createRes = await ctx.fetchImpl(`${ctx.config.calendarApiBaseUrl}/calendars`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authCtx.session.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ summary, timeZone }),
      });
    } catch {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'network_error',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Dedicated calendar creation outcome was indeterminate; failing closed to prevent duplicates.',
      });
    }

    if (!createRes.ok) {
      const explicitPreCreateFailure =
        createRes.status === 400 ||
        createRes.status === 401 ||
        createRes.status === 403 ||
        createRes.status === 429;
      if (createRes.status === 401) {
        await store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion).catch(() => undefined);
      }
      if (explicitPreCreateFailure) {
        await store.abortCalendarCreationPreRequest({
          studyflowUid: authCtx.studyflowUid,
          workspaceId: authCtx.workspaceId,
          googleSub: authCtx.session.googleSub,
          operationId,
        }).catch(() => undefined);
        const mapped = mapGoogleApiStatus(createRes.status, 'transport_error');
        return jsonNoStore(res, mapped.httpStatus, {
          code: mapped.code,
          retryable: mapped.retryable,
          message: 'Failed to create dedicated StudyFlow Google Calendar.',
        });
      }
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: `http_${createRes.status}`,
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Dedicated calendar creation outcome was indeterminate; failing closed to prevent duplicates.',
      });
    }

    let createdCal: { id?: string; primary?: boolean };
    try {
      createdCal = (await createRes.json()) as { id?: string; primary?: boolean };
    } catch {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'invalid_create_json',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Dedicated calendar creation returned unreadable metadata; failing closed.',
      });
    }

    if (!createdCal.id || createdCal.primary || !isSafeSecondaryCalendarId(createdCal.id)) {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: createdCal.primary ? 'primary_calendar_returned' : 'invalid_created_calendar_id',
      }).catch(() => undefined);
      return jsonNoStore(res, createdCal.primary ? 403 : 502, {
        code: createdCal.primary ? 'primary_calendar_forbidden' : 'transport_error',
        retryable: false,
        message: 'Provider did not return a valid secondary calendar ID.',
      });
    }

    // Authoritative readback via GET /calendars/{id} to verify the provider echoes the exact created ID.
    let confirmRes: Response;
    try {
      confirmRes = await ctx.fetchImpl(
        `${ctx.config.calendarApiBaseUrl}/calendars/${encodeURIComponent(createdCal.id)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
        },
      );
    } catch {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'readback_network_error',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Could not verify newly created StudyFlow calendar ID; failing closed.',
      });
    }

    if (!confirmRes.ok) {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: `readback_http_${confirmRes.status}`,
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Could not verify newly created StudyFlow calendar ID; failing closed.',
      });
    }

    let confirmedCal: { id?: string; primary?: boolean };
    try {
      confirmedCal = (await confirmRes.json()) as { id?: string; primary?: boolean };
    } catch {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'readback_invalid_json',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Invalid calendar verification response; failing closed.',
      });
    }

    if (
      confirmedCal.primary ||
      confirmedCal.id !== createdCal.id ||
      !isSafeSecondaryCalendarId(confirmedCal.id)
    ) {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'readback_id_mismatch',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: false,
        message: 'Created calendar verification did not echo the expected secondary calendar ID.',
      });
    }

    try {
      await store.commitCalendarCreation({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        calendarId: createdCal.id,
        summary,
        timeZone,
        resetEvents: recreatedFromDeleted,
      });
    } catch {
      await store.markCalendarCreationIndeterminate({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        operationId,
        reason: 'vault_commit_failed',
      }).catch(() => undefined);
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'Failed to commit dedicated StudyFlow calendar binding.',
      });
    }

    return jsonNoStore(res, 200, {
      calendarId: createdCal.id,
      created: true,
      recreatedFromDeleted,
      ownedEventIds: [],
    });
  });
}

export async function handleCalendarUpsert(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 256 * 1024);
  } catch {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid request body.' });
  }

  const accountSub = typeof body.accountSub === 'string' ? body.accountSub.trim() : null;
  const authCtx = await requireSession(req, res, ctx, { requireCsrf: true, expectedAccountSub: accountSub });
  if (!authCtx || !ctx.store) return;

  const calendarId = typeof body.calendarId === 'string' ? body.calendarId.trim() : '';
  const mode = body.mode === 'update' ? 'update' : body.mode === 'create' ? 'create' : null;
  const event = body.event as Record<string, unknown> | undefined;

  if (!isSafeSecondaryCalendarId(calendarId)) {
    return jsonNoStore(res, 403, {
      code: 'primary_calendar_forbidden',
      message: 'StudyFlow refuses to write to primary or personal Google calendars.',
    });
  }

  const binding = await ctx.store.getCalendarBinding(
    authCtx.studyflowUid,
    authCtx.workspaceId,
    authCtx.session.googleSub,
  );
  if (!binding || binding.calendarId !== calendarId) {
    return jsonNoStore(res, 403, {
      code: 'wrong_account',
      message: 'Calendar ID is not bound to this StudyFlow account.',
    });
  }

  if (!mode || !event || !isValidEventId(event.eventId)) {
    return jsonNoStore(res, 400, {
      code: 'transport_error',
      message: 'Invalid calendar event payload or deterministic event ID.',
    });
  }

  const ext = (event.extendedProperties as { private?: Record<string, unknown> } | undefined)?.private;
  if (!ext || ext.studyflowManaged !== 'true' || typeof event.sourceId !== 'string' || typeof event.payloadHash !== 'string') {
    return jsonNoStore(res, 400, {
      code: 'transport_error',
      message: 'Event must carry StudyFlow ownership metadata.',
    });
  }

  const googleEventResource = {
    id: event.eventId,
    summary: event.summary,
    description: event.description,
    ...(typeof event.location === 'string' && event.location ? { location: event.location } : {}),
    start: event.start,
    end: event.end,
    extendedProperties: { private: ext },
  };

  const baseEventsUrl = `${ctx.config.calendarApiBaseUrl}/calendars/${encodeURIComponent(calendarId)}/events`;
  const authHeaders = {
    Authorization: `Bearer ${authCtx.session.accessToken}`,
    'Content-Type': 'application/json',
  };

  if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

  let statusResult: 'created' | 'updated' | 'recovered_conflict' | 'recreated_after_remote_delete';

  if (mode === 'create') {
    const createRes = await ctx.fetchImpl(baseEventsUrl, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(googleEventResource),
    });
    if (createRes.ok) {
      statusResult = 'created';
    } else if (createRes.status === 409) {
      const putRes = await ctx.fetchImpl(`${baseEventsUrl}/${encodeURIComponent(event.eventId)}`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify(googleEventResource),
      });
      if (!putRes.ok) {
        if (putRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
        const mapped = mapGoogleApiStatus(putRes.status, 'transport_error');
        return jsonNoStore(res, mapped.httpStatus, {
          code: putRes.status === 404 || putRes.status === 410 ? 'calendar_deleted' : mapped.code,
          retryable: mapped.retryable,
          message: 'Failed to recover existing calendar event.',
        });
      }
      statusResult = 'recovered_conflict';
    } else if (createRes.status === 404 || createRes.status === 410) {
      return jsonNoStore(res, 410, {
        code: 'calendar_deleted',
        retryable: true,
        message: 'The dedicated StudyFlow calendar was deleted on Google Calendar.',
      });
    } else {
      if (createRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
      const mapped = mapGoogleApiStatus(createRes.status, 'transport_error');
      return jsonNoStore(res, mapped.httpStatus, {
        code: mapped.code,
        retryable: mapped.retryable,
        message: 'Failed to create Google Calendar event.',
      });
    }
  } else {
    const putRes = await ctx.fetchImpl(`${baseEventsUrl}/${encodeURIComponent(event.eventId)}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify(googleEventResource),
    });
    if (putRes.ok) {
      statusResult = 'updated';
    } else if (putRes.status === 404 || putRes.status === 410) {
      const recreateRes = await ctx.fetchImpl(baseEventsUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(googleEventResource),
      });
      if (recreateRes.ok) {
        statusResult = 'recreated_after_remote_delete';
      } else if (recreateRes.status === 404 || recreateRes.status === 410) {
        return jsonNoStore(res, 410, {
          code: 'calendar_deleted',
          retryable: true,
          message: 'The dedicated StudyFlow calendar was deleted on Google Calendar.',
        });
      } else {
        if (recreateRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
        const mapped = mapGoogleApiStatus(recreateRes.status, 'transport_error');
        return jsonNoStore(res, mapped.httpStatus, {
          code: mapped.code,
          retryable: mapped.retryable,
          message: 'Failed to recreate deleted Google Calendar event.',
        });
      }
    } else {
      if (putRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
      const mapped = mapGoogleApiStatus(putRes.status, 'transport_error');
      return jsonNoStore(res, mapped.httpStatus, {
        code: mapped.code,
        retryable: mapped.retryable,
        message: 'Failed to update Google Calendar event.',
      });
    }
  }

  const ownedEventCount = await ctx.store.recordEventOwnership({
    studyflowUid: authCtx.studyflowUid,
    workspaceId: authCtx.workspaceId,
    googleSub: authCtx.session.googleSub,
    calendarId,
    eventId: event.eventId,
    sourceId: event.sourceId,
    payloadHash: event.payloadHash,
  });

  return jsonNoStore(res, 200, { eventId: event.eventId, status: statusResult, ownedEventCount });
}

export async function handleCalendarCancel(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 64 * 1024);
  } catch {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid request body.' });
  }

  const accountSub = typeof body.accountSub === 'string' ? body.accountSub.trim() : null;
  const authCtx = await requireSession(req, res, ctx, { requireCsrf: true, expectedAccountSub: accountSub });
  if (!authCtx || !ctx.store) return;

  const calendarId = typeof body.calendarId === 'string' ? body.calendarId.trim() : '';
  const eventId = body.eventId;

  if (!isSafeSecondaryCalendarId(calendarId) || !isValidEventId(eventId)) {
    return jsonNoStore(res, 403, {
      code: 'primary_calendar_forbidden',
      message: 'Unsafe calendar or event identifier.',
    });
  }

  const binding = await ctx.store.getCalendarBinding(
    authCtx.studyflowUid,
    authCtx.workspaceId,
    authCtx.session.googleSub,
  );
  if (!binding || binding.calendarId !== calendarId || !binding.ownedEventIds[eventId]) {
    return jsonNoStore(res, 403, {
      code: 'wrong_account',
      message: 'Event is not recorded as owned by StudyFlow for this account.',
    });
  }

  if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

  const eventUrl = `${ctx.config.calendarApiBaseUrl}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const headers = { Authorization: `Bearer ${authCtx.session.accessToken}` };
  const ownership = binding.ownedEventIds[eventId];
  const inspected = await ctx.fetchImpl(eventUrl, { method: 'GET', headers });
  let deleteRes = inspected;
  if (inspected.ok) {
    const event = await inspected.json() as {
      id?: string;
      etag?: string;
      extendedProperties?: { private?: Record<string, string> };
    };
    const props = event.extendedProperties?.private;
    if (event.id !== eventId || !event.etag || props?.studyflowManaged !== 'true' ||
        props.studyflowSourceId !== ownership.sourceId || props.studyflowHash !== ownership.payloadHash) {
      return jsonNoStore(res, 403, {
        code: 'wrong_account',
        message: 'Google Calendar event ownership no longer matches the saved StudyFlow record.',
      });
    }
    if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;
    deleteRes = await ctx.fetchImpl(eventUrl, {
      method: 'DELETE',
      headers: { ...headers, 'If-Match': event.etag },
    });
    if (deleteRes.status === 412) {
      return jsonNoStore(res, 409, {
        code: 'transport_error', retryable: true,
        message: 'The Google Calendar event changed while verifying ownership. Retry sync after reviewing it.',
      });
    }
  }

  if (deleteRes.ok || deleteRes.status === 204) {
    const { ownedEventCount } = await ctx.store.removeEventOwnership({
      studyflowUid: authCtx.studyflowUid,
      workspaceId: authCtx.workspaceId,
      googleSub: authCtx.session.googleSub,
      calendarId,
      eventId,
    });
    return jsonNoStore(res, 200, { status: 'deleted', ownedEventCount });
  }

  if (deleteRes.status === 404 || deleteRes.status === 410) {
    const { ownedEventCount } = await ctx.store.removeEventOwnership({
      studyflowUid: authCtx.studyflowUid,
      workspaceId: authCtx.workspaceId,
      googleSub: authCtx.session.googleSub,
      calendarId,
      eventId,
    });
    return jsonNoStore(res, 200, { status: 'already_gone', ownedEventCount });
  }

  if (deleteRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
  const mapped = mapGoogleApiStatus(deleteRes.status, 'transport_error');
  return jsonNoStore(res, mapped.httpStatus, {
    code: mapped.code,
    retryable: mapped.retryable,
    message: 'Failed to cancel Google Calendar event.',
  });
}

interface GoogleDriveFileItem {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string | number;
  sha256Checksum?: string;
  createdTime?: string;
  spaces?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

async function readResponseBufferBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const clHeader = response.headers.get('content-length');
  if (clHeader !== null) {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
  }
  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('PAYLOAD_TOO_LARGE');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function validateStudyFlowBackupEnvelopeJson(input: {
  content: string;
  expectedSubHash: string;
  expectedBackupId: string;
  expectedPayloadSha256: string;
  expectedEnvelopeSha256: string;
}): { ok: true } | { ok: false; code: 'wrong_account' | 'receipt_mismatch'; message: string } {
  if (canonicalJsonSha256(input.content) !== input.expectedEnvelopeSha256) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup envelope SHA-256 does not match canonical serialized content.',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.content);
  } catch {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup content is not valid JSON.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup envelope must be a JSON object.',
    };
  }
  const env = parsed as Record<string, unknown>;
  if (env.format !== 'studyflow.drive.backup' || env.schemaVersion !== 1) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Unrecognized StudyFlow backup envelope format or schema version.',
    };
  }
  if (typeof env.backupId !== 'string' || env.backupId !== input.expectedBackupId) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup envelope ID does not match backup metadata.',
    };
  }
  const accountBinding = env.accountBinding as Record<string, unknown> | undefined;
  if (!accountBinding || typeof accountBinding.subHash !== 'string') {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup envelope is missing account binding metadata.',
    };
  }
  if (accountBinding.subHash !== input.expectedSubHash) {
    return {
      ok: false,
      code: 'wrong_account',
      message: 'Backup envelope belongs to a different Google account.',
    };
  }
  if (
    typeof env.payloadSha256 !== 'string' ||
    !HEX_64_RE.test(env.payloadSha256) ||
    env.payloadSha256 !== input.expectedPayloadSha256 ||
    !env.payload ||
    typeof env.payload !== 'object' ||
    Array.isArray(env.payload)
  ) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup payload checksum or structure is invalid.',
    };
  }
  if (canonicalJsonSha256(env.payload) !== env.payloadSha256) {
    return {
      ok: false,
      code: 'receipt_mismatch',
      message: 'Backup payload digest does not match declared payloadSha256.',
    };
  }
  return { ok: true };
}

// Domain separation keeps the public Drive ownership tag independent of session-cookie signatures.
function driveWorkspaceOwner(secret: string, session: StoredOAuthSession): string {
  return crypto.createHmac('sha256', secret)
    .update(JSON.stringify(['studyflow-drive-owner-v1', session.studyflowUid, session.workspaceId, session.googleSub]))
    .digest('hex');
}

export async function handleDriveListVersions(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const expectedSub = url.searchParams.get('accountSub');
  const authCtx = await requireSession(req, res, ctx, {
    requireCsrf: false,
    expectedAccountSub: expectedSub,
  });
  if (!authCtx || !ctx.store) return;

  const expectedSubHash = computeDriveAccountSubHash(authCtx.session.googleSub);
  const owner = driveWorkspaceOwner(ctx.config.sessionSecret, authCtx.session);
  const query = `appProperties has { key='studyflowManaged' and value='true' } and appProperties has { key='studyflowAccountSubHash' and value='${expectedSubHash}' } and appProperties has { key='studyflowWorkspaceOwner' and value='${owner}' } and trashed = false`;
  const listUrl = new URL(`${ctx.config.driveApiBaseUrl}/files`);
  listUrl.searchParams.set('spaces', 'appDataFolder');
  listUrl.searchParams.set('q', query);
  listUrl.searchParams.set('fields', 'files(id,name,mimeType,size,createdTime,spaces,appProperties,trashed)');
  listUrl.searchParams.set('orderBy', 'createdTime desc');
  listUrl.searchParams.set('pageSize', '50');

  const listRes = await ctx.fetchImpl(listUrl.toString(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
  });

  if (!listRes.ok) {
    if (listRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
    const mapped = mapGoogleApiStatus(listRes.status, 'transport_error');
    return jsonNoStore(res, mapped.httpStatus, {
      code: mapped.code,
      retryable: mapped.retryable,
      message: 'Failed to list StudyFlow backups in Google Drive appDataFolder.',
    });
  }

  const json = (await listRes.json()) as { files?: GoogleDriveFileItem[] };
  const versions = (json.files ?? [])
    .filter((f) => {
      const props = f.appProperties ?? {};
      return (
        Boolean(f.id) &&
        !f.trashed &&
        (!Array.isArray(f.spaces) || f.spaces.includes('appDataFolder')) &&
        (!f.mimeType || f.mimeType === 'application/json') &&
        props.studyflowManaged === 'true' &&
        props.studyflowFormat === 'studyflow.drive.backup' &&
        props.studyflowAccountSubHash === expectedSubHash &&
        props.studyflowWorkspaceOwner === owner &&
        Boolean(props.studyflowBackupId) &&
        HEX_64_RE.test(props.studyflowEnvelopeSha256 ?? '') &&
        HEX_64_RE.test(props.studyflowPayloadSha256 ?? '')
      );
    })
    .map((f) => {
      const props = f.appProperties ?? {};
      let stats: unknown;
      if (typeof props.studyflowStatsJson === 'string') {
        try {
          stats = JSON.parse(props.studyflowStatsJson);
        } catch {
          stats = undefined;
        }
      }
      return {
        driveFileId: f.id!,
        fileName: f.name ?? `${props.studyflowBackupId}.json`,
        backupId: props.studyflowBackupId,
        idempotencyKey: props.studyflowIdempotencyKey ?? '',
        createdAt: f.createdTime ?? props.studyflowCreatedAt ?? new Date(0).toISOString(),
        byteLength: Number(f.size ?? 0),
        envelopeSha256: props.studyflowEnvelopeSha256,
        payloadSha256: props.studyflowPayloadSha256,
        accountSubHash: props.studyflowAccountSubHash,
        schemaVersion: Number(props.studyflowSchemaVersion ?? 1),
        appVersion: props.studyflowAppVersion ?? '2.0.0',
        ...(stats ? { stats } : {}),
      };
    });

  return jsonNoStore(res, 200, { versions });
}

function buildDriveMultipartBody(metadata: Record<string, unknown>, content: string): {
  boundary: string;
  body: string;
} {
  const boundary = `studyflow_${crypto.randomBytes(12).toString('hex')}`;
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${content}\r\n` +
    `--${boundary}--`;
  return { boundary, body };
}

type DriveKnownFileVerifyResult =
  | {
      kind: 'verified';
      receipt: {
        driveFileId: string;
        fileName: string;
        backupId: string;
        idempotencyKey: string;
        createdAt: string;
        byteLength: number;
        envelopeSha256: string;
        payloadSha256: string;
        accountSubHash: string;
      };
    }
  | { kind: 'not_found' }
  | { kind: 'error'; httpStatus: number; code: string; retryable: boolean; message: string };

async function inspectAndVerifyDriveBackupById(input: {
  ctx: GoogleWorkspaceRouteContext;
  session: StoredOAuthSession;
  knownDriveFileId: string;
  fallbackFileName: string;
  expectedContent: string | null;
  expectedRawSha256: string;
  expectedByteLength: number;
  expectedSubHash: string;
  expectedBackupId: string;
  expectedIdempotencyKey: string;
  expectedPayloadSha256: string;
  expectedEnvelopeSha256: string;
}): Promise<DriveKnownFileVerifyResult> {
  const { ctx, session } = input;
  let verifyRes: Response;
  try {
    verifyRes = await ctx.fetchImpl(
      `${ctx.config.driveApiBaseUrl}/files/${encodeURIComponent(input.knownDriveFileId)}?fields=id,name,mimeType,size,sha256Checksum,createdTime,spaces,appProperties,trashed`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${session.accessToken}` },
      },
    );
  } catch {
    return {
      kind: 'error',
      httpStatus: 502,
      code: 'receipt_mismatch',
      retryable: true,
      message: 'Could not reach Google Drive to verify backup file.',
    };
  }

  if (verifyRes.status === 404 || verifyRes.status === 410) {
    return { kind: 'not_found' };
  }
  if (!verifyRes.ok) {
    if (verifyRes.status === 401 && ctx.store) {
      await ctx.store.deleteSession(session.sessionId, session.sessionVersion).catch(() => undefined);
    }
    const mapped = mapGoogleApiStatus(verifyRes.status, 'receipt_mismatch');
    return {
      kind: 'error',
      httpStatus: verifyRes.status === 401 || verifyRes.status === 403 ? mapped.httpStatus : 502,
      code: verifyRes.status === 401 || verifyRes.status === 403 ? mapped.code : 'receipt_mismatch',
      retryable: mapped.retryable,
      message: 'Could not verify uploaded backup receipt on Google Drive.',
    };
  }

  let verified: GoogleDriveFileItem;
  try {
    verified = (await verifyRes.json()) as GoogleDriveFileItem;
  } catch {
    return {
      kind: 'error',
      httpStatus: 502,
      code: 'receipt_mismatch',
      retryable: true,
      message: 'Google Drive returned unreadable backup verification metadata.',
    };
  }

  if (verified.id !== input.knownDriveFileId || verified.trashed) {
    return {
      kind: 'error',
      httpStatus: 502,
      code: 'receipt_mismatch',
      retryable: false,
      message: 'Drive backup verification readback ID mismatch or file is trashed.',
    };
  }

  if (!Array.isArray(verified.spaces) || !verified.spaces.includes('appDataFolder')) {
    return {
      kind: 'error',
      httpStatus: 403,
      code: 'space_violation',
      retryable: false,
      message: 'Verified Drive backup file is outside appDataFolder.',
    };
  }

  if (verified.mimeType !== 'application/json') {
    return {
      kind: 'error',
      httpStatus: 502,
      code: 'receipt_mismatch',
      retryable: false,
      message: 'Verified Drive backup file has missing or non-JSON mimeType.',
    };
  }

  const vProps = verified.appProperties ?? {};
  if (vProps.studyflowAccountSubHash !== input.expectedSubHash) {
    return {
      kind: 'error',
      httpStatus: 403,
      code: 'wrong_account',
      retryable: false,
      message: 'Drive backup file is owned by a different Google account.',
    };
  }

  if (vProps.studyflowWorkspaceOwner !== driveWorkspaceOwner(ctx.config.sessionSecret, session)) {
    return {
      kind: 'error',
      httpStatus: 403,
      code: 'wrong_account',
      retryable: false,
      message: 'Drive backup is not bound to this StudyFlow workspace.',
    };
  }

  const verifiedSize = typeof verified.size === 'string' || typeof verified.size === 'number'
    ? Number(verified.size)
    : Number.NaN;
  if (
    !Number.isSafeInteger(verifiedSize) ||
    verifiedSize !== input.expectedByteLength ||
    vProps.studyflowManaged !== 'true' ||
    vProps.studyflowFormat !== 'studyflow.drive.backup' ||
    vProps.studyflowBackupId !== input.expectedBackupId ||
    vProps.studyflowIdempotencyKey !== input.expectedIdempotencyKey ||
    vProps.studyflowPayloadSha256 !== input.expectedPayloadSha256 ||
    vProps.studyflowEnvelopeSha256 !== input.expectedEnvelopeSha256
  ) {
    return {
      kind: 'error',
      httpStatus: 502,
      code: 'receipt_mismatch',
      retryable: false,
      message: 'Drive backup verification metadata or byte length did not match.',
    };
  }

  // Verify exact raw media bytes: prefer provider sha256Checksum when supplied,
  // otherwise perform a bounded alt=media readback and compare hash + exact UTF-8 bytes.
  const checksum = typeof verified.sha256Checksum === 'string' ? verified.sha256Checksum.trim().toLowerCase() : '';
  if (checksum) {
    if (!HEX_64_RE.test(checksum) || checksum !== input.expectedRawSha256) {
      return {
        kind: 'error',
        httpStatus: 502,
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Drive backup raw media sha256Checksum did not match uploaded bytes.',
      };
    }
  } else {
    if (!(await ctx.store?.getSession(session.sessionId))) {
      return {
        kind: 'error',
        httpStatus: 401,
        code: 'revoked',
        retryable: false,
        message: 'Google Workspace session was disconnected before media verification.',
      };
    }
    let mediaRes: Response;
    try {
      mediaRes = await ctx.fetchImpl(
        `${ctx.config.driveApiBaseUrl}/files/${encodeURIComponent(input.knownDriveFileId)}?alt=media`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.accessToken}` },
        },
      );
    } catch {
      return {
        kind: 'error',
        httpStatus: 502,
        code: 'receipt_mismatch',
        retryable: true,
        message: 'Could not read back Drive backup media bytes for verification.',
      };
    }
    if (!mediaRes.ok) {
      if (mediaRes.status === 401 && ctx.store) {
        await ctx.store.deleteSession(session.sessionId, session.sessionVersion).catch(() => undefined);
      }
      return {
        kind: 'error',
        httpStatus: mediaRes.status === 401 ? 401 : 502,
        code: mediaRes.status === 401 ? 'revoked' : 'receipt_mismatch',
        retryable: mediaRes.status !== 401,
        message: 'Could not download Drive backup media bytes for verification.',
      };
    }

    let mediaBuf: Buffer;
    try {
      mediaBuf = await readResponseBufferBounded(mediaRes, MAX_DRIVE_BACKUP_BYTES);
    } catch {
      return {
        kind: 'error',
        httpStatus: 502,
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Readback media exceeded allowed backup size.',
      };
    }

    const actualRawSha256 = sha256BytesHex(mediaBuf);
    if (mediaBuf.length !== input.expectedByteLength || actualRawSha256 !== input.expectedRawSha256) {
      return {
        kind: 'error',
        httpStatus: 502,
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Drive backup media readback bytes did not match uploaded snapshot.',
      };
    }
    if (input.expectedContent !== null) {
      const expectedBuf = Buffer.from(input.expectedContent, 'utf8');
      if (!mediaBuf.equals(expectedBuf)) {
        return {
          kind: 'error',
          httpStatus: 502,
          code: 'receipt_mismatch',
          retryable: false,
          message: 'Drive backup media readback bytes did not match uploaded snapshot.',
        };
      }
    } else {
      const envCheck = validateStudyFlowBackupEnvelopeJson({
        content: mediaBuf.toString('utf8'),
        expectedSubHash: input.expectedSubHash,
        expectedBackupId: input.expectedBackupId,
        expectedPayloadSha256: input.expectedPayloadSha256,
        expectedEnvelopeSha256: input.expectedEnvelopeSha256,
      });
      if (!envCheck.ok) {
        return {
          kind: 'error',
          httpStatus: envCheck.code === 'wrong_account' ? 403 : 502,
          code: envCheck.code,
          retryable: false,
          message: envCheck.message,
        };
      }
    }
  }

  return {
    kind: 'verified',
    receipt: {
      driveFileId: verified.id,
      fileName: verified.name ?? input.fallbackFileName,
      backupId: vProps.studyflowBackupId,
      idempotencyKey: vProps.studyflowIdempotencyKey,
      createdAt: verified.createdTime ?? new Date(ctx.nowMs()).toISOString(),
      byteLength: verifiedSize,
      envelopeSha256: vProps.studyflowEnvelopeSha256,
      payloadSha256: vProps.studyflowPayloadSha256,
      accountSubHash: vProps.studyflowAccountSubHash,
    },
  };
}

export async function handleDriveBackup(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, MAX_DRIVE_BACKUP_REQUEST_BYTES);
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      return jsonNoStore(res, 413, {
        code: 'size_limit_exceeded',
        message: DRIVE_BACKUP_REQUEST_LIMIT_MESSAGE,
      });
    }
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid backup request.' });
  }

  const accountSub = typeof body.accountSub === 'string' ? body.accountSub.trim() : null;
  const authCtx = await requireSession(req, res, ctx, { requireCsrf: true, expectedAccountSub: accountSub });
  if (!authCtx || !ctx.store) return;

  if (body.space !== 'appDataFolder') {
    return jsonNoStore(res, 403, {
      code: 'space_violation',
      message: 'StudyFlow Drive backup only allows appDataFolder.',
    });
  }

  const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 200) : '';
  const content = typeof body.content === 'string' ? body.content : '';
  const appProps = body.appProperties as Record<string, unknown> | undefined;
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.slice(0, 32) : '2.0.0';

  if (!fileName || !content || !appProps) {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Incomplete backup payload.' });
  }

  const contentBuf = Buffer.from(content, 'utf8');
  const actualBytes = contentBuf.length;
  if (actualBytes <= 0 || actualBytes > MAX_DRIVE_BACKUP_BYTES || actualBytes !== Number(body.byteLength)) {
    return jsonNoStore(res, 400, {
      code: actualBytes > MAX_DRIVE_BACKUP_BYTES ? 'size_limit_exceeded' : 'receipt_mismatch',
      message: 'Backup byte size mismatch or limit exceeded.',
    });
  }

  const expectedSubHash = computeDriveAccountSubHash(authCtx.session.googleSub);
  if (
    appProps.studyflowManaged !== 'true' ||
    appProps.studyflowAccountSubHash !== expectedSubHash
  ) {
    return jsonNoStore(res, 400, {
      code: 'wrong_account',
      message: 'Backup ownership metadata does not match the signed-in Google account.',
    });
  }

  const backupId = typeof appProps.studyflowBackupId === 'string' ? appProps.studyflowBackupId.trim() : '';
  const idempotencyKey = typeof appProps.studyflowIdempotencyKey === 'string' ? appProps.studyflowIdempotencyKey.trim() : '';
  const payloadSha256 = typeof appProps.studyflowPayloadSha256 === 'string' ? appProps.studyflowPayloadSha256.trim() : '';
  const envelopeSha256 = typeof appProps.studyflowEnvelopeSha256 === 'string' ? appProps.studyflowEnvelopeSha256.trim() : '';

  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencyKey)) {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid backup idempotency key.' });
  }
  if (
    appProps.studyflowFormat !== 'studyflow.drive.backup' ||
    !backupId ||
    !HEX_64_RE.test(payloadSha256) ||
    !HEX_64_RE.test(envelopeSha256)
  ) {
    return jsonNoStore(res, 400, {
      code: 'receipt_mismatch',
      message: 'Ambiguous or incomplete StudyFlow backup integrity metadata.',
    });
  }

  const envelopeCheck = validateStudyFlowBackupEnvelopeJson({
    content,
    expectedSubHash,
    expectedBackupId: backupId,
    expectedPayloadSha256: payloadSha256,
    expectedEnvelopeSha256: envelopeSha256,
  });
  if (!envelopeCheck.ok) {
    return jsonNoStore(res, envelopeCheck.code === 'wrong_account' ? 403 : 400, {
      code: envelopeCheck.code,
      message: envelopeCheck.message,
    });
  }

  const storedProps: Record<string, string> = {
    studyflowManaged: 'true',
    studyflowFormat: 'studyflow.drive.backup',
    studyflowSchemaVersion: String(appProps.studyflowSchemaVersion ?? '1'),
    studyflowBackupId: backupId,
    studyflowIdempotencyKey: idempotencyKey,
    studyflowAccountSubHash: expectedSubHash,
    studyflowWorkspaceOwner: driveWorkspaceOwner(ctx.config.sessionSecret, authCtx.session),
    studyflowPayloadSha256: payloadSha256,
    studyflowEnvelopeSha256: envelopeSha256,
    studyflowAppVersion: appVersion,
  };
  if (Object.entries(storedProps).some(([key, value]) => Buffer.byteLength(key + value, 'utf8') > 124)) {
    return jsonNoStore(res, 400, {
      code: 'transport_error',
      message: 'Backup metadata exceeds Google Drive’s 124-byte limit per key and value.',
    });
  }

  const rawSha256 = sha256BytesHex(contentBuf);
  const lockKey = `drive:${authCtx.studyflowUid}:${authCtx.workspaceId}:${authCtx.session.googleSub}:${idempotencyKey}`;

  await withScopedOperationLock(lockKey, async () => {
    const store = ctx.store!;
    let existingReservation: Awaited<ReturnType<typeof store.getDriveBackupReservation>>;
    try {
      existingReservation = await store.getDriveBackupReservation(
        authCtx.studyflowUid,
        authCtx.workspaceId,
        authCtx.session.googleSub,
        idempotencyKey,
      );
    } catch {
      return jsonNoStore(res, 503, {
        code: 'transport_error',
        retryable: false,
        message: 'Could not read durable Drive backup reservation; failing closed.',
      });
    }

    if (existingReservation) {
      const sameLogicalBackup =
        existingReservation.backupId === backupId &&
        existingReservation.payloadSha256 === payloadSha256 &&
        existingReservation.accountSubHash === expectedSubHash;
      if (!sameLogicalBackup) {
        return jsonNoStore(res, 409, {
          code: 'receipt_mismatch',
          retryable: false,
          message: 'Idempotency key conflicts with an existing StudyFlow backup snapshot.',
        });
      }
    }

    let reservedDriveFileId = existingReservation?.driveFileId ?? '';
    if (reservedDriveFileId && existingReservation) {
      if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;
      const exactByteMatch =
        existingReservation.byteLength === actualBytes &&
        existingReservation.rawSha256 === rawSha256 &&
        existingReservation.envelopeSha256 === envelopeSha256;
      const checkKnown = await inspectAndVerifyDriveBackupById({
        ctx,
        session: authCtx.session,
        knownDriveFileId: reservedDriveFileId,
        fallbackFileName: fileName,
        expectedContent: exactByteMatch ? content : null,
        expectedRawSha256: existingReservation.rawSha256,
        expectedByteLength: existingReservation.byteLength,
        expectedSubHash,
        expectedBackupId: backupId,
        expectedIdempotencyKey: idempotencyKey,
        expectedPayloadSha256: payloadSha256,
        expectedEnvelopeSha256: existingReservation.envelopeSha256,
      });
      if (checkKnown.kind === 'verified') {
        await store.updateDriveBackupReservationState({
          studyflowUid: authCtx.studyflowUid,
          workspaceId: authCtx.workspaceId,
          googleSub: authCtx.session.googleSub,
          idempotencyKey,
          expectedDriveFileId: reservedDriveFileId,
          state: 'verified',
        }).catch(() => undefined);
        return jsonNoStore(res, 200, {
          ...checkKnown.receipt,
          deduplicated: true,
        });
      }
      if (checkKnown.kind === 'error') {
        await store.updateDriveBackupReservationState({
          studyflowUid: authCtx.studyflowUid,
          workspaceId: authCtx.workspaceId,
          googleSub: authCtx.session.googleSub,
          idempotencyKey,
          expectedDriveFileId: reservedDriveFileId,
          state: 'indeterminate',
          reason: checkKnown.code,
        }).catch(() => undefined);
        return jsonNoStore(res, checkKnown.httpStatus, {
          code: checkKnown.code,
          retryable: checkKnown.retryable,
          message: checkKnown.message,
        });
      }
      if (!exactByteMatch) {
        return jsonNoStore(res, 409, {
          code: 'receipt_mismatch',
          retryable: false,
          message: 'Retry bytes did not match existing reserved Drive backup snapshot.',
        });
      }
      // checkKnown.kind === 'not_found' && exactByteMatch: upload never landed on Drive, reuse exact reservedDriveFileId.
    } else {
      if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;
      const genUrl = new URL(`${ctx.config.driveApiBaseUrl}/files/generateIds`);
      genUrl.searchParams.set('count', '1');
      genUrl.searchParams.set('space', 'appDataFolder');
      genUrl.searchParams.set('type', 'files');

      let genRes: Response;
      try {
        genRes = await ctx.fetchImpl(genUrl.toString(), {
          method: 'GET',
          headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
        });
      } catch {
        return jsonNoStore(res, 502, {
          code: 'transport_error',
          retryable: true,
          message: 'Failed to pre-allocate Drive backup file ID.',
        });
      }
      if (!genRes.ok) {
        if (genRes.status === 401) {
          await store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
        }
        const mapped = mapGoogleApiStatus(genRes.status, 'transport_error');
        return jsonNoStore(res, mapped.httpStatus, {
          code: mapped.code,
          retryable: mapped.retryable,
          message: 'Failed to pre-allocate Drive backup file ID.',
        });
      }

      let genJson: { space?: string; ids?: unknown[] };
      try {
        genJson = (await genRes.json()) as { space?: string; ids?: unknown[] };
      } catch {
        return jsonNoStore(res, 502, {
          code: 'transport_error',
          retryable: true,
          message: 'Google Drive returned invalid generateIds payload.',
        });
      }

      const generatedId = Array.isArray(genJson.ids) ? genJson.ids[0] : undefined;
      if (genJson.space !== 'appDataFolder' || !isValidDriveFileId(generatedId)) {
        return jsonNoStore(res, 502, {
          code: 'transport_error',
          retryable: false,
          message: 'Google Drive generateIds response lacked valid appDataFolder file ID.',
        });
      }

      let reserveResult: Awaited<ReturnType<typeof store.reserveDriveBackupId>>;
      try {
        reserveResult = await store.reserveDriveBackupId({
          studyflowUid: authCtx.studyflowUid,
          workspaceId: authCtx.workspaceId,
          googleSub: authCtx.session.googleSub,
          idempotencyKey,
          driveFileId: generatedId,
          backupId,
          fileName,
          byteLength: actualBytes,
          rawSha256,
          payloadSha256,
          envelopeSha256,
          accountSubHash: expectedSubHash,
        });
      } catch {
        return jsonNoStore(res, 503, {
          code: 'transport_error',
          retryable: false,
          message: 'Could not persist pre-generated Drive file ID; failing closed before upload.',
        });
      }

      if (!reserveResult.ok) {
        if (reserveResult.reason === 'payload_mismatch') {
          return jsonNoStore(res, 409, {
            code: 'receipt_mismatch',
            retryable: false,
            message: 'Idempotency key conflicts with an existing StudyFlow backup snapshot.',
          });
        }
        reservedDriveFileId = reserveResult.existing.driveFileId;
      } else {
        reservedDriveFileId = reserveResult.reservation.driveFileId;
      }
    }

    if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

    await store.updateDriveBackupReservationState({
      studyflowUid: authCtx.studyflowUid,
      workspaceId: authCtx.workspaceId,
      googleSub: authCtx.session.googleSub,
      idempotencyKey,
      expectedDriveFileId: reservedDriveFileId,
      state: 'uploading',
    }).catch(() => undefined);

    const metadata = {
      id: reservedDriveFileId,
      name: fileName,
      mimeType: 'application/json',
      parents: ['appDataFolder'],
      appProperties: storedProps,
    };
    const multipart = buildDriveMultipartBody(metadata, content);

    let uploadRes: Response;
    try {
      uploadRes = await ctx.fetchImpl(
        `${ctx.config.driveUploadBaseUrl}/files?uploadType=multipart&fields=id,name,mimeType,size,sha256Checksum,createdTime,spaces,appProperties`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authCtx.session.accessToken}`,
            'Content-Type': `multipart/related; boundary=${multipart.boundary}`,
          },
          body: multipart.body,
        },
      );
    } catch {
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: 'upload_network_error',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'transport_error',
        retryable: true,
        message: 'Drive upload outcome was indeterminate; retry with the same backup key to verify or complete.',
      });
    }

    if (uploadRes.status === 409) {
      const checkConflict = await inspectAndVerifyDriveBackupById({
        ctx,
        session: authCtx.session,
        knownDriveFileId: reservedDriveFileId,
        fallbackFileName: fileName,
        expectedContent: content,
        expectedRawSha256: rawSha256,
        expectedByteLength: actualBytes,
        expectedSubHash,
        expectedBackupId: backupId,
        expectedIdempotencyKey: idempotencyKey,
        expectedPayloadSha256: payloadSha256,
        expectedEnvelopeSha256: envelopeSha256,
      });
      if (checkConflict.kind === 'verified') {
        await store.updateDriveBackupReservationState({
          studyflowUid: authCtx.studyflowUid,
          workspaceId: authCtx.workspaceId,
          googleSub: authCtx.session.googleSub,
          idempotencyKey,
          expectedDriveFileId: reservedDriveFileId,
          state: 'verified',
        }).catch(() => undefined);
        return jsonNoStore(res, 200, {
          ...checkConflict.receipt,
          deduplicated: true,
        });
      }
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: checkConflict.kind === 'error' ? checkConflict.code : 'conflict_not_found',
      }).catch(() => undefined);
      if (checkConflict.kind === 'error') {
        return jsonNoStore(res, checkConflict.httpStatus, {
          code: checkConflict.code,
          retryable: checkConflict.retryable,
          message: checkConflict.message,
        });
      }
      return jsonNoStore(res, 502, {
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Drive reported a conflict for the reserved file ID, but verification could not find a matching backup.',
      });
    }

    if (!uploadRes.ok) {
      if (uploadRes.status === 401) {
        await store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
      }
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: `upload_http_${uploadRes.status}`,
      }).catch(() => undefined);
      const mapped = mapGoogleApiStatus(uploadRes.status, 'transport_error');
      return jsonNoStore(res, mapped.httpStatus, {
        code: mapped.code,
        retryable: mapped.retryable,
        message: 'Failed to upload backup to Google Drive appDataFolder.',
      });
    }

    let uploaded: GoogleDriveFileItem;
    try {
      uploaded = (await uploadRes.json()) as GoogleDriveFileItem;
    } catch {
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: 'upload_invalid_json',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'receipt_mismatch',
        retryable: true,
        message: 'Google Drive returned unreadable upload response.',
      });
    }

    if (uploaded.id !== reservedDriveFileId) {
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: 'upload_id_mismatch',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Google Drive did not echo the pre-generated backup file ID.',
      });
    }

    if (uploaded.mimeType !== undefined && uploaded.mimeType !== 'application/json') {
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: 'upload_mimetype_mismatch',
      }).catch(() => undefined);
      return jsonNoStore(res, 502, {
        code: 'receipt_mismatch',
        retryable: false,
        message: 'Uploaded Drive backup returned unexpected mimeType.',
      });
    }

    const verifyUploaded = await inspectAndVerifyDriveBackupById({
      ctx,
      session: authCtx.session,
      knownDriveFileId: reservedDriveFileId,
      fallbackFileName: fileName,
      expectedContent: content,
      expectedRawSha256: rawSha256,
      expectedByteLength: actualBytes,
      expectedSubHash,
      expectedBackupId: backupId,
      expectedIdempotencyKey: idempotencyKey,
      expectedPayloadSha256: payloadSha256,
      expectedEnvelopeSha256: envelopeSha256,
    });

    if (verifyUploaded.kind !== 'verified') {
      await store.updateDriveBackupReservationState({
        studyflowUid: authCtx.studyflowUid,
        workspaceId: authCtx.workspaceId,
        googleSub: authCtx.session.googleSub,
        idempotencyKey,
        expectedDriveFileId: reservedDriveFileId,
        state: 'indeterminate',
        reason: verifyUploaded.kind === 'error' ? verifyUploaded.code : 'readback_not_found',
      }).catch(() => undefined);
      if (verifyUploaded.kind === 'error') {
        return jsonNoStore(res, verifyUploaded.httpStatus, {
          code: verifyUploaded.code,
          retryable: verifyUploaded.retryable,
          message: verifyUploaded.message,
        });
      }
      return jsonNoStore(res, 502, {
        code: 'receipt_mismatch',
        retryable: true,
        message: 'Uploaded backup file could not be read back from Google Drive.',
      });
    }

    await store.updateDriveBackupReservationState({
      studyflowUid: authCtx.studyflowUid,
      workspaceId: authCtx.workspaceId,
      googleSub: authCtx.session.googleSub,
      idempotencyKey,
      expectedDriveFileId: reservedDriveFileId,
      state: 'verified',
    }).catch(() => undefined);

    return jsonNoStore(res, 200, {
      ...verifyUploaded.receipt,
      deduplicated: false,
    });
  });
}

export async function handleDriveDownload(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: GoogleWorkspaceRouteContext,
): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 64 * 1024);
  } catch {
    return jsonNoStore(res, 400, { code: 'transport_error', message: 'Invalid download request.' });
  }

  const accountSub = typeof body.accountSub === 'string' ? body.accountSub.trim() : null;
  const authCtx = await requireSession(req, res, ctx, { requireCsrf: true, expectedAccountSub: accountSub });
  if (!authCtx || !ctx.store) return;

  if (body.space !== 'appDataFolder') {
    return jsonNoStore(res, 403, {
      code: 'space_violation',
      message: 'StudyFlow Drive restore only reads from appDataFolder.',
    });
  }

  if (!isValidDriveFileId(body.driveFileId)) {
    return jsonNoStore(res, 400, { code: 'not_found', message: 'Invalid backup file ID.' });
  }

  const driveFileId = body.driveFileId;
  const metaRes = await ctx.fetchImpl(
    `${ctx.config.driveApiBaseUrl}/files/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,size,sha256Checksum,spaces,appProperties,trashed`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
    },
  );

  if (metaRes.status === 404 || metaRes.status === 410) {
    return jsonNoStore(res, 404, { code: 'not_found', message: 'Backup file was not found.' });
  }
  if (!metaRes.ok) {
    if (metaRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
    const mapped = mapGoogleApiStatus(metaRes.status, 'transport_error');
    return jsonNoStore(res, mapped.httpStatus, {
      code: mapped.code,
      retryable: mapped.retryable,
      message: 'Failed to inspect backup file metadata.',
    });
  }

  const meta = (await metaRes.json()) as GoogleDriveFileItem;
  const expectedSubHash = computeDriveAccountSubHash(authCtx.session.googleSub);
  if (meta.trashed || !Array.isArray(meta.spaces) || !meta.spaces.includes('appDataFolder')) {
    return jsonNoStore(res, 403, {
      code: 'space_violation',
      message: 'Backup file is missing or outside appDataFolder.',
    });
  }
  if (
    meta.appProperties?.studyflowManaged !== 'true' ||
    meta.appProperties?.studyflowAccountSubHash !== expectedSubHash ||
    meta.appProperties?.studyflowWorkspaceOwner !== driveWorkspaceOwner(ctx.config.sessionSecret, authCtx.session)
  ) {
    return jsonNoStore(res, 403, {
      code: 'wrong_account',
      message: 'Backup file is not bound to this StudyFlow workspace in appDataFolder.',
    });
  }
  const props = meta.appProperties;
  if (
    meta.mimeType !== 'application/json' ||
    props.studyflowFormat !== 'studyflow.drive.backup' ||
    !props.studyflowBackupId ||
    !HEX_64_RE.test(props.studyflowPayloadSha256 ?? '') ||
    !HEX_64_RE.test(props.studyflowEnvelopeSha256 ?? '')
  ) {
    return jsonNoStore(res, 502, {
      code: 'receipt_mismatch',
      message: 'Backup file metadata is ambiguous or does not conform to StudyFlow JSON backup format.',
    });
  }

  if (Number(meta.size ?? 0) > MAX_DRIVE_BACKUP_BYTES) {
    return jsonNoStore(res, 413, {
      code: 'size_limit_exceeded',
      message: 'Backup file exceeds StudyFlow maximum size limit.',
    });
  }

  if (!(await ensureSessionActiveOrRespondRevoked(res, ctx, authCtx.session))) return;

  const mediaRes = await ctx.fetchImpl(
    `${ctx.config.driveApiBaseUrl}/files/${encodeURIComponent(driveFileId)}?alt=media`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${authCtx.session.accessToken}` },
    },
  );
  if (mediaRes.status === 404 || mediaRes.status === 410) {
    return jsonNoStore(res, 404, { code: 'not_found', message: 'Backup file was not found.' });
  }
  if (!mediaRes.ok) {
    if (mediaRes.status === 401) await ctx.store.deleteSession(authCtx.session.sessionId, authCtx.session.sessionVersion);
    const mapped = mapGoogleApiStatus(mediaRes.status, 'transport_error');
    return jsonNoStore(res, mapped.httpStatus, {
      code: mapped.code,
      retryable: mapped.retryable,
      message: 'Failed to download backup content from Google Drive appDataFolder.',
    });
  }

  let mediaBuf: Buffer;
  try {
    mediaBuf = await readResponseBufferBounded(mediaRes, MAX_DRIVE_BACKUP_BYTES);
  } catch (err) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      return jsonNoStore(res, 413, {
        code: 'size_limit_exceeded',
        message: 'Downloaded backup exceeds StudyFlow size limit.',
      });
    }
    return jsonNoStore(res, 502, {
      code: 'transport_error',
      retryable: true,
      message: 'Failed to read backup media stream.',
    });
  }

  const byteLength = mediaBuf.length;
  if (meta.size !== undefined && Number(meta.size) !== byteLength) {
    return jsonNoStore(res, 502, {
      code: 'receipt_mismatch',
      message: 'Downloaded backup byte length did not match Drive file metadata.',
    });
  }

  const metaChecksum = typeof meta.sha256Checksum === 'string' ? meta.sha256Checksum.trim().toLowerCase() : '';
  if (metaChecksum && (!HEX_64_RE.test(metaChecksum) || metaChecksum !== sha256BytesHex(mediaBuf))) {
    return jsonNoStore(res, 502, {
      code: 'receipt_mismatch',
      message: 'Downloaded backup media bytes failed SHA-256 verification.',
    });
  }

  const content = mediaBuf.toString('utf8');
  const envelopeCheck = validateStudyFlowBackupEnvelopeJson({
    content,
    expectedSubHash,
    expectedBackupId: props.studyflowBackupId,
    expectedPayloadSha256: props.studyflowPayloadSha256,
    expectedEnvelopeSha256: props.studyflowEnvelopeSha256,
  });
  if (!envelopeCheck.ok) {
    return jsonNoStore(res, envelopeCheck.code === 'wrong_account' ? 403 : 502, {
      code: envelopeCheck.code,
      message: envelopeCheck.message,
    });
  }

  return jsonNoStore(res, 200, {
    driveFileId,
    content,
    byteLength,
  });
}
