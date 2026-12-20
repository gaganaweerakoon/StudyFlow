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
  await button(p, 'Syllabus actions').click();
  await p.getByRole('menuitem',{name:'Import Syllabus'}).click();
  await p.getByRole('dialog').waitFor();
  await p.keyboard.press('Escape');
  await button(p, 'More creation options').click();
  await p.getByRole('menuitem',{name:'Add Unit'}).click();
  await p.getByLabel('Unit title').fill('Test unit');
  await p.getByLabel('Unit title').press('Enter');
  await button(p, 'Unit actions for Test unit').waitFor();
  await button(p, 'Add Chapter').click();
  const unit = p.getByLabel('Chapter unit');
  await unit.selectOption(await unit.locator('option').filter({ hasText: 'Test unit' }).getAttribute('value'));
  await p.getByLabel('Chapter Title').fill('පරීක්ෂණ Test chapter');
  await p.getByLabel('Chapter Title').press('Enter');
  await button(p,'Chapter actions for පරීක්ෂණ Test chapter').click();
  await p.getByRole('menuitem',{name:/^(Study|Review) chapter$/}).click();
  await p.getByLabel('New topic title').fill('Test topic');
  await p.getByLabel('Topic difficulty').selectOption('hard');
  await p.getByLabel('New topic title').press('Enter');
  await p.getByRole('checkbox', { name: 'Toggle completion for Test topic' }).check();
  await p.locator('.lesson-topic .rating button').nth(3).click();
  assert.equal(await p.getByRole('progressbar', { name: 'Chapter completion', exact:true }).getAttribute('aria-valuenow'), '100');
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
  await p.reload();
  await button(p,'Chapter actions for පරීක්ෂණ Test chapter').click();
  await p.getByRole('menuitem',{name:/^(Study|Review) chapter$/}).click();
  assert.equal(await p.locator('.lesson-topic .rating button').nth(3).getAttribute('aria-pressed'), 'true');
  await p.keyboard.press('Escape');
  await button(p,'Chapter actions for පරීක්ෂණ Test chapter').click();
  await p.getByRole('menuitem',{name:/^(Study|Review) chapter$/}).click();
  await p.getByRole('dialog', { name:'පරීක්ෂණ Test chapter' }).waitFor();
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
  await p.getByRole('progressbar', { name: 'Chapter completion', exact:true }).waitFor();
  assert.ok(title.includes(await p.getByRole('dialog').locator('h2').innerText()));
  await p.keyboard.press('Escape');
  await panel.waitFor();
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

test('Chapters list uses one header and independently collapsed subjects', async t=>{
  const p=await open(t,'subjects');
  await tab(p,'Chapters (102)').click();
  await tab(p,'List').click();
  const table=p.locator('.chapter-library .sy-table');
  await table.waitFor();
  assert.equal(await table.locator('thead').count(),1);
  assert.equal(await table.locator('.sy-subject').count(),3);
  assert.equal(await table.locator('.sy-unit').count(),0);
  await button(p,'Expand Chemistry').press('Enter');
  assert.equal(await table.locator('.sy-unit').count(),14);
  await button(p,'Expand Physics').click();
  assert.equal(await table.locator('.sy-unit').count(),25);
  assert.equal(await table.locator('thead').count(),1);
  await button(p,'Collapse Chemistry').click();
  assert.equal(await table.locator('.sy-unit').count(),11);
  await button(p,'Collapse all').click();
  assert.equal(await table.locator('.sy-unit').count(),0);
  await p.getByLabel('Search chapters',{exact:true}).fill('Chemistry');
  assert.equal(await table.locator('.sy-chapter').count(),31);
  await button(p,'Clear search chapters').click();
  assert.equal(await table.locator('.sy-unit').count(),0);
  await button(p,'Expand all').click();
  assert.equal(await table.locator('.sy-chapter').count(),102);
  await button(p,'Collapse all').click();
  assert.equal(await table.locator('.sy-unit').count(),0);
});

