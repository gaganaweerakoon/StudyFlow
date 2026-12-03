import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGoogleWorkspaceMiddleware } from './googleWorkspace.ts';
import {
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_OIDC_OPENID_SCOPE,
  loadGoogleWorkspaceConfig,
} from './googleWorkspaceConfig.ts';
import {
  canonicalJsonSha256,
  clearJwksCacheForTests,
  computeDriveAccountSubHash,
  sha256BytesHex,
} from './googleWorkspaceCrypto.ts';
import { EncryptedGoogleWorkspaceStore } from './googleWorkspaceStore.ts';

interface FakeDriveFileRecord {
  id: string;
  name: string;
  mimeType?: string;
  spaces?: string[];
  content: string;
  appProperties: Record<string, string>;
  createdTime: string;
  trashed: boolean;
  sha256ChecksumOverride?: string | null;
}

interface FakeTestHarness {
  appOrigin: string;
  stateDir: string;
  googleCalls: Array<{ method: string; path: string; body?: string }>;
  calendars: Map<string, { id: string; summary: string; primary?: boolean; events: Map<string, Record<string, unknown>> }>;
  driveFiles: Map<string, FakeDriveFileRecord>;
  nextTokenScopes: string;
  nextNonceOverride?: string;
  tamperDriveReadbackSize: boolean;
  omitDriveSha256Checksum: boolean;
  failNextTokenRefreshStatus: number | null;
  onRefreshTokenRequest?: (
    params: URLSearchParams,
  ) => Promise<{ status: number; body: Record<string, unknown> }>;
  onCreateCalendar?: (
    body: { summary: string; timeZone?: string },
  ) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  onGetCalendar?: (
    id: string,
  ) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  onDriveGenerateIds?: (
    url: URL,
  ) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  onDriveUpload?: (input: {
    meta: { id?: string; name: string; mimeType?: string; parents?: string[]; appProperties: Record<string, string> };
    content: string;
  }) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  signFirebaseToken: (claims: Record<string, unknown>) => string;
  signGoogleIdToken: (claims: Record<string, unknown>) => string;
  buildMiddleware: (nowFn?: () => number) => ReturnType<typeof createGoogleWorkspaceMiddleware>;
  close: () => Promise<void>;
}

