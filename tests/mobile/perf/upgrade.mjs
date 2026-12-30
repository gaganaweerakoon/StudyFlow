// Serve two local Android web builds at one origin, without an external server.
// Only this disposable profile is reused across the simulated app updates.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { populate, probe, validate } from './recovery.mjs';
const origin = 'https://studyflow.invalid';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
assert.ok(process.argv[2], 'Pass the old checkout’s android/build/web directory');
const base = resolve(process.argv[2]);
const candidate = resolve('android/build/web');
assert.notEqual(base, candidate);
const profile = await mkdtemp('android/build/upgrade-');
let context;
async function start(directory, interrupt = false) {
  // A restored tab could migrate the database before the fault hook runs.
  if (context) {
    for (const page of context.pages()) await page.goto('about:blank');
    await context.close();
  }
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    viewport: { width: 360, height: 740 }, serviceWorkers: 'block',
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const path = resolve(directory, url.pathname.slice(1) || 'index.html');
    if (url.origin !== origin || !path.startsWith(directory + sep) || url.pathname === '/favicon.ico')
      return route.abort();
    return route.fulfill({ path });
  });
  const page = await context.newPage();
  await page.addInitScript(fail => {
    window.StudyFlowLan = { request(id) {
      dispatchEvent(new CustomEvent('studyflow-workspace', { detail: { id } }));
    } };
    if (!fail) return;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'revision') {
        window.interrupted = true;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  }, interrupt);
  await page.goto(origin);
  return page;
}
function metadata() {
  return new Promise((ok, fail) => {
    const open = indexedDB.open('studyflow-standalone');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('phone');
      const store = tx.objectStore('phone');
      const data = store.get('data'), revision = store.get('revision'), journal = store.get('sync-v2');
      const parts = store.count(IDBKeyRange.bound('part:', 'part;', false, true));
      tx.onabort = () => { open.result.close(); fail(tx.error); };
      tx.oncomplete = () => {
        open.result.close();
        ok({ format: data.result.format ?? 1, revision: revision.result,
          journal: journal.result, parts: parts.result });
      };
    };
  });
}
try {
  let page = await start(base);
  await page.waitForSelector('#intro');
  await page.evaluate(populate);
  const expected = await page.evaluate(probe);
  validate(expected);
  const before = await page.evaluate(metadata);
  assert.equal(before.format, 1);
  assert.equal(before.parts, 0);
  page = await start(candidate, true);
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).waitFor();
  assert.equal(await page.evaluate(() => window.interrupted), true);
  assert.deepEqual(await page.evaluate(metadata), before);
  page = await start(base);
  await page.waitForSelector('main[data-page=Today] button');
  assert.deepEqual(await page.evaluate(probe), expected);
  assert.deepEqual(await page.evaluate(metadata), before);
  console.log('Interrupted upgrade rolled back. Original app reopened the confirmed profile.');
  for (let i = 0; i < 2; i++) {
    page = await start(candidate);
    await page.waitForSelector('main[data-page=Today] button');
    assert.deepEqual(await page.evaluate(probe), expected);
    const after = await page.evaluate(metadata);
    assert.equal(after.format, 2);
    assert.ok(after.parts > 0);
    assert.equal(after.revision, before.revision + 1);
    assert.deepEqual(after.journal, before.journal);
  }
  console.log('Upgrade and restart preserved task, timer, onboarding, draft, attachment and journal.');
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