test('Subjects group chapters by unit and keep filters across grid and list', async t => {
  const p = await open(t, 'subjects');
  await tab(p, 'Chapters (102)').click();
  const library = p.getByRole('region', { name: 'Chapter library' });
  assert.equal(await library.locator('section.chapter-course').count(), 3);
  await library.getByRole('button', { name: /^Physics 25/ }).click();
  assert.equal(await library.locator('.lesson-card').count(), 0);
  await button(p,'Expand all').click();
  assert.equal(await library.locator('.lesson-card').count(), 25);
  await tab(p, 'Active (25)').waitFor();
  await button(p, 'Collapse all').click();
  await tab(p, 'List').click();
  await library.locator('.sy-table').waitFor();
  assert.equal(await library.locator('.sy-chapter').count(), 0);
  await button(p, 'Expand all').click();
  assert.equal(await library.locator('.sy-chapter').count(), 25);
  await library.getByRole('button', { name: /^Add chapter to / }).first().click();
  assert.match(await p.locator('#learning-newChapterSubjectId option:checked').innerText(), /Physics/);
  await p.keyboard.press('Escape');
  const search = p.getByLabel('Search chapters', { exact: true });
  await search.fill('zzzz-no-matches');
  await button(p, 'Clear search').click();
  await tab(p, 'Archived (0)').click();
  await p.getByText('No archived chapters', {exact:true}).waitFor();
  await tab(p, 'Active (25)').click();
  await button(p,"Expand all").click();
  await p.setViewportSize({width: 350, height: 815});
  await checkWidth(p);
  const chapter=library.locator('.sy-chapter').first();
  await chapter.locator('.sy-title').press('Enter');
  assert.equal(await p.getByRole('dialog').count(),0);
  const topicRow=library.locator('.sy-topic').first();
  await topicRow.waitFor();
  assert.equal(await topicRow.locator('.sy-topic-number').innerText(),'1.1.1');
  await checkWidth(p);
  const topic=topicRow.getByRole('checkbox');
  const checked=await topic.isChecked();
  await topic.click();
  assert.equal(await topic.isChecked(),!checked);
  await p.setViewportSize({width:1269,height:815});
  await chapter.locator('.sy-state').waitFor();
  await chapter.locator('.sy-scale button').nth(3).click();
  assert.equal(await topicRow.locator('.sy-scale button').nth(3).getAttribute('aria-pressed'),'true');
  await tab(p, 'Grid').click();
  const entry = library.locator('.chapter-entry').first();
  assert.equal(await entry.locator('.lesson-rating [data-lit=true]').count(), 4);
  await entry.locator('.lesson-title').click();
  await p.getByRole('dialog').waitFor();
  await p.getByRole('progressbar', {name:'Chapter completion'}).waitFor();
  await p.keyboard.press('Escape');
  await tab(p,'Subjects (3)').click();
  await button(p,'Physics').click();
  await p.locator('.sy-unit .sy-chevron').first().click();
  await p.locator('.sy-title').first().click();
  const same=p.locator('.sy-topic').first();
  assert.equal(await same.getByRole('checkbox').isChecked(),!checked);
  assert.equal(await same.locator('.sy-scale button').nth(3).getAttribute('aria-pressed'),'true');
});

