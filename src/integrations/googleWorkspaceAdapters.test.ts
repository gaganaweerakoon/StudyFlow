import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGoogleWorkspaceMiddleware } from '../../server/googleWorkspace';
import {
  GOOGLE_CALENDAR_APP_CREATED_SCOPE,
  GOOGLE_DRIVE_APPDATA_SCOPE,
  GOOGLE_OIDC_OPENID_SCOPE,
} from '../../server/googleWorkspaceConfig';
import { clearJwksCacheForTests, sha256BytesHex } from '../../server/googleWorkspaceCrypto';
import type { WorkspaceSnapshot } from '../context/AppContext';
import {
  createDefaultCalendarSyncLedger,
  disconnectCalendarSync,
  executeCalendarSync,
} from './googleCalendar/syncEngine';
import { projectStudyFlowSchedule } from './googleCalendar/projector';
import { ServerGoogleCalendarAdapter } from './googleCalendar/serverAdapter';
import { DEFAULT_CALENDAR_SYNC_CATEGORIES } from './googleCalendar/types';
import {
  confirmDriveRestore,
  createDriveBackupVersion,
  listDriveBackups,
  prepareDriveRestorePreview,
} from './googleDrive/backupEngine';
import { ServerGoogleDriveAppDataAdapter } from './googleDrive/serverAdapter';
import { GOOGLE_DRIVE_APPDATA_SPACE } from './googleDrive/types';
import { GoogleWorkspaceClient } from './googleWorkspaceClient';

function signJwt(priv: crypto.KeyObject, kid: string, claims: Record<string, unknown>): string {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const s = crypto.createSign('RSA-SHA256');
  s.update(`${h}.${p}`);
  s.end();
  return `${h}.${p}.${s.sign(priv).toString('base64url')}`;
}

function createWorkspaceFixture(): WorkspaceSnapshot {
  return {
    theme: 'light',
    accentColor: '#4F46E5',
    density: 'compact',
    dashboardWidgets: [{ id: 'today_schedule', label: 'Today', visible: true }],
    subjects: [
      {
        id: 'sub-1',
        name: 'Calculus',
        code: 'MATH-101',
        instructor: 'Dr. Fernando (Synthetic)',
        color: '#2563EB',
        icon: 'sigma',
        totalHours: 10,
        weeklyTargetHours: 5,
        lastStudied: '2026-12-01',
        nextExamDate: '2026-12-20',
        nextExamTitle: 'Midterm Limits',
        currentGrade: 'A',
        targetGrade: 'A',
        chapters: [],
      },
    ],
    tasks: [
      {
        id: 'task-1',
        title: 'Limits problem set',
        description: 'Complete Chapter 2 limits exercises.',
        subjectId: 'sub-1',
        dueDate: '2026-12-12',
        dueLabel: 'Dec 12',
        priority: 'high',
        status: 'todo',
        estimatedMinutes: 45,
        subtasks: [],
      },
    ],
    sessions: [
      {
        id: 'sess-1',
        subjectId: 'sub-1',
        title: 'Limits & Continuity Block',
        dayIndex: 0,
        date: '2026-12-10',
        startHour: 9,
        durationHours: 1.5,
        status: 'upcoming',
        blockType: 'study',
        countsTowardStudy: true,
      },
    ],
    goals: [],
    folders: [{ id: 'notes', name: 'Notes' }],
    notes: [],
    decks: [{ id: 'review', title: 'General Review', subjectId: '', description: '', lastReviewed: '', retentionRate: 0 }],
    flashcards: [],
    exams: [
      {
        id: 'ex-1',
        subjectId: 'sub-1',
        title: 'Midterm Limits',
        date: '2026-12-20',
        time: '09:00',
        room: 'Hall A',
        weightPercent: 30,
        prepProgress: 80,
        targetGrade: 'A',
        syllabusTopics: ['Limits'],
        mockHistory: [],
      },
    ],
    quizzes: [],
    focusHistory: [],
    challenges: [],
    xpPoints: 100,
    notifications: [],
    preferences: {
      name: 'Student',
      email: '',
      major: 'Mathematics',
      pomodoroFocusMin: 25,
      pomodoroBreakMin: 5,
      breaksEnabled: true,
      autoStartBreaks: false,
      ambientSound: 'None',
      desktopNotifications: true,
      examReminders: true,
      weeklyDigest: true,
      reducedMotion: false,
      highContrastText: false,
      showFocusStreak: true,
      localBackupAuto: true,
    },
  };
}

