// Run against built Android web assets. Each context is a disposable app profile.
// Standard releases keep their origin. Separate packages exchange JSON only.
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { fixture, origin } from './perf/fixture.mjs';
import readPhone from './perf/read-phone.cjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const candidate = resolve('android/build/web');
const [previous, ...imports] = process.argv.slice(2).map(path => resolve(path));
assert.ok(previous && imports.length, 'Pass standard web output followed by one or more JSON sources');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });

async function load(page, directory) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const path = resolve(directory, url.pathname.slice(1) || 'index.html');
    if (url.origin !== origin || !path.startsWith(directory + sep) || url.pathname === '/favicon.ico')
      return route.abort();
    return route.fulfill({ path });
  });
  await page.goto(origin);
  await page.getByRole('navigation').first().waitFor();
  if (directory === candidate) assert.equal(await page.title(), 'StudyFlow');
}

async function reopen(page) {
  const context = page.context();
  await page.close();
  const next = await context.newPage();
  next.setDefaultTimeout(15000);
  await load(next, candidate);
  return next;
}

async function profile(directory, count) {
  const page = await fixture(browser, count, 1, true);
  await page.evaluate(async () => {
    localStorage.setItem('phone.welcome', '1');
    await new Promise((ok, fail) => {
      const open = indexedDB.open('studyflow-standalone');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('phone', 'readwrite');
        const store = tx.objectStore('phone');
        const read = store.get('data');
        read.onsuccess = () => {
          const data = read.result;
          data.preferences = { name: 'සිංහල', automatic: false };
          data.timer = { id: 'timer', title: 'Study', subject: 'course', task: 't0',
            start: 1000, since: 2000, spent: 1000, target: 60000, mode: 'paused' };
          data.notes[0].assets[0].file = new Blob(['StudyFlow • ' + data.tasks.length], { type: 'text/plain' });
          store.put(data, 'data');
          store.put(true, 'onboarded');
        };
        tx.onabort = () => fail(tx.error);
        tx.oncomplete = () => { open.result.close(); ok(); };
      };
    });
  });
  await load(page, directory);
  return page;
}

async function snapshot(page) {
  const data = await page.evaluate(readPhone);
  const file = await page.evaluate('(' + readPhone + ')().then(d => d.notes[0].assets[0].file.text())');
  const journal = await page.evaluate(readPhone, 'sync-v2');
  assert.equal(file, 'StudyFlow • ' + data.tasks.length);
  assert.equal(data.timer.spent, 1000);
  assert.ok(data.draft.body && data.cards.length && data.logs.length && journal.phone);
  // JSON backups omit absent optional fields. Compare every defined field,
  // with Blob contents checked separately above.
  return { data: JSON.parse(JSON.stringify(data)), file, journal };
}

const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
async function settings(page) {
  await click(page, 'More');
  await click(page.getByRole('dialog'), 'Settings');
  const legacy = page.getByLabel('Settings section');
  if (await legacy.count()) await legacy.selectOption({ label: 'Data & Backup' });
  else await click(page, 'Data & Backup');
}

try {
  {
    let page = await profile(previous, 8);
    const before = await snapshot(page);
    page = await reopen(page);
    assert.deepEqual(await snapshot(page), before);
    page = await reopen(page);
    assert.deepEqual(await snapshot(page), before);
    await page.context().close();
    console.log('Preserved standard app data, attachment bytes and sync journal across two opens', previous);
  }

  for (const otherPackage of imports) {
    const source = await profile(otherPackage, 5);
    const expected = await snapshot(source);
    await settings(source);
    await source.evaluate(() => { window.PhoneFiles = { exportBackup: json => { window.exported = json; } }; });
    await click(source, 'Export backup');
    const buffer = Buffer.from(await (await source.waitForFunction(() => window.exported)).jsonValue());
    let target = await profile(candidate, 2);
    const original = await snapshot(target);
    await settings(target);
    const choose = () => target.locator('input[accept*=".json"]').setInputFiles({
      name: 'phone.json', mimeType: 'application/json', buffer,
    });
    await choose();
    await click(target, 'Cancel');
    assert.deepEqual(await snapshot(target), original);
    await choose();
    await click(target, 'Replace local data');
    await click(target, 'Replace');
    await target.locator('main[data-page=Today]:visible').waitFor();
    target = await reopen(target);
    const after = await snapshot(target);
    assert.deepEqual(after.data, expected.data);
    assert.equal(after.journal.phone, original.journal.phone);
    assert.notEqual(after.journal.phone, expected.journal.phone);
    assert.deepEqual(await snapshot(source), expected);
    await settings(target);
    await target.getByText(/^Restore backup \([1-9]/).click();
    await target.locator('details[open] button').first().click();
    await click(target, 'Replace local data');
    await click(target, 'Replace');
    await target.locator('main[data-page=Today]:visible').waitFor();
    target = await reopen(target);
    assert.deepEqual((await snapshot(target)).data, original.data);
    console.log('Verified portable import, cancellation, identity isolation and undo using the safety copy', otherPackage);
    await source.context().close();
    await target.context().close();
  }
} finally {
  await browser.close();
}