test('Notes retain edits across switching and reload, math preview, ribbon and dialog actions', async t => {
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
  await button(p, 'Close files dialog').waitFor({ state: 'hidden' });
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
  await p.getByLabel('Search decks',{exact:true}).fill('Capital of Japan?');
  const match = p.locator('.fc-deck .card-question').filter({hasText:'Capital of Japan?'});
  await match.locator('summary').click();
  await match.getByText('Tokyo',{exact:true}).waitFor();
  await p.getByLabel('Search decks',{exact:true}).fill('Review sample');
  const download = p.waitForEvent('download');
  await button(p,'Actions for Review sample').click();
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
  await p.getByLabel('Search decks',{exact:true}).fill('Review sample');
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

test('Subjects use a full-width syllabus list and preserve tab navigation', async t=>{
  const p = await open(t,'subjects');
  await button(p,'Chemistry').click();
  await p.locator('.sy-table').waitFor();
  assert.equal(await tab(p,'Grid').count(),0);

  await button(p,'Switch subject').click();
  await p.getByRole('menuitem',{name:'Physics'}).click();
  await p.locator('.sy-table').waitFor();
  assert.equal(await tab(p,'Grid').count(),0);
  await button(p,'Back to all subjects').click();
  assert.equal(await tab(p,'Grid').getAttribute('aria-selected'),'true');
  await tab(p,'List').click();
  await button(p,'Chemistry').click();
  await p.reload();
  await button(p,'Expand all').waitFor();
  assert.equal(await tab(p,'Overview').count(),0);
  assert.equal(await p.locator('.lesson-card').count(),0);
  const group = p.locator('.sy-unit').first();
  await group.locator('.sy-chevron').first().press('Enter');
  await p.locator('.sy-title').first().click();
  await p.locator('.sy-topic').first().waitFor();
  assert.equal(await p.locator('dialog[open]').count(),0);
  assert.equal(await p.locator('.sy-topic-number').first().innerText(),'1.1.1');
  const name=await p.locator('.sy-title').first().innerText();
  assert.equal(await group.locator('.sy-chevron').first().getAttribute('aria-expanded'),'true');
  await button(p,'Switch subject').click();
  await p.getByRole('menuitem',{name:'Physics'}).click();
  await p.locator('.subject-heading h1').filter({hasText:'Physics'}).waitFor();
  assert.equal(await tab(p,'Syllabus (25)').getAttribute('aria-selected'),'true');
  await p.goBack();
  await p.locator('.subject-heading h1').filter({hasText:'Chemistry'}).waitFor();
  await p.locator('.sy-title').first().waitFor();
  {
    await button(p,name).press('Enter');
    assert.equal(await p.locator('.sy-topic').count(),0);
    assert.equal(await button(p,name).getAttribute('aria-expanded'),'false');
    assert.ok(await button(p,name).evaluate(el=>el===document.activeElement));
  }
  await button(p,'Back to all subjects').click();
  await button(p,'Chemistry').waitFor();
});

test('Subjects scope task creation, editing, completion and reload to the selected course', async t=>{
  const p = await open(t,'subjects');
  await button(p,'Chemistry').click();
  await tab(p,'Tasks (11)').click();
  assert.equal(await p.getByLabel('Open task deadlines').count(),0);
  await p.getByLabel('Filter tasks',{exact:true}).fill('no-result-zzzz');
  await p.locator('.task-blank').waitFor();
  await button(p,'Clear filters').click();
  await button(p,'New task').click();
  assert.match(await p.locator('#work-taskSubject option:checked').innerText(),/Chemistry/);
  await p.keyboard.press('Escape');
  await p.locator('.tk-row button.tk-body').first().click();
  await button(p,'Edit task').click();
  const title = 'StudyFlow · Edited task';
  await p.getByLabel('Task title',{exact:true}).fill(title);
  await p.getByLabel('Estimate in minutes').fill('44');
  await button(p,'Save changes').click();
  const drawer = p.getByRole('dialog',{name:'Task details'});
  await drawer.getByText(title,{exact:true}).waitFor();
  await drawer.getByText('Est. 44 min').waitFor();
  await button(drawer,'Complete task').click();
  await button(p,'Confirm').waitFor();
  await p.keyboard.press('Escape');
  await button(drawer,'Complete task').click();
  await button(p,'Confirm').press('Enter');
  await button(drawer,'Reopen').waitFor();
  await p.reload();
  const row = p.locator('.tk-row').filter({hasText:title});
  await button(row,'Reopen').click();
  await button(row,'Complete task').waitFor();
  await button(p,'Switch subject').click();
  await p.getByRole('menuitem',{name:'Physics'}).click();
  await p.locator('.subject-heading h1').filter({hasText:'Physics'}).waitFor();
  assert.equal(await row.count(),0);
});

test('Subjects support note and deck links, answer disclosure and practice history on narrow screens', async t=>{
  const p = await open(t,'subjects');
  await button(p,'Chemistry').click();
  await p.setViewportSize({width:350,height:815});
  const tabs = p.locator('.subject-tabs');
  await tabs.getByRole('tab',{name:/^Notes/}).click();
  await p.getByLabel('Search notes',{exact:true}).fill('unmatched-text');
  await p.getByText('No matching notes').waitFor();
  await p.getByLabel('Search notes',{exact:true}).fill('Atomic');
  await checkWidth(p);
  await p.locator('.note-preview').first().click();
  assert.equal(await p.getByLabel('Note title',{exact:true}).inputValue(),'Atomic structure');
  await p.goBack();
  await p.locator('.note-preview').first().waitFor();
  await tabs.getByRole('tab',{name:/^Flashcards/}).click();
  await p.getByLabel('Filter flashcards').selectOption('learning');
  const question = p.locator('.card-question').first();
  await question.locator('summary').press('Enter');
  await question.locator('p').waitFor();
  await checkWidth(p);
  await button(p,'Study deck').first().click();
  await button(p,'Flip card to reveal answer').waitFor();
  await p.goBack();
  await question.waitFor();
  await tab(p,'Performance').click();
  await p.locator('.performance-chart svg').first().waitFor();
  assert.equal(await p.locator('.attempt-line').count(),2);
  await checkWidth(p);
  await button(p,'Practice tests').click();
  await p.locator('main h1').filter({ hasText:'Practice' }).waitFor();
});

test('Full-height scrolling and syllabus alignment across screen sizes', async t=>{
 const p=await open(t,'subjects');
 for(const hash of ['tasks','goals','subjects','subjects/al27-chemistry/chapters']){
  await p.evaluate(hash=>location.hash=hash,hash);
  await p.waitForTimeout(300);
  assert.equal(await p.locator('main').evaluate(el=>Math.round(el.getBoundingClientRect().bottom)-innerHeight),0,hash);
 }
 await button(p,'Expand all').click();
 await p.locator('.sy-chapter .sy-chevron').first().click();
 for(const [width,height] of [[1269,815],[1280,720],[1366,768],[1440,900],[1920,1080],[350,815]]){
  await p.setViewportSize({width,height});
  await p.waitForTimeout(250);
  await checkWidth(p);
  const cols=await p.locator('.sy-table tbody tr').evaluateAll(rs=>rs.slice(0,3).map(r=>Array.from(r.cells,c=>c.getBoundingClientRect().left)));
  assert.deepEqual(cols[0],cols[1]);assert.deepEqual(cols[0],cols[2]);
  assert.ok(await p.locator('.sy-frame').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 }
 const chapter=p.locator('.sy-chapter').first();
 const select=chapter.locator('.sy-select');
 assert.ok((await select.boundingBox()).x < (await chapter.locator('.sy-number').boundingBox()).x);
 await select.click();
 await button(p,'Clear selection').waitFor();
 assert.equal(await chapter.locator('.sy-chevron').getAttribute('aria-expanded'),'true');
 await button(p,'Clear selection').click();
 const box=p.locator('.sy-topic [role=checkbox]').first();
 const done=await box.isChecked();
 await box.click();
 assert.equal(await box.isChecked(),!done);
 await box.click();
 await p.setViewportSize({width:1366,height:768});
 await p.locator('.sy-chapter .sy-actions button').first().click();
 await p.getByLabel('New topic title').fill('Inline test topic');
 await p.getByLabel('New topic title').press('Enter');
 await p.getByText('Inline test topic',{exact:true}).click();
 assert.equal(await p.locator('.sy-entry').count(),0);
 await button(p,'Topic actions for Inline test topic').click();
 await p.getByRole('menuitem',{name:'Rename'}).click();
 await p.locator('.sy-entry input').fill('Edited inline topic');
 await p.locator('.sy-entry input').press('Enter');
 await p.getByText('Edited inline topic',{exact:true}).waitFor();
 await p.locator('main').evaluate(el=>el.scrollTop=el.scrollHeight);
 await p.waitForTimeout(350);
 assert.ok(await p.locator('.sy-table').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight-60));
});

test('Subjects verify every status and both directions of each heading with distinct values', async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(12000);
  // Substitute a disposable fixture only in this browser context.
  await p.route(/\/src\/sample\.ts(\?.*)?$/,async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('export function sample()', 'function originalSample()')+`
      export function sample(){
        const data=originalSample(), subject=data.subjects[0];
        const base=subject.chapters[0];
        subject.chapters=['Zulu','Bravo','Alpha','Delta'].map((title,i)=>({
          ...base,id:'fixture-'+i,title,
          topics:Array.from({length:[2,4,1,3][i]},(_,j)=>({
            ...base.topics[0],id:'topic-'+i+'-'+j,title:'Lesson '+i+'-'+j,
            completed:j<[2,1,0,2][i],confidence:[2,5,3,1][i],
            revisionStatus:i===3?'in_review':'not_started'
          }))
        }));
        return data;
      }`;
    await route.fulfill({response,body});
  });
  await p.goto(origin+'/#subjects',{timeout:60000});
  await button(p,'Chemistry').click();
  const titles=()=>p.locator('.sy-title strong').allTextContents();
  const original=['Zulu','Bravo','Alpha','Delta'];
  for(const [key,expected] of Object.entries({
    'units & chapters':['Alpha','Bravo','Delta','Zulu'],
    topics:['Alpha','Zulu','Delta','Bravo'],
    progress:['Alpha','Bravo','Delta','Zulu'],
    confidence:['Delta','Zulu','Alpha','Bravo']
  })){
    const heading=p.locator('.sy-sort').filter({hasText:new RegExp('^'+key+'$','i')});
    await heading.click();
    assert.deepEqual(await titles(),expected,key);
    await heading.click();
    assert.deepEqual(await titles(),expected.slice().reverse(),key);
    await heading.click();
    assert.deepEqual(await titles(),original);
  }
  for(const [label,options] of Object.entries({
    Status:{Completed:[0],'In progress':[1],'Not started':[2],'Needs revision':[3]},
    Confidence:{Unrated:[],'Very weak':[3],Weak:[0],Moderate:[2],Confident:[],Mastered:[1]},
    Completion:{Incomplete:[1,2,3],Complete:[0],'No topics':[]},
    Revision:{'Needs revision':[0,3],'No revision needed':[1,2]}
  })){
    await button(p,'Filters').click();
    const select=p.locator('.sy-filter').getByLabel(label,{exact:true});
    for(const [value,indices] of Object.entries(options)){
      await select.selectOption(value);
      assert.deepEqual(await titles(),indices.map(i=>original[i]),label+' '+value);
    }
    await select.selectOption('');
    await p.keyboard.press('Escape');
    assert.deepEqual(await titles(),original);
  }
  assert.equal(await p.locator('.sy-info').count(),0);
  await p.getByLabel('Search chapters',{exact:true}).fill('Lesson 1-3');
  assert.deepEqual(await titles(),['Bravo']);
  await button(p,'Study stats').click();
  await p.getByText('Total study time',{exact:true}).waitFor();
  await p.setViewportSize({width:350,height:815});
  await p.getByRole('dialog',{name:'Study stats'}).waitFor();
  await p.keyboard.press('Escape');
  await checkWidth(p);
});

