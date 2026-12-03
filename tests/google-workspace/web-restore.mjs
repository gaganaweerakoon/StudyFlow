// Run against the ordinary Express development server with a test-only Playwright installation.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serializeWorkspaceBackup } from '../../src/integrations/googleDrive/serializer.ts';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const base = process.env.STUDYFLOW_TEST_URL || 'http://127.0.0.1:4182';
const sub = 'synthetic-google-sub';
const file = 'synthetic-drive-version';
const title = 'Synthetic Drive note survives reload';
const note = {id:'note-restored',title,content:'Recovered note body',folderId:'notes', tags:[],updatedAt:'2026-06-22'};
const saved = serializeWorkspaceBackup({
  accountSub:sub,
  workspace:{
    theme:'light',accentColor:'#4F46E5',density:'compact',dashboardWidgets:[],
    subjects:[],tasks:[],sessions:[],goals:[],folders:[{id:'notes',name:'Notes'}],
    notes:[note],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],challenges:[],
    xpPoints:0,notifications:[],preferences:{name:'Student',email:'',major:'',dailyGoalHours:1,weeklyGoalHours:5},
  },
});
const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', err=>console.log('BROWSER_ERROR', err.message));
  const allowLoopback = route => new URL(route.request().url()).origin === base ? route.fallback() : route.abort('blockedbyclient');
  // Run the real AuthProvider and replace its Firebase dependencies only.
  const serveAuthModule = async (route) => {
    const response = await route.fetch();
    const source = (await response.text())
      .replace(/\/node_modules\/\.vite\/deps\/firebase_auth\.js\?[^"]+/, '/__fixture/auth.mjs')
      .replace(/\/node_modules\/\.vite\/deps\/firebase_firestore\.js\?[^"]+/, '/__fixture/firestore.mjs')
      .replace('/src/firebase/config.ts', '/__fixture/config.mjs');
    assert.match(source, /\/__fixture\/auth\.mjs/);
    await route.fulfill({ response, body: source });
  };
  const fixtureModules = {
    'auth.mjs': `
      export function onAuthStateChanged(auth, callback) {
        const change = () => {
          const uid = sessionStorage.getItem('fixture-uid') || 'synthetic-firebase-a';
          auth.currentUser = { uid, emailVerified: true, displayName: 'Synthetic Student',
            email: 'synthetic@example.invalid', getIdToken: async () => 'fixture-token' };
          callback(auth.currentUser);
        };
        queueMicrotask(change);
        window.addEventListener('fixture-auth-change', change);
        return () => window.removeEventListener('fixture-auth-change', change);
      }
      export async function signInWithPopup() { throw new Error('Fixture has no live sign-in'); }
      export async function signOut() {}
    `,
    'firestore.mjs': `
      export const doc = () => ({});
      export async function getDoc() { throw Object.assign(new Error('Simulated profile offline'), {code: 'unavailable'}); }
      export const serverTimestamp = () => 0;
      export async function setDoc() { throw new Error('Unexpected Firebase write'); }
      export async function updateDoc() { throw new Error('Unexpected Firebase write'); }
    `,
    'config.mjs': `
      export const auth = { currentUser: null };
      export const db = {};
      export const googleProvider = {};
      export const OperationType = {};
      export const isFirestoreOfflineError = (err) => err.code === 'unavailable';
      export function handleFirestoreError(err) { throw err; }
    `,
  };
  const serveFixtureModule = (route) => route.fulfill({
    contentType: 'application/javascript',
    body: fixtureModules[new URL(route.request().url()).pathname.split('/').at(-1)],
  });
  let writes = 0;
  let googleAccount = sub;
  let connected = true;
  let disconnectRequests = 0;
  let failCalendarLedger = false;
  const calendarIds = new Map();
  const calendarEnsures = [];
  const ownedCalendarEvents = new Map();
  let calendarDeleteCalls = 0;
  const calendarIdFor = account => 'calendar-' + account + '@group.calendar.google.com';
  const serveGoogleFixture = async route => {
    const {pathname}=new URL(route.request().url());
    const response=pathname.split('/').at(-1);
    const owned = ownedCalendarEvents.get(googleAccount) ?? new Set();
    if (response === 'status') {
      const calendarId = calendarIds.get(googleAccount);
      return route.fulfill({ json: {
        enabled: true,
        connected,
        accountSub: connected ? googleAccount : null,
        grantedScopes: ['https://www.googleapis.com/auth/calendar.app.created','https://www.googleapis.com/auth/drive.appdata'],
        calendarBinding: connected && calendarId
          ? { calendarId, summary: 'StudyFlow', timeZone: 'UTC', ownedEventCount: owned.size }
          : null,
      }});
    }
    if (response === 'disconnect') {
      disconnectRequests++;
      connected = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname.endsWith('/calendar/cancel')) {
      calendarDeleteCalls++;
      owned.delete(route.request().postDataJSON().eventId);
      return route.fulfill({ json: { status: 'deleted', ownedEventCount: owned.size } });
    }
    if (response === 'ensure') {
      const body = route.request().postDataJSON();
      assert.equal(body.accountSub, googleAccount);
      calendarEnsures.push({account: googleAccount, existing: body.existingCalendarId});
      const created = !calendarIds.has(googleAccount);
      const calendarId = calendarIdFor(googleAccount);
      calendarIds.set(googleAccount, calendarId);
      if (failCalendarLedger) await page.evaluate(() => { window.failWorkspaceWrite = true; });
      return route.fulfill({ json: { calendarId, created, recreatedFromDeleted: false, ownedEventIds: [...owned] } });
    }
    if (response==='versions') return route.fulfill({json:{versions:[{id:file,driveFileId:file,backupId:saved.envelope.backupId,fileName:saved.fileName,createdAt:saved.envelope.createdAt,byteLength:saved.byteLength,stats:saved.envelope.stats,appProperties:saved.appProperties,payloadSha256:saved.envelope.payloadSha256}]}});
    if (response==='download') return route.fulfill({json:{driveFileId:file,content:saved.serialized,byteLength:saved.byteLength}});
    writes++;
    return route.fulfill({status:500,json:{message:'Unexpected fixture write'}});
  };
  async function configureFixtures(browserContext) {
    await browserContext.route('**/*', allowLoopback);
    await browserContext.route('**/src/firebase/AuthContext.tsx*', serveAuthModule);
    await browserContext.route('**/__fixture/*.mjs', serveFixtureModule);
    await browserContext.route('**/api/integrations/google/**', serveGoogleFixture);
  }
  await configureFixtures(context);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'account-workspaces' && window.failWorkspaceWrite) {
        throw new DOMException('Synthetic write failure', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await page.goto(base);
  async function settings(tab = page) {
    await tab.getByRole('button',{name:'Settings',exact:true}).first().click();
    await tab.getByRole('button',{name:'Data & Backup',exact:true}).click();
  }
  async function preview() {
    await page.getByRole('button',{name:'Restore',exact:true}).click();
    await page.getByRole('button',{name:'Preview restore',exact:true}).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button',{name:'Confirm restore',exact:true}).waitFor();
    if (await dialog.getByRole('checkbox').count()) await dialog.getByRole('checkbox').check();
    return dialog;
  }
  async function notes() { await page.getByRole('button',{name:'Notes',exact:true}).first().click(); }
  await settings();
  let dialog = await preview();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByText('Restore cancelled — no local changes made',{exact:true}).waitFor();
  await notes();
  assert.equal(await page.getByText(title,{exact:true}).count(),0);
  await settings();
  dialog = await preview();
  await dialog.getByRole('button',{name:'Confirm restore',exact:true}).click();
  await page.getByText('Workspace restored from backup',{exact:true}).waitFor();
  await page.reload();
  await notes();
  await page.getByText(title,{exact:true}).first().waitFor();

  const edited = 'Synthetic ordinary note edit';
  await page.getByRole('textbox',{name:'Note title',exact:true}).fill(edited);
  await page.waitForFunction(async (value) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('studyflow-browser-workspaces',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-firebase-a');
        request.onsuccess = () => resolve(request.result?.data?.notes?.[0]?.title === value);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  }, edited);
  await page.reload();
  await notes();
  await page.getByText(edited,{exact:true}).first().waitFor();

  await page.evaluate(() => { window.failWorkspaceWrite = true; });
  await page.getByRole('textbox',{name:'Note title',exact:true}).fill('Synthetic unsaved ordinary edit');
  await page.getByText(/could not save workspace changes/i).waitFor();
  await page.reload();
  await notes();
  await page.getByText(edited,{exact:true}).first().waitFor();

  await settings();
  dialog = await preview();
  await page.evaluate(() => { window.failWorkspaceWrite = true; });
  await dialog.getByRole('button',{name:'Confirm restore',exact:true}).click();
  await dialog.getByRole('alert').getByText('Could not complete the Drive request. Try again.').waitFor();
  assert.equal(await page.getByText('Workspace restored from backup',{exact:true}).count(),0);
  await page.reload();
  await notes();
  await page.getByText(edited,{exact:true}).first().waitFor();

  await settings();
  dialog = await preview();
  const otherTabEdit = 'Synthetic newer revision from another tab';
  await page.evaluate(async (title) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('studyflow-browser-workspaces', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('account-workspaces', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        const store = transaction.objectStore('account-workspaces');
        const request = store.get('synthetic-firebase-a');
        request.onsuccess = () => {
          const snapshot = request.result;
          snapshot.data.notes[0].title = title;
          store.put({ ...snapshot, revision: snapshot.revision + 1 }, 'synthetic-firebase-a');
        };
      });
    } finally { db.close(); }
  }, otherTabEdit);
  await dialog.getByRole('button',{name:'Confirm restore',exact:true}).click();
  await dialog.getByRole('alert').getByText('Could not complete the Drive request. Try again.').waitFor();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  const calendarCard = page.getByRole('region',{name:'Google Calendar Sync'});
  const driveCard = page.getByRole('region',{name:'Google Drive Backup'});
  await calendarCard.getByRole('button',{name:'Sync',exact:true}).click();
  await calendarCard.getByRole('alert').getByText(/changed in another tab/).waitFor();
  await driveCard.getByRole('button',{name:'Back up',exact:true}).click();
  await driveCard.getByRole('alert').getByText(/changed in another tab/).waitFor();
  assert.equal(calendarEnsures.length, 0);
  assert.equal(writes, 0);
  await page.reload();
  await notes();
  await page.getByText(otherTabEdit,{exact:true}).first().waitFor();

  await page.evaluate(() => {
    sessionStorage.setItem('fixture-uid','synthetic-firebase-b');
    window.dispatchEvent(new Event('fixture-auth-change'));
  });
  await notes();
  await page.getByRole('button',{name:'Create new note'}).waitFor();
  assert.equal(await page.getByText(otherTabEdit,{exact:true}).count(),0);
  await page.evaluate(() => {
    sessionStorage.removeItem('fixture-uid');
    window.dispatchEvent(new Event('fixture-auth-change'));
  });
  await notes();
  await page.getByText(otherTabEdit,{exact:true}).first().waitFor();
  assert.equal(writes, 0);

  await settings();
  failCalendarLedger = true;
  await calendarCard.getByRole('button',{name:'Sync',exact:true}).click();
  await calendarCard.getByRole('alert').getByText(/Google Calendar was updated, but StudyFlow could not save/).waitFor();
  assert.equal(await page.getByText('Calendar synced',{exact:true}).count(),0);
  failCalendarLedger = false;
  await page.evaluate(() => { window.failWorkspaceWrite = false; });
  await calendarCard.getByRole('button',{name:'Retry sync',exact:true}).click();
  await calendarCard.getByRole('status').getByText('Synced',{exact:true}).waitFor();
  assert.equal(calendarIds.size,1);

  async function disconnectAndReconnect(nextAccount) {
    // The real disconnect button is exercised here. The fake provider supplies the
    // next successful sign-in; the separate server tests exercise OAuth itself.
    const before = calendarEnsures.length;
    await page.getByRole('button',{name:'Disconnect Google',exact:true}).click();
    await page.getByRole('button',{name:'Connect Google',exact:true}).waitFor();
    googleAccount = nextAccount;
    connected = true;
    await page.reload();
    await settings();
    await page.getByRole('button',{name:'Disconnect Google',exact:true}).waitFor();
    assert.equal(calendarEnsures.length,before);
  }

  const secondGoogleAccount = 'synthetic-google-second';
  await disconnectAndReconnect(secondGoogleAccount);
  await calendarCard.getByRole('button',{name:'Sync',exact:true}).click();
  await calendarCard.getByRole('status').getByText('Synced',{exact:true}).waitFor();
  assert.deepEqual(calendarEnsures.at(-1),{account:secondGoogleAccount,existing:null});
  await disconnectAndReconnect(sub);
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/calendar/ensure')),
    calendarCard.getByRole('button',{name:'Sync',exact:true}).click(),
  ]);
  await calendarCard.getByRole('status').getByText('Synced',{exact:true}).waitFor();
  assert.deepEqual(calendarEnsures.at(-1),{account:sub,existing:calendarIdFor(sub)});
  assert.equal(calendarIds.size,2);
  assert.equal(writes,0);
  const second = await context.newPage();
  second.setDefaultTimeout(10000);
  await second.goto(base);
  await settings(second);

  async function pauseWorkspaceWriter() {
    await second.evaluate(() => new Promise(resolve => {
      void navigator.locks.request('studyflow-browser-workspaces:synthetic-firebase-a', () =>
        new Promise(release => {
          window.releaseWorkspaceWriter = release;
          resolve();
        }));
    }));
  }
  async function startRestoreWhileWriterIsPaused() {
    const pending = await preview();
    await pauseWorkspaceWriter();
    await pending.getByRole('button',{name:'Confirm restore',exact:true}).click();
    await page.waitForFunction(async () => {
      const state = await navigator.locks.query();
      return state.held.some(lock => lock.name === 'studyflow-google-workspace-connection') &&
        state.pending.some(lock => lock.name === 'studyflow-browser-workspaces:synthetic-firebase-a');
    });
    return pending;
  }

  // Simulate an external connection change after the first OAuth check, while the
  // local transaction is queued. The final server check must reject and leave the note alone.
  dialog = await startRestoreWhileWriterIsPaused();
  googleAccount = secondGoogleAccount;
  await second.evaluate(() => window.releaseWorkspaceWriter());
  await dialog.getByRole('alert').getByText(/Connected account does not match/).waitFor();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await notes();
  await page.getByText(otherTabEdit,{exact:true}).first().waitFor();
  googleAccount = sub;
  await page.reload();
  await settings();

  // An actual disconnect in a second page must wait for the first page's restore lock.
  await startRestoreWhileWriterIsPaused();
  const disconnectBeforeRestore = disconnectRequests;
  await second.getByRole('button',{name:'Disconnect Google',exact:true}).click();
  await second.waitForFunction(async () =>
    (await navigator.locks.query()).pending.some(lock => lock.name === 'studyflow-google-workspace-connection'));
  assert.equal(disconnectRequests, disconnectBeforeRestore);
  await second.evaluate(() => window.releaseWorkspaceWriter());
  await page.getByText('Workspace restored from backup',{exact:true}).waitFor();
  await second.getByRole('button',{name:'Connect Google',exact:true}).waitFor();
  assert.equal(disconnectRequests, disconnectBeforeRestore + 1);
  await page.reload();
  await notes();
  await page.getByText(title,{exact:true}).first().waitFor();
  await second.close();
  // A distinct browser profile still signs into the same Firebase workspace and
  // Google account, but has no schedule or ledger in its fresh browser storage.
  const remoteId = 'settledlesson001';
  ownedCalendarEvents.set(sub, new Set([remoteId]));
  connected = true;
  const freshContext = await browser.newContext();
  await configureFixtures(freshContext);
  const freshPage = await freshContext.newPage();
  freshPage.setDefaultTimeout(10000);
  await freshPage.goto(base);
  await settings(freshPage);
  const freshCalendar = freshPage.getByRole('region',{name:'Google Calendar Sync'});
  await freshCalendar.getByRole('status').getByText('Out of sync',{exact:true}).waitFor();
  await freshCalendar.getByRole('button',{name:'Sync',exact:true}).click();
  await freshCalendar.getByRole('status').getByText('Calendar needs review',{exact:true}).waitFor();
  assert.equal(await freshPage.getByText('Calendar synced',{exact:true}).count(),0);
  assert.equal(calendarDeleteCalls,0);
  assert.deepEqual([...ownedCalendarEvents.get(sub)],[remoteId]);
  await freshContext.close();
  console.log('Restore, failed writes, stale-tab fencing, Google-account ledger selection, dedupe, partial Calendar success, pending account changes, two-page connection locks, and zero deletions from a fresh profile verified.');
} catch(e) {
  for (const page of browser.contexts().flatMap(c=>c.pages())) console.log((await page.locator('body').innerText().catch(()=>'' )).slice(-3000));
  throw e;
} finally {
  await browser.close();
}