function makeSignedJwt(
  privateKey: crypto.KeyObject,
  kid: string,
  claims: Record<string, unknown>,
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

async function createFakeHarness(t: test.TestContext): Promise<FakeTestHarness> {
  clearJwksCacheForTests();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-oauth-test-'));
  t.after(() => {
    fs.rmSync(stateDir, { recursive: true, force: true });
    clearJwksCacheForTests();
  });

  const { privateKey: fbPriv, publicKey: fbPub } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { privateKey: gPriv, publicKey: gPub } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fbJwk = { ...(fbPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'fb-key-1', use: 'sig', alg: 'RS256' };
  const gJwk = { ...(gPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'g-key-1', use: 'sig', alg: 'RS256' };

  const googleCalls: Array<{ method: string; path: string; body?: string }> = [];
  const calendars = new Map<string, { id: string; summary: string; primary?: boolean; events: Map<string, Record<string, unknown>> }>();
  calendars.set('primary', { id: 'primary', summary: 'Primary', primary: true, events: new Map() });
  const driveFiles = new Map<string, FakeDriveFileRecord>();
  let nextCalSeq = 1;
  let nextDriveSeq = 1;
  let nextCodeSeq = 1;
  let nextGrantSeq = 1;
  const authCodes = new Map<string, { challenge: string; nonce: string; redirectUri: string; sub: string }>();

  const harnessState = {
    nextTokenScopes: `${GOOGLE_OIDC_OPENID_SCOPE} ${GOOGLE_CALENDAR_APP_CREATED_SCOPE} ${GOOGLE_DRIVE_APPDATA_SCOPE}`,
    nextNonceOverride: undefined as string | undefined,
    tamperDriveReadbackSize: false,
    omitDriveSha256Checksum: false,
    failNextTokenRefreshStatus: null as number | null,
    onRefreshTokenRequest: undefined as FakeTestHarness['onRefreshTokenRequest'],
    onCreateCalendar: undefined as FakeTestHarness['onCreateCalendar'],
    onGetCalendar: undefined as FakeTestHarness['onGetCalendar'],
    onDriveGenerateIds: undefined as FakeTestHarness['onDriveGenerateIds'],
    onDriveUpload: undefined as FakeTestHarness['onDriveUpload'],
  };

  let activeNow = () => Date.now();

  const fakeGoogleServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const bodyText = Buffer.concat(chunks).toString('utf8');
    googleCalls.push({ method: req.method ?? 'GET', path: url.pathname + url.search, body: bodyText });

    const jsonOut = (status: number, obj: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(obj));
    };

    if (url.pathname === '/jwks/firebase') {
      return jsonOut(200, { keys: [fbJwk] });
    }
    if (url.pathname === '/jwks/google') {
      return jsonOut(200, { keys: [gJwk] });
    }
    if (url.pathname === '/oauth/token' && req.method === 'POST') {
      const params = new URLSearchParams(bodyText);
      const grantType = params.get('grant_type');
      if (grantType === 'refresh_token') {
        if (harnessState.onRefreshTokenRequest) {
          const custom = await harnessState.onRefreshTokenRequest(params);
          return jsonOut(custom.status, custom.body);
        }
        if (harnessState.failNextTokenRefreshStatus) {
          const code = harnessState.failNextTokenRefreshStatus;
          harnessState.failNextTokenRefreshStatus = null;
          return jsonOut(code, { error: 'invalid_grant' });
        }
        return jsonOut(200, {
          access_token: 'fake-access-refreshed',
          expires_in: 3600,
          scope: harnessState.nextTokenScopes,
        });
      }
      const code = params.get('code') ?? '';
      const verifier = params.get('code_verifier') ?? '';
      const codeEntry = authCodes.get(code);
      if (!codeEntry) return jsonOut(400, { error: 'invalid_grant' });
      const expectedChallenge = crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
      if (expectedChallenge !== codeEntry.challenge) {
        return jsonOut(400, { error: 'invalid_grant' });
      }
      authCodes.delete(code);
      const grantNum = nextGrantSeq++;
      const nowSec = Math.floor(activeNow() / 1000);
      const idToken = makeSignedJwt(gPriv, 'g-key-1', {
        iss: 'https://accounts.google.com',
        aud: 'test-google-client-id',
        sub: codeEntry.sub,
        nonce: harnessState.nextNonceOverride ?? codeEntry.nonce,
        iat: nowSec,
        exp: nowSec + 3600,
      });
      return jsonOut(200, {
        access_token: `fake-access-token-${grantNum}`,
        refresh_token: `fake-refresh-token-${grantNum}`,
        id_token: idToken,
        expires_in: 3600,
        scope: harnessState.nextTokenScopes,
      });
    }
    if (url.pathname === '/oauth/revoke' && req.method === 'POST') {
      return jsonOut(200, {});
    }

    // Calendar v3 fake endpoints
    if (url.pathname === '/calendar/v3/calendars' && req.method === 'POST') {
      const body = JSON.parse(bodyText) as { summary: string; timeZone?: string };
      if (harnessState.onCreateCalendar) {
        const custom = await harnessState.onCreateCalendar(body);
        if (custom) return jsonOut(custom.status, custom.body);
      }
      const id = `sf-cal-${nextCalSeq++}@group.calendar.google.com`;
      calendars.set(id, { id, summary: body.summary, events: new Map() });
      return jsonOut(200, { id, summary: body.summary, primary: false });
    }
    const calMatch = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)$/);
    if (calMatch && req.method === 'GET') {
      const id = decodeURIComponent(calMatch[1]);
      if (harnessState.onGetCalendar) {
        const custom = await harnessState.onGetCalendar(id);
        if (custom) return jsonOut(custom.status, custom.body);
      }
      const cal = calendars.get(id);
      if (!cal) return jsonOut(404, { error: 'not_found' });
      return jsonOut(200, { id: cal.id, summary: cal.summary, primary: Boolean(cal.primary) });
    }
    const eventsMatch = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events$/);
    if (eventsMatch && req.method === 'POST') {
      const calId = decodeURIComponent(eventsMatch[1]);
      const cal = calendars.get(calId);
      if (!cal) return jsonOut(404, { error: 'calendar_not_found' });
      const ev = JSON.parse(bodyText) as { id: string };
      if (cal.events.has(ev.id)) return jsonOut(409, { error: 'conflict' });
      cal.events.set(ev.id, ev);
      return jsonOut(200, ev);
    }
    const eventItemMatch = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/);
    if (eventItemMatch) {
      const calId = decodeURIComponent(eventItemMatch[1]);
      const evId = decodeURIComponent(eventItemMatch[2]);
      const cal = calendars.get(calId);
      if (!cal) return jsonOut(404, { error: 'calendar_not_found' });
      if (req.method === 'PUT') {
        if (!cal.events.has(evId)) return jsonOut(404, { error: 'event_not_found' });
        const ev = JSON.parse(bodyText) as Record<string, unknown>;
        cal.events.set(evId, ev);
        return jsonOut(200, ev);
      }
      if (req.method === 'GET') {
        const event = cal.events.get(evId);
        return event ? jsonOut(200, { ...event, etag: '"synthetic-event"' }) : jsonOut(404, {});
      }
      if (req.method === 'DELETE') {
        if (!cal.events.has(evId)) return jsonOut(404, { error: 'event_not_found' });
        cal.events.delete(evId);
        res.statusCode = 204;
        return res.end();
      }
    }

    // Drive v3 fake endpoints
    if (url.pathname === '/drive/v3/files/generateIds' && req.method === 'GET') {
      if (harnessState.onDriveGenerateIds) {
        const custom = await harnessState.onDriveGenerateIds(url);
        if (custom) return jsonOut(custom.status, custom.body);
      }
      assert.equal(url.searchParams.get('space'), 'appDataFolder');
      assert.equal(url.searchParams.get('type'), 'files');
      const count = Math.max(1, Number(url.searchParams.get('count') ?? '1'));
      const ids = Array.from({ length: count }, () => `gen-drive-file-${nextDriveSeq++}`);
      return jsonOut(200, {
        kind: 'drive#generatedIds',
        space: 'appDataFolder',
        ids,
      });
    }
    if (url.pathname === '/upload/drive/v3/files' && req.method === 'POST') {
      const ct = String(req.headers['content-type'] ?? '');
      const boundaryMatch = ct.match(/boundary=([^\s;]+)/);
      assert.ok(boundaryMatch);
      const parts = bodyText.split(`--${boundaryMatch[1]}`).slice(1, -1);
      const metaRaw = parts[0].split('\r\n\r\n').slice(1).join('\r\n\r\n').trim();
      const contentRaw = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const meta = JSON.parse(metaRaw) as {
        id?: string;
        name: string;
        mimeType?: string;
        parents?: string[];
        appProperties: Record<string, string>;
      };
      if (harnessState.onDriveUpload) {
        const custom = await harnessState.onDriveUpload({ meta, content: contentRaw });
        if (custom) return jsonOut(custom.status, custom.body);
      }
      const id = meta.id ?? `drive-file-${nextDriveSeq++}`;
      if (driveFiles.has(id)) {
        return jsonOut(409, { error: 'already_exists' });
      }
      const record: FakeDriveFileRecord = {
        id,
        name: meta.name,
        mimeType: meta.mimeType ?? 'application/json',
        spaces: ['appDataFolder'],
        content: contentRaw,
        appProperties: meta.appProperties,
        createdTime: new Date(activeNow()).toISOString(),
        trashed: false,
      };
      driveFiles.set(id, record);
      const rawHash = sha256BytesHex(Buffer.from(record.content, 'utf8'));
      return jsonOut(200, {
        id,
        name: record.name,
        mimeType: record.mimeType,
        size: String(Buffer.byteLength(record.content, 'utf8')),
        ...(harnessState.omitDriveSha256Checksum ? {} : { sha256Checksum: rawHash }),
        createdTime: record.createdTime,
        spaces: record.spaces,
        appProperties: record.appProperties,
      });
    }
    if (url.pathname === '/drive/v3/files' && req.method === 'GET') {
      assert.equal(url.searchParams.get('spaces'), 'appDataFolder');
      const q = url.searchParams.get('q') ?? '';
      const idempMatch = q.match(/studyflowIdempotencyKey' and value='([^']+)'/);
      const subMatch = q.match(/studyflowAccountSubHash' and value='([^']+)'/);
      const matched = Array.from(driveFiles.values())
        .filter((f) => !f.trashed)
        .filter((f) => !subMatch || f.appProperties.studyflowAccountSubHash === subMatch[1])
        .filter((f) => !idempMatch || f.appProperties.studyflowIdempotencyKey === idempMatch[1])
        .map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: String(Buffer.byteLength(f.content, 'utf8')),
          createdTime: f.createdTime,
          spaces: f.spaces,
          appProperties: f.appProperties,
          trashed: f.trashed,
        }));
      return jsonOut(200, { files: matched });
    }
    const driveFileMatch = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (driveFileMatch && req.method === 'GET') {
      const id = decodeURIComponent(driveFileMatch[1]);
      const rec = driveFiles.get(id);
      if (!rec) return jsonOut(404, { error: 'not_found' });
      if (url.searchParams.get('alt') === 'media') {
        res.statusCode = 200;
        res.setHeader('Content-Type', rec.mimeType ?? 'application/json');
        return res.end(rec.content);
      }
      const actualSize = Buffer.byteLength(rec.content, 'utf8');
      const checksumVal =
        rec.sha256ChecksumOverride !== undefined
          ? rec.sha256ChecksumOverride
          : harnessState.omitDriveSha256Checksum
            ? undefined
            : sha256BytesHex(Buffer.from(rec.content, 'utf8'));
      return jsonOut(200, {
        id: rec.id,
        name: rec.name,
        ...(rec.mimeType !== undefined ? { mimeType: rec.mimeType } : {}),
        size: String(harnessState.tamperDriveReadbackSize ? Math.max(1, actualSize - 5) : actualSize),
        ...(checksumVal ? { sha256Checksum: checksumVal } : {}),
        createdTime: rec.createdTime,
        ...(rec.spaces !== undefined ? { spaces: rec.spaces } : {}),
        appProperties: rec.appProperties,
        trashed: rec.trashed,
      });
    }

    return jsonOut(404, { error: 'unhandled_fake_google_route' });
  });

  await new Promise<void>((resolve) => fakeGoogleServer.listen(0, '127.0.0.1', resolve));
  const googleAddr = fakeGoogleServer.address();
  assert.ok(googleAddr && typeof googleAddr === 'object');
  const googleBase = `http://127.0.0.1:${googleAddr.port}`;

  let currentMiddleware = createGoogleWorkspaceMiddleware();
  const appServer = http.createServer((req, res) => {
    currentMiddleware(req, res, () => {
      res.statusCode = 404;
      res.end('not found');
    });
  });
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const appAddr = appServer.address();
  assert.ok(appAddr && typeof appAddr === 'object');
  const appOrigin = `http://127.0.0.1:${appAddr.port}`;

  const envMap: Record<string, string> = {
    STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
    GOOGLE_OAUTH_CLIENT_ID: 'test-google-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-google-client-secret-value',
    STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
    STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: `${appOrigin}/api/integrations/google/oauth/callback`,
    STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: stateDir,
    STUDYFLOW_FIREBASE_PROJECT_ID: 'studyflow-test-project',
    STUDYFLOW_GOOGLE_OAUTH_AUTH_ENDPOINT: `${googleBase}/oauth/auth`,
    STUDYFLOW_GOOGLE_OAUTH_TOKEN_ENDPOINT: `${googleBase}/oauth/token`,
    STUDYFLOW_GOOGLE_OAUTH_REVOKE_ENDPOINT: `${googleBase}/oauth/revoke`,
    STUDYFLOW_GOOGLE_OIDC_JWKS_URL: `${googleBase}/jwks/google`,
    STUDYFLOW_FIREBASE_JWKS_URL: `${googleBase}/jwks/firebase`,
    STUDYFLOW_GOOGLE_CALENDAR_API_BASE_URL: `${googleBase}/calendar/v3`,
    STUDYFLOW_GOOGLE_DRIVE_API_BASE_URL: `${googleBase}/drive/v3`,
    STUDYFLOW_GOOGLE_DRIVE_UPLOAD_BASE_URL: `${googleBase}/upload/drive/v3`,
  };

  const buildMiddleware = (nowFn: () => number = () => Date.now()) => {
    activeNow = nowFn;
    currentMiddleware = createGoogleWorkspaceMiddleware({ env: envMap, nowMs: nowFn });
    return currentMiddleware;
  };
  buildMiddleware();

  // Attach helper on authCodes to simulate Google user granting consent to authUrl
  (fakeGoogleServer as unknown as {
    registerConsent?: (authUrl: string, sub?: string) => string;
  }).registerConsent = (authUrl: string, sub = 'google-sub-student-1') => {
    const parsed = new URL(authUrl);
    const code = `auth-code-${nextCodeSeq++}`;
    authCodes.set(code, {
      challenge: parsed.searchParams.get('code_challenge') ?? '',
      nonce: parsed.searchParams.get('nonce') ?? '',
      redirectUri: parsed.searchParams.get('redirect_uri') ?? '',
      sub,
    });
    return `${parsed.searchParams.get('redirect_uri')}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(parsed.searchParams.get('state') ?? '')}`;
  };

  const close = async () => {
    await new Promise<void>((r) => appServer.close(() => r()));
    await new Promise<void>((r) => fakeGoogleServer.close(() => r()));
  };

  t.after(() => close());

  const harness = {
    appOrigin,
    stateDir,
    googleCalls,
    calendars,
    driveFiles,
    get nextTokenScopes() {
      return harnessState.nextTokenScopes;
    },
    set nextTokenScopes(v: string) {
      harnessState.nextTokenScopes = v;
    },
    get nextNonceOverride() {
      return harnessState.nextNonceOverride;
    },
    set nextNonceOverride(v: string | undefined) {
      harnessState.nextNonceOverride = v;
    },
    get tamperDriveReadbackSize() {
      return harnessState.tamperDriveReadbackSize;
    },
    set tamperDriveReadbackSize(v: boolean) {
      harnessState.tamperDriveReadbackSize = v;
    },
    get omitDriveSha256Checksum() {
      return harnessState.omitDriveSha256Checksum;
    },
    set omitDriveSha256Checksum(v: boolean) {
      harnessState.omitDriveSha256Checksum = v;
    },
    get failNextTokenRefreshStatus() {
      return harnessState.failNextTokenRefreshStatus;
    },
    set failNextTokenRefreshStatus(v: number | null) {
      harnessState.failNextTokenRefreshStatus = v;
    },
    get onRefreshTokenRequest() {
      return harnessState.onRefreshTokenRequest;
    },
    set onRefreshTokenRequest(v: FakeTestHarness['onRefreshTokenRequest']) {
      harnessState.onRefreshTokenRequest = v;
    },
    get onCreateCalendar() {
      return harnessState.onCreateCalendar;
    },
    set onCreateCalendar(v: FakeTestHarness['onCreateCalendar']) {
      harnessState.onCreateCalendar = v;
    },
    get onGetCalendar() {
      return harnessState.onGetCalendar;
    },
    set onGetCalendar(v: FakeTestHarness['onGetCalendar']) {
      harnessState.onGetCalendar = v;
    },
    get onDriveGenerateIds() {
      return harnessState.onDriveGenerateIds;
    },
    set onDriveGenerateIds(v: FakeTestHarness['onDriveGenerateIds']) {
      harnessState.onDriveGenerateIds = v;
    },
    get onDriveUpload() {
      return harnessState.onDriveUpload;
    },
    set onDriveUpload(v: FakeTestHarness['onDriveUpload']) {
      harnessState.onDriveUpload = v;
    },
    signFirebaseToken: (claims: Record<string, unknown>) => {
      const nowSec = Math.floor(activeNow() / 1000);
      return makeSignedJwt(fbPriv, 'fb-key-1', {
        iss: 'https://securetoken.google.com/studyflow-test-project',
        aud: 'studyflow-test-project',
        sub: 'sf-uid-1',
        email_verified: true,
        iat: nowSec,
        exp: nowSec + 3600,
        ...claims,
      });
    },
    signGoogleIdToken: (claims: Record<string, unknown>) => {
      const nowSec = Math.floor(activeNow() / 1000);
      return makeSignedJwt(gPriv, 'g-key-1', {
        iss: 'https://accounts.google.com',
        aud: 'test-google-client-id',
        sub: 'google-sub-student-1',
        iat: nowSec,
        exp: nowSec + 3600,
        ...claims,
      });
    },
    buildMiddleware,
    close,
    registerConsent: (fakeGoogleServer as unknown as { registerConsent: (u: string, s?: string) => string }).registerConsent,
  };

  return harness as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
}

