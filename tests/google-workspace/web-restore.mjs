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
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', err=>console.log('BROWSER_ERROR', err.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.fallback() : route.abort('blockedbyclient'));
  // Run the real AuthProvider and replace its Firebase dependencies only.
  await page.route('**/src/firebase/AuthContext.tsx*', async (route) => {
    const response = await route.fetch();
    const source = (await response.text())
      .replace(/\/node_modules\/\.vite\/deps\/firebase_auth\.js\?[^"]+/, '/__fixture/auth.mjs')
      .replace(/\/node_modules\/\.vite\/deps\/firebase_firestore\.js\?[^"]+/, '/__fixture/firestore.mjs')
      .replace('/src/firebase/config.ts', '/__fixture/config.mjs');
    assert.match(source, /\/__fixture\/auth\.mjs/);
    await route.fulfill({ response, body: source });
  });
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
  await page.route('**/__fixture/*.mjs', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: fixtureModules[new URL(route.request().url()).pathname.split('/').at(-1)],
  }));
  let writes = 0;
  await page.route('**/api/integrations/google/**', route=>{
    const {pathname}=new URL(route.request().url());
    const response=pathname.split('/').at(-1);
    if (response==='status') return route.fulfill({json:{enabled:true,connected:true,accountSub:sub,grantedScopes:['https://www.googleapis.com/auth/calendar.app.created','https://www.googleapis.com/auth/drive.appdata'],calendarBinding:null}});
    if (response==='versions') return route.fulfill({json:{versions:[{id:file,driveFileId:file,fileName:saved.fileName,createdAt:saved.envelope.createdAt,byteLength:saved.byteLength,stats:saved.envelope.stats,appProperties:saved.appProperties,payloadSha256:saved.envelope.payloadSha256}]}});
    if (response==='download') return route.fulfill({json:{driveFileId:file,content:saved.serialized,byteLength:saved.byteLength}});
    writes++;
    return route.fulfill({status:500,json:{message:'Unexpected fixture write'}});
  });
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
  async function settings() {
    await page.getByRole('button',{name:'Settings',exact:true}).first().click();
    await page.getByRole('button',{name:'Data & Backup',exact:true}).click();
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
  assert.equal(writes,0);
  console.log('Restore survives reload; cancel, local edit, write errors, newer tab revision, account isolation and zero provider writes verified.');
} catch(e) {
  for (const page of browser.contexts().flatMap(c=>c.pages())) console.log((await page.locator('body').innerText().catch(()=>'' )).slice(-3000));
  throw e;
} finally {
  await browser.close();
}