test('ServerGoogleCalendarAdapter and ServerGoogleDriveAppDataAdapter run full sync, backup, restore, and disconnect against fake Google server', async (t) => {
  clearJwksCacheForTests();
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-adapters-test-'));
  t.after(() => {
    fs.rmSync(stateDir, { recursive: true, force: true });
    clearJwksCacheForTests();
  });

  const { privateKey: fbPriv, publicKey: fbPub } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { privateKey: gPriv, publicKey: gPub } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fbJwk = { ...(fbPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'fb-1', use: 'sig', alg: 'RS256' };
  const gJwk = { ...(gPub.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'g-1', use: 'sig', alg: 'RS256' };

  const calendars = new Map<string, { id: string; summary: string; events: Map<string, unknown> }>();
  const driveFiles = new Map<string, { id: string; name: string; mimeType: string; content: string; appProperties: Record<string, string>; createdTime: string }>();
  const googleCalls: Array<{ method: string; path: string }> = [];
  const authCodes = new Map<string, { challenge: string; nonce: string }>();
  let calSeq = 1;
  let driveSeq = 1;
  let codeSeq = 1;

  const fakeGoogle = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    googleCalls.push({ method: req.method ?? 'GET', path: url.pathname + url.search });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const jsonOut = (status: number, obj: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(obj));
    };

    if (url.pathname === '/jwks/firebase') return jsonOut(200, { keys: [fbJwk] });
    if (url.pathname === '/jwks/google') return jsonOut(200, { keys: [gJwk] });
    if (url.pathname === '/oauth/token') {
      const p = new URLSearchParams(bodyText);
      const code = authCodes.get(p.get('code') ?? '');
      if (!code) return jsonOut(400, { error: 'invalid_grant' });
      const nowSec = Math.floor(Date.now() / 1000);
      return jsonOut(200, {
        access_token: 'acc-1',
        refresh_token: 'ref-1',
        expires_in: 3600,
        scope: `${GOOGLE_OIDC_OPENID_SCOPE} ${GOOGLE_CALENDAR_APP_CREATED_SCOPE} ${GOOGLE_DRIVE_APPDATA_SCOPE}`,
        id_token: signJwt(gPriv, 'g-1', {
          iss: 'https://accounts.google.com',
          aud: 'cid-1',
          sub: 'sub-end2end-1',
          nonce: code.nonce,
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      });
    }
    if (url.pathname === '/oauth/revoke') return jsonOut(200, {});

    if (url.pathname === '/cal/calendars' && req.method === 'POST') {
      const id = `cal-${calSeq++}@group.calendar.google.com`;
      calendars.set(id, { id, summary: 'StudyFlow', events: new Map() });
      return jsonOut(200, { id, summary: 'StudyFlow', primary: false });
    }
    const calMatch = url.pathname.match(/^\/cal\/calendars\/([^/]+)$/);
    if (calMatch && req.method === 'GET') {
      const cal = calendars.get(decodeURIComponent(calMatch[1]));
      return cal ? jsonOut(200, { id: cal.id, summary: cal.summary, primary: false }) : jsonOut(404, {});
    }
    const eventsMatch = url.pathname.match(/^\/cal\/calendars\/([^/]+)\/events$/);
    if (eventsMatch && req.method === 'POST') {
      const cal = calendars.get(decodeURIComponent(eventsMatch[1]));
      if (!cal) return jsonOut(404, {});
      const ev = JSON.parse(bodyText) as { id: string };
      if (cal.events.has(ev.id)) return jsonOut(409, { error: 'conflict' });
      cal.events.set(ev.id, ev);
      return jsonOut(200, ev);
    }
    const eventItemMatch = url.pathname.match(/^\/cal\/calendars\/([^/]+)\/events\/([^/]+)$/);
    if (eventItemMatch && req.method === 'PUT') {
      const cal = calendars.get(decodeURIComponent(eventItemMatch[1]));
      const evId = decodeURIComponent(eventItemMatch[2]);
      if (!cal || !cal.events.has(evId)) return jsonOut(404, {});
      const ev = JSON.parse(bodyText) as Record<string, unknown>;
      cal.events.set(evId, ev);
      return jsonOut(200, ev);
    }

    if (url.pathname === '/drive/files/generateIds' && req.method === 'GET') {
      assert.equal(url.searchParams.get('space'), 'appDataFolder');
      assert.equal(url.searchParams.get('type'), 'files');
      const id = `df-${driveSeq++}`;
      return jsonOut(200, { kind: 'drive#generatedIds', space: 'appDataFolder', ids: [id] });
    }
    if (url.pathname === '/upload/drive/files' && req.method === 'POST') {
      const boundary = String(req.headers['content-type']).match(/boundary=([^\s;]+)/)![1];
      const parts = bodyText.split(`--${boundary}`).slice(1, -1);
      const meta = JSON.parse(parts[0].split('\r\n\r\n').slice(1).join('\r\n\r\n').trim()) as {
        id?: string;
        name: string;
        mimeType?: string;
        parents?: string[];
        appProperties: Record<string, string>;
      };
      assert.equal(meta.mimeType, 'application/json');
      assert.deepEqual(meta.parents, ['appDataFolder']);
      const content = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const id = meta.id ?? `df-${driveSeq++}`;
      if (driveFiles.has(id)) return jsonOut(409, { error: 'already_exists' });
      const rec = {
        id,
        name: meta.name,
        mimeType: meta.mimeType ?? 'application/json',
        content,
        appProperties: meta.appProperties,
        createdTime: new Date().toISOString(),
      };
      driveFiles.set(id, rec);
      return jsonOut(200, {
        id,
        name: rec.name,
        mimeType: rec.mimeType,
        size: String(Buffer.byteLength(content, 'utf8')),
        sha256Checksum: sha256BytesHex(Buffer.from(content, 'utf8')),
        createdTime: rec.createdTime,
        spaces: ['appDataFolder'],
        appProperties: rec.appProperties,
      });
    }
    if (url.pathname === '/drive/files' && req.method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const idemp = q.match(/studyflowIdempotencyKey' and value='([^']+)'/)?.[1];
      const files = Array.from(driveFiles.values())
        .filter((f) => !idemp || f.appProperties.studyflowIdempotencyKey === idemp)
        .map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: String(Buffer.byteLength(f.content, 'utf8')),
          createdTime: f.createdTime,
          spaces: ['appDataFolder'],
          appProperties: f.appProperties,
          trashed: false,
        }));
      return jsonOut(200, { files });
    }
    const dMatch = url.pathname.match(/^\/drive\/files\/([^/]+)$/);
    if (dMatch && req.method === 'GET') {
      const f = driveFiles.get(decodeURIComponent(dMatch[1]));
      if (!f) return jsonOut(404, {});
      if (url.searchParams.get('alt') === 'media') {
        res.statusCode = 200;
        res.setHeader('Content-Type', f.mimeType);
        return res.end(f.content);
      }
      return jsonOut(200, {
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: String(Buffer.byteLength(f.content, 'utf8')),
        sha256Checksum: sha256BytesHex(Buffer.from(f.content, 'utf8')),
        createdTime: f.createdTime,
        spaces: ['appDataFolder'],
        appProperties: f.appProperties,
        trashed: false,
      });
    }
    return jsonOut(404, {});
  });
  await new Promise<void>((r) => fakeGoogle.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => fakeGoogle.close(() => r())));
  const gPort = (fakeGoogle.address() as { port: number }).port;
  const gBase = `http://127.0.0.1:${gPort}`;

  let mw = createGoogleWorkspaceMiddleware();
  const appSrv = http.createServer((req, res) => mw(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise<void>((r) => appSrv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => appSrv.close(() => r())));
  const appOrigin = `http://127.0.0.1:${(appSrv.address() as { port: number }).port}`;

  mw = createGoogleWorkspaceMiddleware({
    env: {
      STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'cid-1',
      GOOGLE_OAUTH_CLIENT_SECRET: 'csec-1',
      STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: 'z'.repeat(40),
      STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: `${appOrigin}/api/integrations/google/oauth/callback`,
      STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: stateDir,
      STUDYFLOW_FIREBASE_PROJECT_ID: 'fb-proj',
      STUDYFLOW_GOOGLE_OAUTH_AUTH_ENDPOINT: `${gBase}/oauth/auth`,
      STUDYFLOW_GOOGLE_OAUTH_TOKEN_ENDPOINT: `${gBase}/oauth/token`,
      STUDYFLOW_GOOGLE_OAUTH_REVOKE_ENDPOINT: `${gBase}/oauth/revoke`,
      STUDYFLOW_GOOGLE_OIDC_JWKS_URL: `${gBase}/jwks/google`,
      STUDYFLOW_FIREBASE_JWKS_URL: `${gBase}/jwks/firebase`,
      STUDYFLOW_GOOGLE_CALENDAR_API_BASE_URL: `${gBase}/cal`,
      STUDYFLOW_GOOGLE_DRIVE_API_BASE_URL: `${gBase}/drive`,
      STUDYFLOW_GOOGLE_DRIVE_UPLOAD_BASE_URL: `${gBase}/upload/drive`,
    },
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const fbToken = signJwt(fbPriv, 'fb-1', {
    iss: 'https://securetoken.google.com/fb-proj',
    aud: 'fb-proj',
    sub: 'uid-end2end',
    email_verified: true,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  let cookieJar = '';
  const cookieFetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('Origin', appOrigin);
    if (cookieJar) headers.set('Cookie', cookieJar);
    const res = await fetch(input, { ...init, headers });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      cookieJar = setCookie.includes('Max-Age=0') ? '' : setCookie.split(';')[0];
    }
    return res;
  };

  const client = new GoogleWorkspaceClient({
    baseUrl: appOrigin,
    getIdToken: async () => fbToken,
    fetchImpl: cookieFetch,
  });

  // Start & complete OAuth flow
  const { authUrl } = await client.startOAuth();
  const parsed = new URL(authUrl);
  const code = `c-${codeSeq++}`;
  authCodes.set(code, {
    challenge: parsed.searchParams.get('code_challenge') ?? '',
    nonce: parsed.searchParams.get('nonce') ?? '',
  });
  const cbRes = await cookieFetch(`${parsed.searchParams.get('redirect_uri')}?code=${code}&state=${parsed.searchParams.get('state')}`);
  assert.equal(cbRes.status, 200);

  const status = await client.getStatus();
  assert.equal(status.connected, true);
  assert.equal(status.accountSub, 'sub-end2end-1');

  const calAdapter = new ServerGoogleCalendarAdapter(client);
  const driveAdapter = new ServerGoogleDriveAppDataAdapter(client);

  const fixture = createWorkspaceFixture();
  const projection = projectStudyFlowSchedule({
    accountSub: 'sub-end2end-1',
    timeZone: 'UTC',
    categories: DEFAULT_CALENDAR_SYNC_CATEGORIES,
    subjects: fixture.subjects,
    savedSessions: fixture.sessions,
    legacyArchive: undefined,
    removedOccurrences: [],
    exams: fixture.exams,
    focusHistory: fixture.focusHistory,
  });

  let ledger = createDefaultCalendarSyncLedger('UTC');
  const syncRes = await executeCalendarSync({
    transport: calAdapter,
    ledger,
    projected: projection.events,
    excludedCounts: projection.excludedCounts,
    timeZone: projection.timeZone,
  });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.created, 2);
  ledger = syncRes.ledger;
  assert.equal(
    calAdapter.verifySyncedState({ accountSub: 'sub-end2end-1', ledger, projected: projection.events }),
    true,
  );

  // Re-sync is a clean no-op
  const resync = await executeCalendarSync({
    transport: calAdapter,
    ledger,
    projected: projection.events,
    excludedCounts: projection.excludedCounts,
    timeZone: projection.timeZone,
  });
  assert.equal(resync.ok, true);
  assert.equal(resync.created, 0);
  assert.equal(resync.updated, 0);
  assert.equal(resync.unchanged, 2);

  // Drive backup + list + preview + confirm restore
  const backupRes = await createDriveBackupVersion({
    transport: driveAdapter,
    workspace: fixture,
    expectedAccountSub: 'sub-end2end-1',
  });
  assert.equal(backupRes.ok, true);

  // Idempotent retry creates zero duplicate files
  const retryRes = await createDriveBackupVersion({
    transport: driveAdapter,
    workspace: fixture,
    expectedAccountSub: 'sub-end2end-1',
    idempotencyKey: backupRes.receipt.idempotencyKey,
    backupId: backupRes.receipt.backupId,
    createdAt: backupRes.receipt.createdAt,
  });
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.receipt.deduplicated, true);
  assert.equal(driveFiles.size, 1);

  const listed = await listDriveBackups({ transport: driveAdapter, expectedAccountSub: 'sub-end2end-1' });
  assert.equal(listed.ok, true);
  assert.equal(listed.versions.length, 1);

  const emptyLocal: WorkspaceSnapshot = {
    ...fixture,
    subjects: [],
    tasks: [],
    sessions: [],
    exams: [],
  };
  const preview = await prepareDriveRestorePreview({
    transport: driveAdapter,
    driveFileId: listed.versions[0].driveFileId,
    expectedAccountSub: 'sub-end2end-1',
    currentWorkspace: emptyLocal,
    currentRevision: 7,
    activeFocusRunning: false,
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.preview.remoteStats.subjects, 1);
  assert.equal(preview.preview.localStats.subjects, 0);

  let applied = false;
  const restored = await confirmDriveRestore({
    preview: preview.preview,
    transport: driveAdapter,
    currentAccountSub: 'sub-end2end-1',
    currentWorkspace: emptyLocal,
    currentRevision: 7,
    activeFocusRunning: false,
    applyAtomicRestore: async (payload) => {
      assert.equal(payload.subjects.length, 1);
      applied = true;
    },
  });
  assert.equal(restored.ok, true);
  assert.equal(applied, true);

  // Disconnect cleans session and preserves remote Calendar data
  const disc = await disconnectCalendarSync({ transport: calAdapter, ledger });
  assert.equal(disc.ok, true);
  assert.equal(disc.deletedRemoteCalendar, false);
  const afterStatus = await client.getStatus();
  assert.equal(afterStatus.connected, false);
  assert.equal(calendars.size, 1);
  assert.equal(driveFiles.size, 1);

  // Full reconnect + fresh server instance performs actual ensure & sync against the SAME calendarId with 1 total create and 0 calendarList calls.
  mw = createGoogleWorkspaceMiddleware({
    env: {
      STUDYFLOW_GOOGLE_WORKSPACE_LIVE: 'true',
      GOOGLE_OAUTH_CLIENT_ID: 'cid-1',
      GOOGLE_OAUTH_CLIENT_SECRET: 'csec-1',
      STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET: 'z'.repeat(40),
      STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI: `${appOrigin}/api/integrations/google/oauth/callback`,
      STUDYFLOW_GOOGLE_OAUTH_STATE_DIR: stateDir,
      STUDYFLOW_FIREBASE_PROJECT_ID: 'fb-proj',
      STUDYFLOW_GOOGLE_OAUTH_AUTH_ENDPOINT: `${gBase}/oauth/auth`,
      STUDYFLOW_GOOGLE_OAUTH_TOKEN_ENDPOINT: `${gBase}/oauth/token`,
      STUDYFLOW_GOOGLE_OAUTH_REVOKE_ENDPOINT: `${gBase}/oauth/revoke`,
      STUDYFLOW_GOOGLE_OIDC_JWKS_URL: `${gBase}/jwks/google`,
      STUDYFLOW_FIREBASE_JWKS_URL: `${gBase}/jwks/firebase`,
      STUDYFLOW_GOOGLE_CALENDAR_API_BASE_URL: `${gBase}/cal`,
      STUDYFLOW_GOOGLE_DRIVE_API_BASE_URL: `${gBase}/drive`,
      STUDYFLOW_GOOGLE_DRIVE_UPLOAD_BASE_URL: `${gBase}/upload/drive`,
    },
  });

  const { authUrl: reconnectAuthUrl } = await client.startOAuth();
  const reParsed = new URL(reconnectAuthUrl);
  const reCode = `c-${codeSeq++}`;
  authCodes.set(reCode, {
    challenge: reParsed.searchParams.get('code_challenge') ?? '',
    nonce: reParsed.searchParams.get('nonce') ?? '',
  });
  const reCbRes = await cookieFetch(
    `${reParsed.searchParams.get('redirect_uri')}?code=${reCode}&state=${reParsed.searchParams.get('state')}`,
  );
  assert.equal(reCbRes.status, 200);

  // Start sync from blank disconnected client ledger (client passes existingCalendarId: null).
  const blankLedger = createDefaultCalendarSyncLedger('UTC');
  const reconnectSyncRes = await executeCalendarSync({
    transport: calAdapter,
    ledger: blankLedger,
    projected: projection.events,
    excludedCounts: projection.excludedCounts,
    timeZone: projection.timeZone,
  });
  assert.equal(reconnectSyncRes.ok, true);
  assert.equal(reconnectSyncRes.ledger.calendarId, syncRes.ledger.calendarId);
  assert.equal(calendars.size, 1);
  assert.equal(
    googleCalls.filter((c) => c.method === 'POST' && c.path === '/cal/calendars').length,
    1,
  );
  assert.equal(googleCalls.some((c) => c.path.includes('calendarList')), false);

  // Check Drive space constant used matches appDataFolder
  assert.equal(GOOGLE_DRIVE_APPDATA_SPACE, 'appDataFolder');
});