test('loadGoogleWorkspaceConfig fails closed by default and on missing/invalid settings', () => {
  const defaultCfg = loadGoogleWorkspaceConfig({});
  assert.equal(defaultCfg.enabled, false);
  assert.match(defaultCfg.disabledReason ?? '', /disabled by default/i);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-cfg-'));
  try {
    const missingSecret = loadGoogleWorkspaceConfig({
      STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'sec',
      STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: 'too-short',
      STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:3000/api/integrations/google/oauth/callback',
      STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: tmpDir,
      STUDYFLOW_FIREBASE_PROJECT_ID: 'proj',
    });
    assert.equal(missingSecret.enabled, false);

    const relativeDir = loadGoogleWorkspaceConfig({
      STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'sec',
      STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: 'x'.repeat(32),
      STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: 'http://127.0.0.1:3000/api/integrations/google/oauth/callback',
      STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: 'relative/path',
      STUDYFLOW_FIREBASE_PROJECT_ID: 'proj',
    });
    assert.equal(relativeDir.enabled, false);

    const nonLoopbackHttp = loadGoogleWorkspaceConfig({
      STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'sec',
      STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: 'x'.repeat(32),
      STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: 'http://example.com/api/integrations/google/oauth/callback',
      STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: tmpDir,
      STUDYFLOW_FIREBASE_PROJECT_ID: 'proj',
    });
    assert.equal(nonLoopbackHttp.enabled, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('disabled server middleware fails closed with 503 on live routes and returns enabled:false on status', async (t) => {
  const mw = createGoogleWorkspaceMiddleware({ env: {} });
  const srv = http.createServer((req, res) => mw(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => srv.close(() => r())));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');
  const origin = `http://127.0.0.1:${addr.port}`;

  const statusRes = await fetch(`${origin}/api/integrations/google/status`);
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json() as { enabled: boolean; connected: boolean };
  assert.equal(statusJson.enabled, false);
  assert.equal(statusJson.connected, false);

  const startRes = await fetch(`${origin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(startRes.status, 503);
});

test('OAuth enforces CSRF, auth, single-use state, exact scope allowlist, zero writes on connect, and token encryption', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  const fbToken = h.signFirebaseToken({ sub: 'sf-user-alpha' });

  // Unauthenticated start fails closed
  const noAuth = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(noAuth.status, 401);

  // Unverified email fails closed
  const unverifiedToken = h.signFirebaseToken({ sub: 'sf-user-alpha', email_verified: false });
  const unverifiedRes = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${unverifiedToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(unverifiedRes.status, 401);

  // Cross-site Origin denied with 403
  const badOrigin = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: 'https://attacker.example',
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(badOrigin.status, 403);

  // Over-broad scope grant rejected & revoked
  h.nextTokenScopes = `${GOOGLE_OIDC_OPENID_SCOPE} ${GOOGLE_CALENDAR_APP_CREATED_SCOPE} https://www.googleapis.com/auth/drive.file`;
  const broadStart = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(broadStart.status, 200);
  const { authUrl: broadUrl } = (await broadStart.json()) as { authUrl: string };
  const parsedBroad = new URL(broadUrl);
  assert.equal(parsedBroad.searchParams.get('include_granted_scopes'), 'false');
  assert.equal(
    parsedBroad.searchParams.get('scope'),
    `${GOOGLE_OIDC_OPENID_SCOPE} ${GOOGLE_CALENDAR_APP_CREATED_SCOPE} ${GOOGLE_DRIVE_APPDATA_SCOPE}`,
  );
  const broadCallbackUrl = h.registerConsent(broadUrl);
  const broadCbRes = await fetch(broadCallbackUrl);
  assert.equal(broadCbRes.status, 403);
  assert.ok(!broadCbRes.headers.get('set-cookie'));
  assert.ok(h.googleCalls.some((c) => c.path === '/oauth/revoke'));

  // Replay of consumed state fails 400
  const replayRes = await fetch(broadCallbackUrl);
  assert.equal(replayRes.status, 400);

  // Clean valid OAuth flow
  h.googleCalls.length = 0;
  h.nextTokenScopes = `${GOOGLE_OIDC_OPENID_SCOPE} ${GOOGLE_CALENDAR_APP_CREATED_SCOPE} ${GOOGLE_DRIVE_APPDATA_SCOPE}`;
  const validStart = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  const { authUrl } = (await validStart.json()) as { authUrl: string };
  const cbRes = await fetch(h.registerConsent(authUrl, 'google-sub-alpha-99'));
  assert.equal(cbRes.status, 200);
  const cookieHeader = cbRes.headers.get('set-cookie') ?? '';
  assert.match(cookieHeader, /sf_google_session=/);
  assert.match(cookieHeader, /HttpOnly/);
  const sessionCookie = cookieHeader.split(';')[0];

  // Zero Calendar or Drive calls occurred during connect!
  assert.equal(
    h.googleCalls.some((c) => c.path.includes('/calendar/') || c.path.includes('/drive/')),
    false,
  );

  // Encrypted vault contains zero plaintext tokens
  const vaultText = fs.readFileSync(path.join(h.stateDir, 'google-workspace-vault.v1.enc.json'), 'utf8');
  assert.ok(!vaultText.includes('fake-access-token-1'));
  assert.ok(!vaultText.includes('fake-refresh-token-1'));

  // Cross-user access denied (User B using User A's cookie)
  const userBToken = h.signFirebaseToken({ sub: 'sf-user-beta' });
  const crossUserRes = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${userBToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountSub: 'google-sub-alpha-99', existingCalendarId: null, summary: 'StudyFlow', timeZone: 'UTC' }),
  });
  assert.equal(crossUserRes.status, 403);
});

test('Calendar and Drive transports enforce ownership, restart durability, dedupe, refresh revocation, and safe disconnect', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  let now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({ sub: 'sf-user-durable' });

  const startRes = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  const { authUrl } = (await startRes.json()) as { authUrl: string };
  const cbRes = await fetch(h.registerConsent(authUrl, 'google-sub-durable-1'));
  const sessionCookie = (cbRes.headers.get('set-cookie') ?? '').split(';')[0];

  // Reject primary calendar access
  const primaryDenied = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      existingCalendarId: 'primary',
      summary: 'StudyFlow',
      timeZone: 'UTC',
    }),
  });
  assert.equal(primaryDenied.status, 403);

  // Create dedicated secondary StudyFlow calendar
  const ensureRes = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      existingCalendarId: null,
      summary: 'StudyFlow',
      timeZone: 'UTC',
    }),
  });
  assert.equal(ensureRes.status, 200);
  const ensured = (await ensureRes.json()) as { calendarId: string; created: boolean };
  assert.equal(ensured.created, true);
  assert.ok(ensured.calendarId.endsWith('@group.calendar.google.com'));

  // Never called calendarList
  assert.equal(h.googleCalls.some((c) => c.path.includes('calendarList')), false);

  // Simulate server restart (fresh middleware instance reading same durable directory)
  h.buildMiddleware(() => now);

  // Status after restart retains connection & calendar ownership
  const statusAfterRestart = await fetch(`${h.appOrigin}/api/integrations/google/status`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: sessionCookie },
  });
  const statusJson = (await statusAfterRestart.json()) as {
    connected: boolean;
    accountSub: string;
    calendarBinding: { calendarId: string } | null;
  };
  assert.equal(statusJson.connected, true);
  assert.equal(statusJson.accountSub, 'google-sub-durable-1');
  assert.equal(statusJson.calendarBinding?.calendarId, ensured.calendarId);

  // Upsert & 409 conflict recovery + cancel
  const eventPayload = {
    eventId: 'sf00001abcde',
    sourceId: 'session:s1',
    kind: 'study_session',
    summary: 'Physics Revision',
    description: 'StudyFlow Block',
    start: { dateTime: '2026-12-10T09:00:00', timeZone: 'UTC' },
    end: { dateTime: '2026-12-10T10:00:00', timeZone: 'UTC' },
    payloadHash: 'hash-1',
    extendedProperties: {
      private: {
        studyflowManaged: 'true',
        studyflowSourceId: 'session:s1',
        studyflowKind: 'study_session',
        studyflowHash: 'hash-1',
      },
    },
  };
  const createEv = await fetch(`${h.appOrigin}/api/integrations/google/calendar/upsert`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      calendarId: ensured.calendarId,
      event: eventPayload,
      mode: 'create',
    }),
  });
  assert.equal(createEv.status, 200);
  assert.equal(((await createEv.json()) as { status: string }).status, 'created');

  // Re-sending create recovers 409 conflict
  const conflictEv = await fetch(`${h.appOrigin}/api/integrations/google/calendar/upsert`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      calendarId: ensured.calendarId,
      event: eventPayload,
      mode: 'create',
    }),
  });
  assert.equal(conflictEv.status, 200);
  assert.equal(((await conflictEv.json()) as { status: string }).status, 'recovered_conflict');

  // Unowned event cancel rejected
  const unownedCancel = await fetch(`${h.appOrigin}/api/integrations/google/calendar/cancel`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      calendarId: ensured.calendarId,
      eventId: 'unowned99999',
    }),
  });
  assert.equal(unownedCancel.status, 403);

  // Owned event cancel succeeds
  const cancelRes = await fetch(`${h.appOrigin}/api/integrations/google/calendar/cancel`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-durable-1',
      calendarId: ensured.calendarId,
      eventId: 'sf00001abcde',
    }),
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(((await cancelRes.json()) as { status: string }).status, 'deleted');

  // Drive space_violation blocked
  const badSpace = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ space: 'drive', accountSub: 'google-sub-durable-1' }),
  });
  assert.equal(badSpace.status, 403);

  // Token expiry + refresh -> invalid_grant deletes session cleanly
  now += 2 * 3600 * 1000;
  h.failNextTokenRefreshStatus = 400;
  const expiredRes = await fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: {
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
    },
  });
  assert.equal(expiredRes.status, 401);
});

