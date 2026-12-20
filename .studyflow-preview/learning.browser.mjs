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
  await button(p, 'Add exam for Physics').click();
  assert.match(await p.locator('#learning-exSubject option:checked').innerText(), /Physics/);
  await p.keyboard.press('Escape');
  await tab(p, 'List').click();
  const menu = button(p, 'Actions for Chemistry');
  await p.locator('.subject-date b').first().waitFor();
  assert.ok((await p.locator('.subject-date b').first().innerText()).length);
  await menu.press('Enter');
  await p.getByRole('menuitem', { name: 'Delete' }).click();
  await p.getByRole('alertdialog').waitFor();
  await button(p, 'Cancel').click();
  await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Actions for Chemistry');
  await menu.press('Enter');
  await p.getByRole('menuitem', { name: 'Edit' }).press('Enter');
  await p.getByLabel('Current Grade').fill('B');
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(await menu.evaluate(el => document.activeElement === el));
  await tab(p, 'Grid').click();
  const actions = button(p, 'Actions for Chemistry');
  for (const name of ['Edit', 'Delete']) {
    await actions.press('Enter');
    await p.getByRole('menuitem', { name }).press('Enter');
    const dialog = p.getByRole(name === 'Edit' ? 'dialog' : 'alertdialog');
    await dialog.waitFor();
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await p.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Actions for Chemistry');
    assert.ok(await actions.evaluate(el => document.activeElement === el));
  }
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
  await p.locator('.lesson-topic .rating button').nth(3).click();
  assert.equal(await p.getByRole('progressbar', { name: 'Chapter completion' }).getAttribute('aria-valuenow'), '100');
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
  await p.reload();
  await button(p, 'Chemistry').click();
  await button(p, 'පරීක්ෂණ Test chapter').click();
  assert.equal(await p.locator('.lesson-topic .rating button').nth(3).getAttribute('aria-pressed'), 'true');
  await tab(p, 'List').click();
  await p.locator('.chapter-line .lesson-title[aria-expanded=true]').waitFor();
  await button(p, '+ Create Note').click();
  await p.getByLabel('Note title', { exact: true }).waitFor();
  assert.equal(await p.getByLabel('Note title', { exact: true }).inputValue(), 'පරීක්ෂණ Test chapter');
});

test('Subjects compare time ranges, switch progress units and open the next chapter', async t => {
  const p = await open(t, 'subjects');
  const panel = p.getByRole('region', { name: 'Study progress' });
  await panel.waitFor();
  assert.equal(await tab(p, 'All time').getAttribute('aria-selected'), 'true');
  await tab(p, 'All time').press('ArrowRight');
  await panel.getByText('This week', { exact: true }).waitFor();
  await tab(p, 'Monthly').click();
  await panel.getByText('This month').waitFor();
  await tab(p, 'All time').click();
  await panel.getByText('Through today').waitFor();
  await tab(p, 'Chapters').click();
  await panel.getByText(/of 102 chapters completed/).waitFor();
  await tab(p, 'Topics').click();
  await panel.getByText(/of 320 topics completed/).waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
  const first = panel.locator('.resume-row').first();
  const title = await first.locator('.resume-title').innerText();
  await first.click();
  await p.getByRole('progressbar', { name: 'Chapter completion' }).waitFor();
  const expanded = p.locator('.chapter-entry[data-state=open]');
  assert.ok(title.includes(await expanded.locator('.lesson-title strong').innerText()));
  await expanded.locator('.lesson-topics').waitFor();
});

test('Subjects count each study record once, split overnight plans and exclude future days from All time', async t => {
  const p = await open(t, 'subjects');
  const totals = await p.evaluate(async () => {
    const { studySeries } = await import('/src/components/subjects/studySeries.ts');
    const today = new Date(2026, 0, 1, 12);
    const plan = { id: 'block', date: '2025-12-31', startHour: 23, durationHours: 2 };
    const log = { id: 'focus', completedAt: '2025-12-31', durationMinutes: 45 };
    const blocks = [plan, plan, { ...plan, id: 'future', date: '2026-01-02' },
      { ...plan, id: 'break', blockType: 'break' }];
    const history = [log, log, { ...log, id: 'future', completedAt: '2026-01-02' }];
    return studySeries('all', blocks, history, today).map(row => [row.planned, row.actual]);
  });
  assert.deepEqual(totals, [[1, 0.75], [1, 0]]);
});