test('Notes library groups, filters and sorts without redirecting the editor', async t=>{
  const p = await open(t,'notes');
  const title = p.getByLabel('Note title',{exact:true});
  const list = p.locator('.note-library');
  const names = list.locator('.nt-title strong');
  const chemistry = list.getByRole('button',{name:/^Chemistry/});
  await chemistry.click();
  assert.deepEqual(await names.allTextContents(),['Laws of motion']);
  await chemistry.click();
  await button(p,'Pin note').click();
  await list.getByRole('button',{name:/^Pinned/}).click();
  assert.deepEqual(await names.allTextContents(),['Atomic structure']);
  await button(p,'Unpin note').click();
  await list.getByText('No matching notes').waitFor();
  assert.equal(await title.inputValue(),'Atomic structure');
  await list.getByRole('button',{name:/^Files/}).click();
  assert.equal(await names.count(),0);
  await button(p,'Clear filters').click();
  await p.getByLabel('Search notes',{exact:true}).fill('physics');
  assert.deepEqual(await names.allTextContents(),['Laws of motion']);
  assert.equal(await title.inputValue(),'Atomic structure');
  await button(p,'Create new note').click();
  await title.fill('Zebra');
  for(const [order,first] of [['Title A–Z','Atomic structure'],['Title Z–A','Zebra']]){
    await button(p,'Sort notes').click();
    await button(p,order).click();
    assert.equal(await names.first().textContent(),first);
  }
  await button(p,'Browse folders').click();
  await button(p,'Physics').click();
  await button(p,'Done').click();
  assert.deepEqual(await names.allTextContents(),['Laws of motion']);
  await button(p,'Clear folder filter').click();
  await button(p,'Toggle note library').click();
  assert.ok(await list.isHidden());
  await p.setViewportSize({width:360,height:740});
  await button(p,'Open note library').click();
  await list.getByText('Laws of motion',{exact:true}).click();
  assert.equal(await title.inputValue(),'Laws of motion');
  assert.ok(await list.isHidden());
  await checkWidth(p);
});