async function completeOAuthConnection(
  h: FakeTestHarness & { registerConsent: (u: string, s?: string) => string },
  fbToken: string,
  googleSub: string,
): Promise<string> {
  const startRes = await fetch(`${h.appOrigin}/api/integrations/google/oauth/start`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(startRes.status, 200);
  const { authUrl } = (await startRes.json()) as { authUrl: string };
  const cbRes = await fetch(h.registerConsent(authUrl, googleSub));
  assert.equal(cbRes.status, 200);
  const cookieHeader = cbRes.headers.get('set-cookie') ?? '';
  const sessionCookie = cookieHeader.split(';')[0];
  assert.match(sessionCookie, /^sf_google_session=/);
  return sessionCookie;
}

test('store installSession, compareAndSetRefreshedSession, and multi-instance locking preserve invariants', async (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-store-cas-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  const cfg = {
    stateDir,
    sessionSecret: '0123456789abcdef0123456789abcdef0123456789abcdef',
  };
  const storeA = new EncryptedGoogleWorkspaceStore(cfg);
  const storeB = new EncryptedGoogleWorkspaceStore(cfg);

  const first = await storeA.installSession({
    sessionId: 'sess-1',
    studyflowUid: 'uid-1',
    workspaceId: 'web:uid-1',
    googleSub: 'sub-1',
    grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
    accessToken: 'acc-1',
    refreshToken: 'ref-1',
    tokenExpiresAtMs: 1_000_000,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  assert.equal(first.installed.sessionVersion, 1);
  assert.equal(first.replacedSessions.length, 0);

  // Concurrent operations across two distinct store instances pointing to the same vault file serialize cleanly.
  await Promise.all([
    storeA.setCalendarBinding({
      studyflowUid: 'uid-1',
      workspaceId: 'web:uid-1',
      googleSub: 'sub-1',
      calendarId: 'cal-1@group.calendar.google.com',
      summary: 'StudyFlow',
      timeZone: 'UTC',
    }),
    storeB.savePendingState({
      stateHash: 'hash-a',
      studyflowUid: 'uid-2',
      workspaceId: 'web:uid-2',
      pkceVerifier: 'ver-a',
      nonce: 'nonce-a',
      redirectUri: 'http://127.0.0.1:3000/cb',
      appOrigin: 'http://127.0.0.1:3000',
      expiresAtMs: Date.now() + 60_000,
    }),
    storeA.savePendingState({
      stateHash: 'hash-b',
      studyflowUid: 'uid-3',
      workspaceId: 'web:uid-3',
      pkceVerifier: 'ver-b',
      nonce: 'nonce-b',
      redirectUri: 'http://127.0.0.1:3000/cb',
      appOrigin: 'http://127.0.0.1:3000',
      expiresAtMs: Date.now() + 60_000,
    }),
  ]);
  assert.equal((await storeB.getCalendarBinding('uid-1', 'web:uid-1', 'sub-1'))?.calendarId, 'cal-1@group.calendar.google.com');

  const casOk = await storeB.compareAndSetRefreshedSession({
    expectedSessionId: 'sess-1',
    expectedStudyflowUid: 'uid-1',
    expectedWorkspaceId: 'web:uid-1',
    expectedGoogleSub: 'sub-1',
    expectedSessionVersion: 1,
    expectedPreviousRefreshToken: 'ref-1',
    updated: {
      accessToken: 'acc-1-refreshed',
      refreshToken: 'ref-1-rotated',
      grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
      tokenExpiresAtMs: 2_000_000,
      updatedAt: '2026-12-01T01:00:00.000Z',
    },
  });
  assert.equal(casOk.ok, true);
  if (casOk.ok) {
    assert.equal(casOk.session.sessionVersion, 2);
  }

  // Stale CAS with version 1 is rejected.
  const casStale = await storeA.compareAndSetRefreshedSession({
    expectedSessionId: 'sess-1',
    expectedStudyflowUid: 'uid-1',
    expectedWorkspaceId: 'web:uid-1',
    expectedGoogleSub: 'sub-1',
    expectedSessionVersion: 1,
    expectedPreviousRefreshToken: 'ref-1',
    updated: {
      accessToken: 'acc-1-stale',
      refreshToken: 'ref-1-stale',
      grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
      tokenExpiresAtMs: 2_000_000,
      updatedAt: '2026-12-01T01:01:00.000Z',
    },
  });
  assert.deepEqual(casStale.ok, false);
  if (!casStale.ok) {
    assert.equal(casStale.reason, 'version_mismatch');
  }

  // Installing a replacement session atomically supersedes sess-1.
  const second = await storeA.installSession({
    sessionId: 'sess-2',
    studyflowUid: 'uid-1',
    workspaceId: 'web:uid-1',
    googleSub: 'sub-1',
    grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
    accessToken: 'acc-2',
    refreshToken: 'ref-2',
    tokenExpiresAtMs: 3_000_000,
    updatedAt: '2026-12-01T02:00:00.000Z',
  });
  assert.equal(second.installed.sessionVersion, 1);
  assert.equal(second.replacedSessions.length, 1);
  assert.equal(second.replacedSessions[0]?.sessionId, 'sess-1');
  assert.equal(await storeB.getSession('sess-1'), null);

  const casSuperseded = await storeB.compareAndSetRefreshedSession({
    expectedSessionId: 'sess-1',
    expectedStudyflowUid: 'uid-1',
    expectedWorkspaceId: 'web:uid-1',
    expectedGoogleSub: 'sub-1',
    expectedSessionVersion: 2,
    expectedPreviousRefreshToken: 'ref-1-rotated',
    updated: {
      accessToken: 'acc-1-late',
      refreshToken: 'ref-1-late',
      grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
      tokenExpiresAtMs: 4_000_000,
      updatedAt: '2026-12-01T02:01:00.000Z',
    },
  });
  assert.equal(casSuperseded.ok, false);
  if (!casSuperseded.ok) {
    assert.equal(casSuperseded.reason, 'superseded');
    assert.equal(casSuperseded.replacementSession?.sessionId, 'sess-2');
  }

  const deleted = await storeA.deleteSessionForCaller('sess-2', 'uid-1', 'web:uid-1');
  assert.equal(deleted.status, 'deleted');

  const casDeleted = await storeB.compareAndSetRefreshedSession({
    expectedSessionId: 'sess-2',
    expectedStudyflowUid: 'uid-1',
    expectedWorkspaceId: 'web:uid-1',
    expectedGoogleSub: 'sub-1',
    expectedSessionVersion: 1,
    expectedPreviousRefreshToken: 'ref-2',
    updated: {
      accessToken: 'acc-2-late',
      refreshToken: 'ref-2-late',
      grantedScopes: [GOOGLE_OIDC_OPENID_SCOPE, GOOGLE_CALENDAR_APP_CREATED_SCOPE, GOOGLE_DRIVE_APPDATA_SCOPE],
      tokenExpiresAtMs: 5_000_000,
      updatedAt: '2026-12-01T02:02:00.000Z',
    },
  });
  assert.deepEqual(casDeleted, { ok: false, reason: 'deleted' });
});

test('in-flight refresh does not resurrect a disconnected session and revokes stale tokens safely', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  let now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-delete-race',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const cookie1 = await completeOAuthConnection(h, fbToken, 'google-sub-delete-race');

  // Force next request to require token refresh while keeping Firebase caller token valid.
  now += 2 * 3600 * 1000;
  h.googleCalls.length = 0;

  let enteredRefresh!: () => void;
  const refreshEntered = new Promise<void>((r) => { enteredRefresh = r; });
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((r) => { releaseRefresh = r; });

  h.onRefreshTokenRequest = async () => {
    enteredRefresh();
    await refreshGate;
    return {
      status: 200,
      body: {
        access_token: 'late-deleted-access',
        refresh_token: 'late-deleted-refresh',
        expires_in: 3600,
        scope: h.nextTokenScopes,
      },
    };
  };

  const inFlightVersionsReq = fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: {
      Authorization: `Bearer ${fbToken}`,
      Cookie: cookie1,
    },
  });

  await Promise.race([
    refreshEntered,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out waiting to enter refresh gate')), 5000)),
  ]);

  // Disconnect deletes the active session while the refresh token request is still in flight.
  const disconnectRes = await fetch(`${h.appOrigin}/api/integrations/google/oauth/disconnect`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: cookie1,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(disconnectRes.status, 200);

  // Release stale refresh completion.
  releaseRefresh();
  const staleRes = await inFlightVersionsReq;
  assert.equal(staleRes.status, 401);
  const staleBody = (await staleRes.json()) as { code: string };
  assert.equal(staleBody.code, 'revoked');

  // No Google Drive or Calendar operations ran with the stale refreshed token.
  assert.equal(
    h.googleCalls.some((c) => c.path.includes('/drive/') || c.path.includes('/calendar/')),
    false,
  );

  // Both late refreshed tokens were revoked safely because no active session remains.
  const revokedTokens = h.googleCalls
    .filter((c) => c.path === '/oauth/revoke')
    .map((c) => new URLSearchParams(c.body ?? '').get('token'));
  assert.ok(revokedTokens.includes('late-deleted-refresh'));
  assert.ok(revokedTokens.includes('late-deleted-access'));

  // Session remains disconnected (never resurrected).
  const statusRes = await fetch(`${h.appOrigin}/api/integrations/google/status`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: cookie1 },
  });
  const statusJson = (await statusRes.json()) as { connected: boolean };
  assert.equal(statusJson.connected, false);
});

