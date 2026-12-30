import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { populate, probe, validate } from './recovery.mjs';
import { firstNavigation, summary } from './launch.mjs';
import { origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const profile = await mkdtemp('android/build/recovery-');
let context;
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium', viewport: { width: 360, height: 740 },
  });
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(() => {
    window.StudyFlowLan = { request(id) {
      dispatchEvent(new CustomEvent('studyflow-workspace', { detail: { id } }));
    } };
    window.StudyFlowAlarms = { status: () => '{}', replace: raw => { window.schedule = raw; return 0; } };
  });
  return open();
}
async function open() {
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForSelector('#intro, main[data-page=Today] button');
  return page;
}
try {
  let page = await launch();
  await page.getByRole('button', { name: 'Continue without pairing' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForSelector('main[data-page=Today] button');
  const first = await page.evaluate(firstNavigation);
  assert.ok(first.tasks > 0 && first.notes > 0);
  assert.deepEqual(summary([4, 1, 3, 2]), { n: 4, median: 2.5, p95: 4 });
  await page.evaluate(populate, false);
  const initial = await page.evaluate(probe);
  validate(initial);
  const check = async () => {
    await page.waitForSelector('main[data-page=Today] button');
    await page.waitForFunction(() => window.schedule === '[]');
    assert.deepEqual(await page.evaluate(probe), initial);
  };
  const session = await context.newCDPSession(page);
  const crashed = page.waitForEvent('crash');
  session.send('Page.crash').catch(() => {});
  await crashed;
  await page.close();
  page = await open();
  await check();
  const populated = await page.evaluate(firstNavigation);
  assert.ok(populated.tasks > 0 && populated.notes > 0);
  console.log({ first, populated });
  console.log('Unpaired renderer crash and reopen preserved confirmed state.');
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  async function openNotes() {
    await click('More');
    await page.getByRole('dialog').getByRole('button', { name: 'Notes', exact: true }).click();
  }
  await openNotes();
  await click('Resume draft · Untitled');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'revision') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await page.locator('textarea.writing').fill('uncommitted');
  await page.getByText(/Not saved/).waitFor();
  assert.deepEqual(await page.evaluate(probe), initial);
  await context.close();
  page = await launch();
  await check();
  console.log('Interrupted draft commit showed failure. Persistent restart retained the last confirmed state.');
  await openNotes();
  await click('Resume draft · Untitled');
  page.once('dialog', dialog => dialog.accept());
  await click('Discard draft');
  await page.waitForSelector('main[data-page=Notes]:visible');
  await page.waitForFunction(() => document.querySelector('.phone-save-status')?.textContent === '');
  await page.reload();
  await openNotes();
  await page.getByText('New note', { exact: true }).waitFor();
  assert.equal(await page.getByText(/Resume draft/).count(), 0);
  console.log('Discard survived reload.');
  const blocked = await context.newPage();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Denied', 'SecurityError'); },
    });
  });
  await blocked.goto(origin);
  await blocked.getByRole('alert').getByRole('button', { name: 'Retry' }).waitFor();
  await blocked.close();
  await page.reload();
  await page.waitForSelector('main[data-page=Today] button');
  await click('Tasks');
  const recoveredTask = page.getByLabel('Edit Recovery task', { exact: true });
  await recoveredTask.waitFor();
  assert.equal(await recoveredTask.count(), 1);
  console.log('Denied storage displayed Retry and left records intact.');
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