test('Notes insert custom tables beyond the quick grid',async t=>{
  const p=await open(t,'notes');
  await button(p,'Create new note').click();
  await tab(p,'Insert').click();
  await button(p,'Table').click();
  const dialog=p.getByRole('dialog',{name:'Insert table'});
  await dialog.getByLabel('Data rows').fill('12');
  await dialog.getByLabel('Columns',{exact:true}).fill('9');
  await button(p,'Insert table').click();
  const markdown=await p.getByLabel('Note markdown editor').inputValue();
  assert.match(markdown,/R12C9/);
  assert.equal(markdown.trim().split('\n').length,14);
});

test('Flashcard subject filters and study drawers work at narrow widths',async t=>{
  const p=await open(t,'flashcards');
  await p.setViewportSize({width:360,height:760});
  const subjects=p.getByRole('group',{name:'Filter by subject'});
  await subjects.getByRole('button',{name:/Chemistry/}).click();
  assert.equal(await p.locator('.fc-deck').count(),4);
  await button(p,'Generate flashcards from notes').click();
  await p.getByRole('dialog').getByLabel('Source Note',{exact:true}).waitFor();
  await p.keyboard.press('Escape');
  await button(p,'Study stats').click();
  await p.getByText('Daily cards reviewed',{exact:true}).waitFor();
  await button(p,'Close panel').click();
  assert.equal(await subjects.getByRole('button',{name:/Chemistry/}).getAttribute('aria-pressed'),'true');
  await button(p,'Study stats').click();
  await button(p,'View retention').click();
  await p.getByText('Predicted recall today',{exact:true}).waitFor();
  await checkWidth(p);
});