test('in-flight refresh superseded by same Google account fails closed without revoking replacement grant', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  let now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-same-sub-race',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const cookie1 = await completeOAuthConnection(h, fbToken, 'google-sub-same');

  now += 2 * 3600 * 1000;
  h.googleCalls.length = 0;

  let enteredRefresh!: () => void;
  const refreshEntered = new Promise<void>((r) => { enteredRefresh = r; });
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((r) => { releaseRefresh = r; });

  h.onRefreshTokenRequest = async () => {
    enteredRefresh();
    await refreshGate;
    return {
      status: 200,
      body: {
        access_token: 'stale-same-sub-access',
        refresh_token: 'stale-same-sub-refresh',
        expires_in: 3600,
        scope: h.nextTokenScopes,
      },
    };
  };

  const inFlightVersionsReq = fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: {
      Authorization: `Bearer ${fbToken}`,
      Cookie: cookie1,
    },
  });

  await Promise.race([
    refreshEntered,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out waiting to enter refresh gate')), 5000)),
  ]);

  // User completes a fresh OAuth connect for the SAME (uid, workspace, googleSub).
  const cookie2 = await completeOAuthConnection(h, fbToken, 'google-sub-same');
  assert.notEqual(cookie2, cookie1);

  // Release the stale refresh belonging to cookie1.
  releaseRefresh();
  const staleRes = await inFlightVersionsReq;
  assert.equal(staleRes.status, 401);
  assert.equal(((await staleRes.json()) as { code: string }).code, 'revoked');

  // Stale request never touched Drive or Calendar.
  assert.equal(
    h.googleCalls.some((c) => c.path.includes('/drive/') || c.path.includes('/calendar/')),
    false,
  );

  // Crucially, zero /oauth/revoke calls occurred because the replacement shares google-sub-same.
  assert.equal(
    h.googleCalls.some((c) => c.path === '/oauth/revoke'),
    false,
  );

  // Replacement session cookie2 remains intact and functional.
  const statusRes = await fetch(`${h.appOrigin}/api/integrations/google/status`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: cookie2 },
  });
  const statusJson = (await statusRes.json()) as { connected: boolean; accountSub: string };
  assert.equal(statusJson.connected, true);
  assert.equal(statusJson.accountSub, 'google-sub-same');

  const versionsOk = await fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: cookie2 },
  });
  assert.equal(versionsOk.status, 200);
});

