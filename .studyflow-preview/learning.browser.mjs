// Run against the browser copy only. Each test gets disposable IndexedDB storage.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'http://localhost:' + (process.env.PREVIEW_PORT || '5173');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => { await browser?.close(); });

async function open(t, hash) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/#' + hash, { timeout: 60000 });
  await page.locator('main').waitFor({ timeout: 30000 });
  return page;
}

const button = (p, name) => p.getByRole('button', { name, exact: true });
const tab = (p, name) => p.getByRole('tab', { name, exact: true });
const checkWidth = async p => assert.equal(
  await p.locator('main').evaluate(el => el.scrollWidth - el.clientWidth), 0, p.url());

test('Learning hashes support cold links, changes and Back', async t => {
  const p = await open(t, 'subjects');
  await button(p, 'Chemistry').waitFor();
  for (const [route, title] of [['notes', 'Notes'], ['flashcards', 'Flashcards'], ['practice', 'Practice'], ['exams', 'Exam']]) {
    await p.goto(origin + '/#' + route);
    await p.locator('main h1').filter({ hasText: title }).waitFor();
  }
  await p.goBack();
  await p.locator('main h1').filter({ hasText: 'Practice' }).waitFor();
});

test('Subjects preserve keyboard controls, filtering, units, topics and progress', async t => {
  const p = await open(t, 'subjects');
  await tab(p, 'List').click();
  await button(p, 'Edit Chemistry').press('Enter');
  await p.getByLabel('Current Grade').fill('B');
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(await button(p, 'Edit Chemistry').evaluate(el => document.activeElement === el));
  await tab(p, 'Grid').click();
  await button(p, 'Actions for Chemistry').click();
  await p.getByRole('menuitem', { name: 'Archive' }).click();
  await tab(p, 'Archived (1)').click();
  await button(p, 'Actions for Chemistry').click();
  await p.getByRole('menuitem', { name: 'Restore' }).click();
  await tab(p, 'Active (3)').click();
  await button(p, 'Chemistry').click();
  await button(p, 'Import Syllabus').click();
  await p.getByRole('dialog').waitFor();
  await p.keyboard.press('Escape');
  await button(p, 'Add Unit').click();
  await p.getByLabel('Unit title').fill('Test unit');
  await p.getByLabel('Unit title').press('Enter');
  await button(p, 'Unit actions for Test unit').waitFor();
  await button(p, 'Add Chapter').click();
  const unit = p.getByLabel('Chapter unit');
  await unit.selectOption(await unit.locator('option').filter({ hasText: 'Test unit' }).getAttribute('value'));
  await p.getByLabel('Chapter Title').fill('පරීක්ෂණ Test chapter');
  await p.getByLabel('Chapter Title').press('Enter');
  await button(p, 'පරීක්ෂණ Test chapter').click();
  await p.getByLabel('New topic title').fill('Test topic');
  await p.getByLabel('Topic difficulty').selectOption('hard');
  await p.getByLabel('New topic title').press('Enter');
  await p.getByRole('checkbox', { name: 'Toggle completion for Test topic' }).check();
  await button(p, 'Set confidence 4 of 5 for Test topic').click();
  assert.equal(await p.getByRole('progressbar', { name: 'Chapter completion' }).getAttribute('aria-valuenow'), '100');
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
  await p.reload();
  await button(p, 'Chemistry').click();
  await button(p, 'පරීක්ෂණ Test chapter').click();
  assert.equal(await button(p, 'Set confidence 4 of 5 for Test topic').getAttribute('aria-pressed'), 'true');
  await button(p, '+ Create Note').click();
  await p.getByLabel('Note title', { exact: true }).waitFor();
  assert.equal(await p.getByLabel('Note title', { exact: true }).inputValue(), 'පරීක්ෂණ Test chapter');
});