test('Assessment libraries filter subjects and open stats, generation and calendar windows',async t=>{
  const p=await open(t,'practice');
  await button(p,'Study stats').click();
  await p.getByRole('dialog').getByText('Attempt history').waitFor();
  await p.keyboard.press('Escape');
  await button(p,'Generate from notes').click();
  await p.getByLabel('Source Note',{exact:true}).waitFor();
  await p.keyboard.press('Escape');
  await p.getByLabel('Search practice tests',{exact:true}).fill('no-results-xyz');
  assert.equal(await p.locator('.practice-row').count(),0);
  await p.goto(origin+'/#exams');
  const dates=p.locator('.exam-calendar button');
  const first=await dates.first().getAttribute('aria-label');
  await button(p,'Next four weeks').click();
  assert.notEqual(await dates.first().getAttribute('aria-label'),first);
  await button(p,'Previous four weeks').click();
  assert.equal(await dates.first().getAttribute('aria-label'),first);
  await button(p,'Show selected exam').click();
  await p.locator('.exam-calendar [aria-pressed=true]').waitFor();
  await p.setViewportSize({width:360,height:780});
  await checkWidth(p);
  await p.getByRole('group',{name:'Filter by subject'}).getByRole('button',{name:/Physics/}).click();
  await button(p,'Clear filters').click();
  await p.locator('.exam-countdown').first().waitFor();
});