test('in-flight refresh superseded by different Google account revokes only old account tokens', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  let now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-diff-sub-race',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const cookie1 = await completeOAuthConnection(h, fbToken, 'google-sub-first');

  now += 2 * 3600 * 1000;
  h.googleCalls.length = 0;

  let enteredRefresh!: () => void;
  const refreshEntered = new Promise<void>((r) => { enteredRefresh = r; });
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((r) => { releaseRefresh = r; });

  h.onRefreshTokenRequest = async () => {
    enteredRefresh();
    await refreshGate;
    return {
      status: 200,
      body: {
        access_token: 'stale-diff-sub-access',
        refresh_token: 'stale-diff-sub-refresh',
        expires_in: 3600,
        scope: h.nextTokenScopes,
      },
    };
  };

  const inFlightVersionsReq = fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: {
      Authorization: `Bearer ${fbToken}`,
      Cookie: cookie1,
    },
  });

  await Promise.race([
    refreshEntered,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out waiting to enter refresh gate')), 5000)),
  ]);

  // User switches to a DIFFERENT Google account (google-sub-second) while refresh is in flight.
  const cookie2 = await completeOAuthConnection(h, fbToken, 'google-sub-second');

  releaseRefresh();
  const staleRes = await inFlightVersionsReq;
  assert.equal(staleRes.status, 401);
  assert.equal(((await staleRes.json()) as { code: string }).code, 'revoked');

  // Stale request performed zero Drive/Calendar calls.
  assert.equal(
    h.googleCalls.some((c) => c.path.includes('/drive/') || c.path.includes('/calendar/')),
    false,
  );

  // Old account token & stale refreshed token are revoked; new account token (grant 2) is NOT revoked.
  const revokedTokens = h.googleCalls
    .filter((c) => c.path === '/oauth/revoke')
    .map((c) => new URLSearchParams(c.body ?? '').get('token'));
  assert.ok(revokedTokens.includes('fake-refresh-token-1'));
  assert.ok(revokedTokens.includes('stale-diff-sub-refresh'));
  assert.equal(revokedTokens.includes('fake-refresh-token-2'), false);
  assert.equal(revokedTokens.includes('fake-access-token-2'), false);

  // New account session cookie2 stays connected and operational.
  const statusRes = await fetch(`${h.appOrigin}/api/integrations/google/status`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: cookie2 },
  });
  const statusJson = (await statusRes.json()) as { connected: boolean; accountSub: string };
  assert.equal(statusJson.connected, true);
  assert.equal(statusJson.accountSub, 'google-sub-second');

  const versionsOk = await fetch(`${h.appOrigin}/api/integrations/google/drive/versions`, {
    headers: { Authorization: `Bearer ${fbToken}`, Cookie: cookie2 },
  });
  assert.equal(versionsOk.status, 200);
});

function buildSignedTestBackup(input: {
  accountSub: string;
  idempotencyKey?: string;
  backupId?: string;
  title?: string;
}): {
  fileName: string;
  content: string;
  byteLength: number;
  rawSha256: string;
  envelopeSha256: string;
  payloadSha256: string;
  accountSubHash: string;
  idempotencyKey: string;
  backupId: string;
  appProperties: Record<string, string>;
  stats: Record<string, number>;
  appVersion: string;
} {
  const accountSubHash = computeDriveAccountSubHash(input.accountSub);
  const payload = {
    theme: 'light',
    accentColor: '#4F46E5',
    density: 'compact',
    dashboardWidgets: [],
    subjects: [],
    tasks: [],
    sessions: [],
    goals: [],
    folders: [],
    notes: [],
    decks: [],
    flashcards: [],
    exams: [],
    quizzes: [],
    focusHistory: [],
    challenges: [],
    xpPoints: 42,
    notifications: [],
    preferences: { name: input.title ?? 'Student' },
  };
  const payloadSha256 = canonicalJsonSha256(payload);
  const idempotencyKey = input.idempotencyKey ?? `idemp-${payloadSha256.slice(0, 20)}`;
  const backupId = input.backupId ?? `sf-backup-${idempotencyKey.slice(0, 12)}`;
  const envelope = {
    format: 'studyflow.drive.backup',
    schemaVersion: 1,
    backupId,
    createdAt: '2026-12-03T00:00:00.000Z',
    appVersion: '2.0.0',
    accountBinding: { subHash: accountSubHash },
    stats: { subjects: 0, tasks: 0, sessions: 0, goals: 0, notes: 0, pdfNotes: 0, pdfTotalBytes: 0, flashcards: 0, exams: 0, quizzes: 0, focusHistory: 0 },
    payloadSha256,
    payload,
  };
  const content = JSON.stringify(envelope);
  const byteLength = Buffer.byteLength(content, 'utf8');
  const rawSha256 = sha256BytesHex(Buffer.from(content, 'utf8'));
  const envelopeSha256 = canonicalJsonSha256(content);
  return {
    fileName: `studyflow-backup-v1-${backupId}.json`,
    content,
    byteLength,
    rawSha256,
    envelopeSha256,
    payloadSha256,
    accountSubHash,
    idempotencyKey,
    backupId,
    appProperties: {
      studyflowManaged: 'true',
      studyflowFormat: 'studyflow.drive.backup',
      studyflowSchemaVersion: '1',
      studyflowBackupId: backupId,
      studyflowIdempotencyKey: idempotencyKey,
      studyflowAccountSubHash: accountSubHash,
      studyflowPayloadSha256: payloadSha256,
      studyflowEnvelopeSha256: envelopeSha256,
    },
    stats: envelope.stats,
    appVersion: '2.0.0',
  };
}

test('Calendar ensure ignores browser fallback ID, single-flights concurrent creates, and persists durable pending/indeterminate guards', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  const now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-cal-lock',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const sessionCookie = await completeOAuthConnection(h, fbToken, 'google-sub-cal-lock');

  // Seed an unrelated secondary calendar on Google to prove browser-supplied existingCalendarId is never trusted when no server binding exists.
  h.calendars.set('client-forged@group.calendar.google.com', {
    id: 'client-forged@group.calendar.google.com',
    summary: 'Attacker Shared',
    events: new Map(),
  });

  // Two concurrent ensure requests hit an artificial delay in POST /calendars -> must serialize cleanly with ONLY 1 POST /calendars.
  let createCount = 0;
  h.onCreateCalendar = async () => {
    createCount += 1;
    await new Promise((r) => setTimeout(r, 40));
    return null;
  };
  h.googleCalls.length = 0;

  const [res1, res2] = await Promise.all([
    fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
      method: 'POST',
      headers: {
        Origin: h.appOrigin,
        Authorization: `Bearer ${fbToken}`,
        Cookie: sessionCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountSub: 'google-sub-cal-lock',
        existingCalendarId: 'client-forged@group.calendar.google.com',
        summary: 'StudyFlow',
        timeZone: 'UTC',
      }),
    }),
    fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
      method: 'POST',
      headers: {
        Origin: h.appOrigin,
        Authorization: `Bearer ${fbToken}`,
        Cookie: sessionCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountSub: 'google-sub-cal-lock',
        existingCalendarId: 'client-forged@group.calendar.google.com',
        summary: 'StudyFlow',
        timeZone: 'UTC',
      }),
    }),
  ]);
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  const body1 = (await res1.json()) as { calendarId: string; created: boolean };
  const body2 = (await res2.json()) as { calendarId: string; created: boolean };
  assert.equal(body1.calendarId, body2.calendarId);
  assert.notEqual(body1.calendarId, 'client-forged@group.calendar.google.com');
  assert.equal(createCount, 1);
  assert.equal(h.googleCalls.filter((c) => c.method === 'POST' && c.path === '/calendar/v3/calendars').length, 1);
  assert.equal(h.googleCalls.some((c) => c.path.includes('calendarList')), false);
  // Also verified echoed ID via GET /calendars/{id}
  assert.ok(
    h.googleCalls.some(
      (c) => c.method === 'GET' && c.path === `/calendar/v3/calendars/${encodeURIComponent(body1.calendarId)}`,
    ),
  );

  // Full reconnect + fresh server instance still resolves and verifies the same calendarId with 0 new creates.
  const disc = await fetch(`${h.appOrigin}/api/integrations/google/oauth/disconnect`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: sessionCookie,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(disc.status, 200);
  h.buildMiddleware(() => now);
  const reconnectedCookie = await completeOAuthConnection(h, fbToken, 'google-sub-cal-lock');
  h.googleCalls.length = 0;

  const ensureAfterReconnect = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: reconnectedCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      accountSub: 'google-sub-cal-lock',
      existingCalendarId: null,
      summary: 'StudyFlow',
      timeZone: 'UTC',
    }),
  });
  assert.equal(ensureAfterReconnect.status, 200);
  const reBody = (await ensureAfterReconnect.json()) as { calendarId: string; created: boolean };
  assert.equal(reBody.calendarId, body1.calendarId);
  assert.equal(reBody.created, false);
  assert.equal(h.googleCalls.some((c) => c.method === 'POST' && c.path === '/calendar/v3/calendars'), false);
  assert.equal(h.googleCalls.some((c) => c.path.includes('calendarList')), false);

  // Mismatched provider ID on GET /calendars/{id} fails closed without duplicating.
  h.onGetCalendar = async () => ({ status: 200, body: { id: 'wrong-cal@group.calendar.google.com', primary: false } });
  const mismatchGet = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: reconnectedCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountSub: 'google-sub-cal-lock', existingCalendarId: null, summary: 'StudyFlow', timeZone: 'UTC' }),
  });
  assert.equal(mismatchGet.status, 502);
  assert.equal(h.googleCalls.some((c) => c.method === 'POST' && c.path === '/calendar/v3/calendars'), false);
  h.onGetCalendar = undefined;

  // Indeterminate outcome when deleting + recreating fails -> persists durable pending record & fails closed across restart.
  h.calendars.delete(body1.calendarId);
  h.onCreateCalendar = async () => ({ status: 502, body: { error: 'upstream_timeout' } });
  const indeterminateFirst = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: reconnectedCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountSub: 'google-sub-cal-lock', existingCalendarId: null, summary: 'StudyFlow', timeZone: 'UTC' }),
  });
  assert.equal(indeterminateFirst.status, 502);

  // Even after healing provider & restarting middleware, durable indeterminate state fails closed (no duplicate POST /calendars).
  h.onCreateCalendar = undefined;
  h.buildMiddleware(() => now);
  h.googleCalls.length = 0;
  const blockedRetry = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: reconnectedCookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountSub: 'google-sub-cal-lock', existingCalendarId: null, summary: 'StudyFlow', timeZone: 'UTC' }),
  });
  assert.equal(blockedRetry.status, 503);
  assert.equal(h.googleCalls.some((c) => c.method === 'POST' && c.path === '/calendar/v3/calendars'), false);
});