test('Subjects group chapters by unit and keep filters across grid and list', async t => {
  const p = await open(t, 'subjects');
  await tab(p, 'Chapters (102)').click();
  const library = p.getByRole('region', { name: 'Chapter library' });
  assert.equal(await library.locator('.chapter-course').count(), 3);
  await library.getByRole('button', { name: /^Physics 25/ }).click();
  assert.equal(await library.locator('.lesson-card').count(), 25);
  await tab(p, 'Active (25)').waitFor();
  await button(p, 'Collapse all').click();
  await tab(p, 'List').click();
  assert.equal(await library.locator('.chapter-line').count(), 0);
  await button(p, 'Expand all').click();
  assert.equal(await library.locator('.chapter-line').count(), 25);
  await library.getByRole('button', { name: /^Add chapter to / }).first().click();
  assert.match(await p.locator('#learning-newChapterSubjectId option:checked').innerText(), /Physics/);
  await p.keyboard.press('Escape');
  const search = p.getByLabel('Search chapters', { exact: true });
  await search.fill('zzzz-no-matches');
  await button(p, 'Clear search').click();
  await tab(p, 'Archived (0)').click();
  await p.getByText('No archived chapters', {exact:true}).waitFor();
  await tab(p, 'Active (25)').click();
  await p.setViewportSize({width: 350, height: 815});
  await checkWidth(p);
  const entry = library.locator('.chapter-entry').first();
  await entry.locator('.lesson-title').press('Enter');
  const topic = entry.getByRole('checkbox').first();
  const checked = await topic.isChecked();
  await topic.click();
  assert.equal(await topic.isChecked(), !checked);
  await entry.locator('.lesson-rating button').nth(3).click();
  await button(p, 'Apply').click();
  await tab(p, 'Grid').click();
  assert.equal(await entry.locator('.lesson-rating [data-lit=true]').count(), 4);
  await entry.locator('.lesson-title').click();
  await entry.locator('.lesson-title').click();
  assert.equal(await entry.locator('.lesson-title').getAttribute('aria-expanded'), 'true');
  await p.getByRole('progressbar', {name:'Chapter completion'}).waitFor();
});

test('Notes retain edits across switching and reload, math preview, ribbon and drawer actions', async t => {
  const p = await open(t, 'notes');
  await button(p, 'Create new note').click();
  const title = p.getByLabel('Note title', { exact: true });
  const body = p.getByLabel('Note markdown editor');
  const name = 'රසායන විද්‍යාව · Notes review';
  await title.fill(name);
  await body.fill('**Mass** $m = 2$');
  await p.getByText('Laws of motion', { exact: true }).click();
  await p.getByText(name, { exact: true }).click();
  assert.equal(await body.inputValue(), '**Mass** $m = 2$');
  await p.reload();
  await p.getByText(name, { exact: true }).click();
  assert.equal(await body.inputValue(), '**Mass** $m = 2$');
  await tab(p, 'Split').click();
  await p.locator('.katex').first().waitFor();
  await tab(p, 'Read').click();
  await tab(p, 'Edit').click();
  await tab(p, 'Draw').click();
  await button(p, 'Undo stroke').waitFor();
  await tab(p, 'Home').click();
  await button(p, 'Files and PDF').click();
  await p.keyboard.press('Escape');
  await button(p, 'Close files drawer').waitFor({ state: 'hidden' });
  await button(p, 'Delete note').click();
  await button(p, 'Cancel').click();
  await p.setViewportSize({width: 390, height: 844});
  await button(p, 'Properties').click();
  const props = p.getByRole('dialog', { name: 'Note Properties' });
  const rect = await props.boundingBox();
  assert.ok(rect.x >= 0 && rect.x + rect.width <= 390);
  await p.keyboard.press('Escape');
  await checkWidth(p);
});