test('Calendar ensure fails closed when vault record is corrupted/inaccessible', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  const now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-corrupt-vault',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const cookie = await completeOAuthConnection(h, fbToken, 'google-sub-corrupt-vault');

  // Corrupt vault file on disk cleanly AFTER cookie auth; next request fails closed with zero Calendar API calls.
  fs.writeFileSync(path.join(h.stateDir, 'google-workspace-vault.v1.enc.json'), '{not-valid-encrypted-vault', 'utf8');
  h.googleCalls.length = 0;
  const res = await fetch(`${h.appOrigin}/api/integrations/google/calendar/ensure`, {
    method: 'POST',
    headers: {
      Origin: h.appOrigin,
      Authorization: `Bearer ${fbToken}`,
      Cookie: cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accountSub: 'google-sub-corrupt-vault', existingCalendarId: null, summary: 'StudyFlow', timeZone: 'UTC' }),
  });
  assert.ok(res.status >= 400);
  assert.equal(h.googleCalls.some((c) => c.path.includes('/calendar/')), false);
});

test('Drive backup uses files.generateIds, distinguishes raw vs envelopeSha256, rejects equal-length tampering, and recovers 409 & lost responses safely', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  const now = Date.now();
  h.buildMiddleware(() => now);
  const fbToken = h.signFirebaseToken({
    sub: 'sf-user-drive-hardened',
    exp: Math.floor(now / 1000) + 24 * 3600,
  });
  const cookie = await completeOAuthConnection(h, fbToken, 'google-sub-drive-1');

  // 1. Swapping envelopeSha256 with rawSha256 (digest confusion) is rejected fail-closed.
  const confused = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-confused-1111' });
  assert.notEqual(confused.rawSha256, confused.envelopeSha256);
  const confusedRes = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: confused.fileName,
      content: confused.content,
      byteLength: confused.byteLength,
      appProperties: { ...confused.appProperties, studyflowEnvelopeSha256: confused.rawSha256 },
      stats: confused.stats,
      appVersion: confused.appVersion,
    }),
  });
  assert.equal(confusedRes.status, 400);
  assert.equal(((await confusedRes.json()) as { code: string }).code, 'receipt_mismatch');

  // 2. Ambiguous legacy receipt lacking studyflowFormat is rejected fail-closed.
  const ambiguous = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-ambig-2222' });
  const ambigProps = { ...ambiguous.appProperties };
  delete (ambigProps as Record<string, string | undefined>).studyflowFormat;
  const ambigRes = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: ambiguous.fileName,
      content: ambiguous.content,
      byteLength: ambiguous.byteLength,
      appProperties: ambigProps,
      stats: ambiguous.stats,
      appVersion: ambiguous.appVersion,
    }),
  });
  assert.equal(ambigRes.status, 400);
  assert.equal(((await ambigRes.json()) as { code: string }).code, 'receipt_mismatch');

  // 3. Lost provider response after file creation: retry reuses reserved generateIds ID & verifies without duplicating.
  const lostRespBackup = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-lostresp-3333' });
  h.googleCalls.length = 0;
  let dropOnce = true;
  h.onDriveUpload = async ({ meta, content }) => {
    if (!dropOnce) return null;
    dropOnce = false;
    assert.ok(meta.id);
    assert.equal(meta.mimeType, 'application/json');
    assert.deepEqual(meta.parents, ['appDataFolder']);
    // Persist on Google before simulating lost response
    h.driveFiles.set(meta.id, {
      id: meta.id,
      name: meta.name,
      mimeType: meta.mimeType,
      spaces: ['appDataFolder'],
      content,
      appProperties: meta.appProperties,
      createdTime: new Date(now).toISOString(),
      trashed: false,
    });
    return { status: 502, body: { error: 'lost_response' } };
  };

  const firstAttempt = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: lostRespBackup.fileName,
      content: lostRespBackup.content,
      byteLength: lostRespBackup.byteLength,
      appProperties: lostRespBackup.appProperties,
      stats: lostRespBackup.stats,
      appVersion: lostRespBackup.appVersion,
    }),
  });
  assert.equal(firstAttempt.status, 502);
  h.onDriveUpload = undefined;

  const secondAttempt = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: lostRespBackup.fileName,
      content: lostRespBackup.content,
      byteLength: lostRespBackup.byteLength,
      appProperties: lostRespBackup.appProperties,
      stats: lostRespBackup.stats,
      appVersion: lostRespBackup.appVersion,
    }),
  });
  assert.equal(secondAttempt.status, 200);
  const recoveredReceipt = (await secondAttempt.json()) as { driveFileId: string; deduplicated: boolean };
  assert.equal(recoveredReceipt.deduplicated, true);
  assert.equal(h.driveFiles.size, 1);
  // Exactly 1 generateIds call and zero list calls!
  assert.equal(
    h.googleCalls.filter((c) => c.path.startsWith('/drive/v3/files/generateIds')).length,
    1,
  );
  assert.equal(
    h.googleCalls.some((c) => c.method === 'GET' && c.path.startsWith('/drive/v3/files?')),
    false,
  );

  // 4. Concurrent retries with same idempotencyKey produce 1 file & 1 generateIds call.
  const concurrent = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-concur-4444' });
  h.googleCalls.length = 0;
  const [c1, c2] = await Promise.all([
    fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
      method: 'POST',
      headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountSub: 'google-sub-drive-1',
        space: 'appDataFolder',
        fileName: concurrent.fileName,
        content: concurrent.content,
        byteLength: concurrent.byteLength,
        appProperties: concurrent.appProperties,
        stats: concurrent.stats,
        appVersion: concurrent.appVersion,
      }),
    }),
    fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
      method: 'POST',
      headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountSub: 'google-sub-drive-1',
        space: 'appDataFolder',
        fileName: concurrent.fileName,
        content: concurrent.content,
        byteLength: concurrent.byteLength,
        appProperties: concurrent.appProperties,
        stats: concurrent.stats,
        appVersion: concurrent.appVersion,
      }),
    }),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  const rc1 = (await c1.json()) as { driveFileId: string; deduplicated: boolean };
  const rc2 = (await c2.json()) as { driveFileId: string; deduplicated: boolean };
  assert.equal(rc1.driveFileId, rc2.driveFileId);
  assert.equal(Number(rc1.deduplicated) + Number(rc2.deduplicated), 1);
  assert.equal(
    h.googleCalls.filter((c) => c.path.startsWith('/drive/v3/files/generateIds')).length,
    1,
  );

  // 5. Known pre-generated ID 409 Conflict recovery path.
  const conflict409 = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-conflict409-5555' });
  h.onDriveUpload = async ({ meta, content }) => {
    assert.ok(meta.id);
    if (!h.driveFiles.has(meta.id)) {
      h.driveFiles.set(meta.id, {
        id: meta.id,
        name: meta.name,
        mimeType: 'application/json',
        spaces: ['appDataFolder'],
        content,
        appProperties: meta.appProperties,
        createdTime: new Date(now).toISOString(),
        trashed: false,
      });
    }
    return { status: 409, body: { error: 'already_exists' } };
  };
  const conflictRes = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: conflict409.fileName,
      content: conflict409.content,
      byteLength: conflict409.byteLength,
      appProperties: conflict409.appProperties,
      stats: conflict409.stats,
      appVersion: conflict409.appVersion,
    }),
  });
  h.onDriveUpload = undefined;
  assert.equal(conflictRes.status, 200);
  assert.equal(((await conflictRes.json()) as { deduplicated: boolean }).deduplicated, true);

  // 6. Equal-length altered bytes detection:
  // (a) With sha256Checksum present -> rejected by sha256Checksum mismatch (also rejects envelopeSha256 mistakenly placed in sha256Checksum).
  const alteredA = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-altA-6666', title: 'AlphaUser' });
  h.onDriveUpload = async ({ meta, content }) => {
    const tamperedContent = content.replace('AlphaUser', 'OmegaUser');
    assert.equal(Buffer.byteLength(tamperedContent, 'utf8'), Buffer.byteLength(content, 'utf8'));
    h.driveFiles.set(meta.id!, {
      id: meta.id!,
      name: meta.name,
      mimeType: 'application/json',
      spaces: ['appDataFolder'],
      content: tamperedContent,
      appProperties: meta.appProperties,
      createdTime: new Date(now).toISOString(),
      trashed: false,
    });
    return {
      status: 200,
      body: {
        id: meta.id!,
        name: meta.name,
        mimeType: 'application/json',
        size: String(Buffer.byteLength(tamperedContent, 'utf8')),
        createdTime: new Date(now).toISOString(),
      },
    };
  };
  const altARes = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: alteredA.fileName,
      content: alteredA.content,
      byteLength: alteredA.byteLength,
      appProperties: alteredA.appProperties,
      stats: alteredA.stats,
      appVersion: alteredA.appVersion,
    }),
  });
  assert.equal(altARes.status, 502);
  assert.equal(((await altARes.json()) as { code: string }).code, 'receipt_mismatch');

  // (b) When sha256Checksum is omitted -> bounded alt=media readback rejects equal-length altered bytes!
  h.omitDriveSha256Checksum = true;
  const alteredB = buildSignedTestBackup({ accountSub: 'google-sub-drive-1', idempotencyKey: 'idemp-altB-7777', title: 'BravoUser' });
  h.onDriveUpload = async ({ meta, content }) => {
    const tamperedContent = content.replace('BravoUser', 'DeltaUser');
    assert.equal(Buffer.byteLength(tamperedContent, 'utf8'), Buffer.byteLength(content, 'utf8'));
    h.driveFiles.set(meta.id!, {
      id: meta.id!,
      name: meta.name,
      mimeType: 'application/json',
      spaces: ['appDataFolder'],
      content: tamperedContent,
      appProperties: meta.appProperties,
      createdTime: new Date(now).toISOString(),
      trashed: false,
    });
    return {
      status: 200,
      body: { id: meta.id!, name: meta.name, mimeType: 'application/json', size: String(Buffer.byteLength(tamperedContent, 'utf8')) },
    };
  };
  const altBRes = await fetch(`${h.appOrigin}/api/integrations/google/drive/backup`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accountSub: 'google-sub-drive-1',
      space: 'appDataFolder',
      fileName: alteredB.fileName,
      content: alteredB.content,
      byteLength: alteredB.byteLength,
      appProperties: alteredB.appProperties,
      stats: alteredB.stats,
      appVersion: alteredB.appVersion,
    }),
  });
  h.onDriveUpload = undefined;
  h.omitDriveSha256Checksum = false;
  assert.equal(altBRes.status, 502);
  assert.equal(((await altBRes.json()) as { code: string }).code, 'receipt_mismatch');

  // 7. Wrong mimeType, wrong space, account mismatch, and legacy download rejection.
  const wrongMimeId = 'wrong-mime-file';
  h.driveFiles.set(wrongMimeId, {
    id: wrongMimeId,
    name: recoveredReceipt.driveFileId,
    mimeType: 'text/plain',
    spaces: ['appDataFolder'],
    content: lostRespBackup.content,
    appProperties: [...h.driveFiles.values()].find(file =>
      file.appProperties.studyflowIdempotencyKey === lostRespBackup.idempotencyKey)!.appProperties,
    createdTime: new Date(now).toISOString(),
    trashed: false,
  });
  const dlWrongMime = await fetch(`${h.appOrigin}/api/integrations/google/drive/download`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountSub: 'google-sub-drive-1', space: 'appDataFolder', driveFileId: wrongMimeId }),
  });
  assert.equal(dlWrongMime.status, 502);

  const wrongSpaceId = 'wrong-space-file';
  h.driveFiles.set(wrongSpaceId, {
    id: wrongSpaceId,
    name: 'backup.json',
    mimeType: 'application/json',
    spaces: ['drive'],
    content: lostRespBackup.content,
    appProperties: lostRespBackup.appProperties,
    createdTime: new Date(now).toISOString(),
    trashed: false,
  });
  const dlWrongSpace = await fetch(`${h.appOrigin}/api/integrations/google/drive/download`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountSub: 'google-sub-drive-1', space: 'appDataFolder', driveFileId: wrongSpaceId }),
  });
  assert.equal(dlWrongSpace.status, 403);
  assert.equal(((await dlWrongSpace.json()) as { code: string }).code, 'space_violation');

  const wrongAcctId = 'wrong-acct-file';
  const otherAcct = buildSignedTestBackup({ accountSub: 'google-sub-other-user', idempotencyKey: 'idemp-other-8888' });
  h.driveFiles.set(wrongAcctId, {
    id: wrongAcctId,
    name: otherAcct.fileName,
    mimeType: 'application/json',
    spaces: ['appDataFolder'],
    content: otherAcct.content,
    appProperties: otherAcct.appProperties,
    createdTime: new Date(now).toISOString(),
    trashed: false,
  });
  const dlWrongAcct = await fetch(`${h.appOrigin}/api/integrations/google/drive/download`, {
    method: 'POST',
    headers: { Origin: h.appOrigin, Authorization: `Bearer ${fbToken}`, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountSub: 'google-sub-drive-1', space: 'appDataFolder', driveFileId: wrongAcctId }),
  });
  assert.equal(dlWrongAcct.status, 403);
  assert.equal(((await dlWrongAcct.json()) as { code: string }).code, 'wrong_account');
});


test('Drive binds files, downloads, and known-ID recovery to the Firebase workspace on a shared Google identity', async (t) => {
  const h = (await createFakeHarness(t)) as FakeTestHarness & { registerConsent: (u: string, s?: string) => string };
  const accountSub = 'shared-synthetic-google';
  const tokenA = h.signFirebaseToken({ sub: 'synthetic-workspace-a' });
  const tokenB = h.signFirebaseToken({ sub: 'synthetic-workspace-b' });
  const cookieA = await completeOAuthConnection(h, tokenA, accountSub);
  const cookieB = await completeOAuthConnection(h, tokenB, accountSub);
  const client = (token: string, cookie: string) => (endpoint: string, payload?: unknown) => fetch(
    h.appOrigin + '/api/integrations/google/drive/' + endpoint, {
      method: payload ? 'POST' : 'GET',
      headers: { Origin: h.appOrigin, Authorization: 'Bearer ' + token, Cookie: cookie, 'Content-Type': 'application/json' },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    },
  );
  const a = client(tokenA, cookieA);
  const b = client(tokenB, cookieB);
  const fixture = buildSignedTestBackup({ accountSub });
  const request = { ...fixture, accountSub, space: 'appDataFolder' };
  const savedA = await a('backup', request);
  assert.equal(savedA.status, 200);
  const { driveFileId: fileA } = await savedA.json() as { driveFileId: string };
  const recordA = h.driveFiles.get(fileA)!;
  const ownerA = recordA.appProperties.studyflowWorkspaceOwner;
  assert.match(ownerA, /^[a-f0-9]{64}$/);
  const legacy = { ...recordA, id: 'unbound-legacy', appProperties: { ...recordA.appProperties } };
  delete legacy.appProperties.studyflowWorkspaceOwner;
  h.driveFiles.set(legacy.id, legacy);

  async function ids(call: typeof a): Promise<string[]> {
    const response = await call('versions');
    assert.equal(response.status, 200);
    return (await response.json() as { versions: { driveFileId: string }[] }).versions.map(v => v.driveFileId);
  }
  const download = (call: typeof a, driveFileId: string) => call('download', { accountSub, space: 'appDataFolder', driveFileId });
  assert.deepEqual(await ids(a), [fileA]);
  assert.deepEqual(await ids(b), []);
  assert.equal((await download(a, fileA)).status, 200);
  const marker = h.googleCalls.length;
  assert.equal((await download(b, fileA)).status, 403);
  assert.equal((await download(a, legacy.id)).status, 403);
  assert.ok(!h.googleCalls.slice(marker).some(call => call.path.includes('alt=media')));
  assert.ok(h.driveFiles.has(legacy.id));

  h.onDriveGenerateIds = async () => ({ status: 200, body: { ids: [fileA], space: 'appDataFolder' } });
  // Even a provider conflict/recovery on A's exact file cannot return a receipt to B.
  assert.equal((await b('backup', request)).status, 403);
  h.onDriveGenerateIds = undefined;
  const requestB = {
    ...buildSignedTestBackup({ accountSub, idempotencyKey: 'synthetic-workspace-b-fresh' }),
    accountSub,
    space: 'appDataFolder',
  };
  requestB.appProperties.studyflowWorkspaceOwner = ownerA;
  const savedB = await b('backup', requestB);
  assert.equal(savedB.status, 200);
  const { driveFileId: fileB } = await savedB.json() as { driveFileId: string };
  assert.notEqual(h.driveFiles.get(fileB)!.appProperties.studyflowWorkspaceOwner, ownerA);
  assert.deepEqual(await ids(b), [fileB]);
  assert.deepEqual(await ids(a), [fileA]);
  assert.equal((await download(a, fileB)).status, 403);
});