test('Flashcards import, filter, export, flip and retain the review after reload', async t => {
  const p = await open(t, 'flashcards');
  await tab(p, 'Retention Intelligence').click();
  await tab(p, 'Decks & Review').click();
  await tab(p, 'By Syllabus').click();
  await tab(p, 'All').click();
  await button(p, 'Import flashcards').click();
  await p.getByLabel('New Deck Title').fill('Review sample');
  await p.getByLabel('Flashcard TSV or CSV text').fill('Front\tBack\tHint\nCapital of Japan?\tTokyo\tCity');
  await button(p, 'Approve & Import (1)').click();
  await p.getByLabel('Search decks').fill('Review sample');
  const download = p.waitForEvent('download');
  await button(p, 'StudyFlow TSV').click();
  assert.match((await download).suggestedFilename(), /\.tsv$/);
  await button(p, 'Study Deck').click();
  await button(p, 'Hint').click();
  await p.getByText('Hint: City').waitFor();
  await button(p, 'Flip card to reveal answer').click();
  await button(p, 'Show card front').waitFor();
  await p.getByRole('button', { name: /^Good/ }).click();
  await p.getByText('Revision Complete').waitFor();
  await p.reload();
  await p.getByLabel('Search decks').fill('Review sample');
  await button(p, 'Study Deck').click();
  await button(p, 'Flip card to reveal answer').click();
  await p.getByText(/Current interval: 3d/).waitFor();
  await p.setViewportSize({width: 390, height: 844});
  await checkWidth(p);
});

test('Practice Tests stop at zero and leave submission to the student', async t => {
  const p = await open(t, 'practice');
  await p.clock.install();
  await button(p, 'Start Quiz').first().click();
  await p.clock.runFor(12 * 60 * 1000);
  await p.getByText('Time’s up').waitFor();
  await button(p, 'Submit Test').click();
  await button(p, 'Continue Editing').click();
  assert.equal(await p.getByRole('timer').innerText(), '00:00');
});

test('Practice Tests retain answers on navigation and save one attempt', async t => {
  const p = await open(t, 'practice');
  await button(p, 'Start Quiz').first().click();
  await p.locator('.practice-option').first().click();
  await button(p, 'Next Question').click();
  await button(p, 'Previous').click();
  assert.equal(await p.locator('.practice-option').first().getAttribute('aria-pressed'), 'true');
  await button(p, 'Submit Test').click();
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({state: 'hidden'});
  await button(p, 'Submit Test').click();
  await button(p, 'Confirm & Submit').click();
  await button(p, 'Retake Quiz').waitFor();
  await button(p, 'Back to Practice Tests').click();
  await p.locator(".learning-resource").first().getByRole("button", { name: /^Attempt history/ }).waitFor();
  await p.reload();
  const quiz = p.locator('.learning-resource').first();
  const history = quiz.getByRole('button', {name: /^Attempt history/});
  await history.click();
  assert.equal(await history.innerText(), '1');
  await button(quiz, 'Review').click();
  await button(p, 'Retake Quiz').waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
});

test('Exams keep calendar selection, edit details and update Dashboard after reload', async t => {
  const p = await open(t, 'exams');
  await button(p, 'Add Exam').click();
  const dialog = p.getByRole('dialog');
  await dialog.getByLabel('Exam Title').fill('Revision mock');
  await dialog.getByLabel('Subject').selectOption({ index: 1 });
  const date = await p.locator('.exam-calendar button').nth(2).getAttribute('aria-label');
  await dialog.getByLabel('Exam Date').fill(date.slice(0, 10));
  await dialog.getByLabel('Start time').fill('10:30');
  await dialog.getByLabel('Room / Hall').fill('North');
  await button(dialog, 'Add Exam').click();
  await button(p, date.slice(0, 10) + ', Revision mock').click();
  await button(p, 'Edit exam').click();
  const edit = p.locator('.exam-edit');
  await edit.getByLabel('Room').fill('South');
  await edit.getByLabel('Time').fill('11:45');
  await edit.getByLabel('Date').fill((await p.locator('.exam-calendar button').nth(3).getAttribute('aria-label')).slice(0, 10));
  await button(p, 'Save exam').click();
  await p.getByText('South', { exact: true }).waitFor();
  await button(p, 'Delete exam').click();
  await p.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
  await p.reload();
  const mock = p.locator('.exam-countdown').filter({hasText: 'Revision mock'});
  await mock.click();
  assert.match(await mock.innerText(), /11:45/);
  await p.getByText('South', { exact: true }).waitFor();
  await p.goto(origin + '/#dashboard');
  await p.locator('.pip-stats dd').filter({hasText: /^3d$/}).waitFor();
});
