// Run against the browser copy only. Each test gets disposable IndexedDB storage.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const built = process.env.TEST_DIST === '1';
const origin = built ? 'http://localhost' : 'http://localhost:' + (process.env.PREVIEW_PORT || '5173');

// Exercise the exact production bundles without starting a second web server.
async function mountBuild(page) {
  if(!built)return;
  const { resolve, sep } = await import('node:path');
  const { build } = await import('esbuild');
  const root=resolve(process.env.TEST_DIR||'dist');
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/src/components/subjects/studySeries.ts'){
      const out=await build({entryPoints:['.'+url.pathname],bundle:true,format:'esm',write:false});
      return route.fulfill({contentType:'application/javascript',body:out.outputFiles[0].text});
    }
    const path=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(!path.startsWith(root+sep))return route.abort();
    return route.fulfill({path});
  });
}
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => { await browser?.close(); });

async function open(t, hash) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await mountBuild(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(12000);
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
  assert.match(await p.locator('#learning-exSubject').innerText(), /Physics/);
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
  await p.getByRole('menuitem',{name:'New unit'}).click();
  await p.getByLabel('Unit title').fill('Test unit');
  await p.getByLabel('Unit title').press('Enter');
  await button(p, 'Unit actions for Test unit').waitFor();
  await button(p, 'New chapter').click();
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
  assert.equal(await tab(p,'List').getAttribute('aria-selected'),'true');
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
  await tab(p,'Grid').click();
  const library = p.getByRole('region', { name: 'Chapter library' });
  assert.equal(await library.locator('section.chapter-course').count(), 3);
  await library.getByRole('button', { name: /^Physics 25/ }).click();
  assert.equal(await library.locator('.lesson-card').count(), 0);
  await button(p,'Expand all').click();
  assert.equal(await library.locator('.lesson-card').count(), 25);
  await button(p,'Collapse Physics').click();
  assert.equal(await library.locator('.lesson-card').count(),0);
  await button(p,'Expand Physics').click();
  assert.equal(await library.locator('.lesson-card [role=progressbar]').count(),25);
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
  await p.getByRole('dialog').getByRole('button',{name:/^Set all/}).click();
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
  await button(p,'More note actions').click();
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
  await tab(p, 'Retention').click();
  await tab(p, 'Decks').click();
  await tab(p, 'By syllabus').click();
  await tab(p, 'All').click();
  await button(p,'More flashcard actions').click();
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
  await button(p, 'Review due (1)').click();
  await button(p, 'Hint').click();
  await p.getByText('Hint: City').waitFor();
  await button(p, 'Flip card to reveal answer').click();
  await button(p, 'Show card front').waitFor();
  await p.getByRole('button', { name: /^Good/ }).click();
  await p.getByText('Revision Complete').waitFor();
  await p.reload();
  await p.getByLabel('Search decks',{exact:true}).fill('Review sample');
  await button(p, 'Practice').click();
  await button(p, 'Flip card to reveal answer').click();
  await p.getByText(/Current interval: 3d/).waitFor();
  await p.setViewportSize({width: 390, height: 844});
  await checkWidth(p);
});

test('Practice Tests stop at zero and leave submission to the student', async t => {
  const p = await open(t, 'practice');
  await p.clock.install();
  await button(p, 'Start test').first().click();
  await p.clock.runFor(12 * 60 * 1000);
  await p.getByText('Time’s up').waitFor();
  await button(p, 'Submit Test').click();
  await button(p, 'Continue Editing').click();
  assert.equal(await p.getByRole('timer').innerText(), '00:00');
});

test('Practice Tests retain answers on navigation and save one attempt', async t => {
  const p = await open(t, 'practice');
  await button(p, 'Start test').first().click();
  await p.locator('.practice-option').first().click();
  await button(p, 'Next Question').click();
  await button(p, 'Previous').click();
  assert.equal(await p.locator('.practice-option').first().getAttribute('aria-pressed'), 'true');
  await button(p, 'Submit Test').click();
  await p.keyboard.press('Escape');
  await p.getByRole('dialog').waitFor({state: 'hidden'});
  await button(p, 'Submit Test').click();
  await button(p, 'Confirm & Submit').click();
  await button(p, 'Retake test').waitFor();
  await button(p, 'Back to Practice Tests').click();
  await p.locator(".learning-resource").first().getByRole("button", { name: /^Attempt history/ }).waitFor();
  await p.reload();
  const quiz = p.locator('.learning-resource').first();
  const history = quiz.getByRole('button', {name: /^Attempt history/});
  await history.click();
  assert.equal(await history.innerText(), 'History (1)');
  await button(quiz, 'Review').click();
  await button(p, 'Retake test').waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await checkWidth(p);
});

test('Exams keep calendar selection, edit details and update Dashboard after reload', async t => {
  const p = await open(t, 'exams');
  await button(p, 'New exam').click();
  const dialog = p.getByRole('dialog');
  await dialog.getByLabel('Exam title').fill('Revision mock');
  await dialog.locator('#learning-exSubject').click();
  await dialog.getByRole('checkbox').first().click();
  const date = await p.locator('.exam-calendar button').nth(2).getAttribute('aria-label');
  await dialog.getByLabel('Exam date').fill(date.slice(0, 10));
  await dialog.getByLabel('Start time').fill('10:30');
  await dialog.getByLabel('Room / hall').fill('North');
  await button(dialog, 'New exam').click();
  await button(p, date.slice(0, 10) + ', Revision mock').click();
  await button(p, 'Edit exam').click();
  const edit = p.locator('.exam-edit');
  await edit.getByLabel('Room').fill('South');
  await edit.getByLabel('Time').fill('11:45');
  await edit.getByLabel('Date').fill((await p.locator('.exam-calendar button').nth(3).getAttribute('aria-label')).slice(0, 10));
  await button(p, 'Save exam').click();
  await p.getByText('South', { exact: true }).waitFor();
  await button(p,'More exam actions').click();
  await button(p, 'Delete exam').click();
  await p.keyboard.press('Escape');
  await dialog.waitFor({state: 'hidden'});
  await p.reload();
  const mock = p.locator('.exam-countdown').filter({hasText: 'Revision mock'});
  await mock.click();
  assert.match(await p.locator('.exam-panel').first().innerText(), /11:45/);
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
  await button(p,'Practice').first().click();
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
  await mountBuild(p);
  if(built){
    const {build}=await import('esbuild');
    const out=await build({entryPoints:['src/sample.ts'],bundle:true,format:'iife',globalName:'fixture',write:false});
    await p.route(origin+'/fixture',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));
    await p.goto(origin+'/fixture');
    await p.addScriptTag({content:out.outputFiles[0].text});
    await p.evaluate(async()=>{
      const data=fixture.sample(),subject=data.subjects[0],base=subject.chapters[0];
      subject.chapters=['Zulu','Bravo','Alpha','Delta'].map((title,i)=>({
        ...base,id:'fixture-'+i,title,topics:Array.from({length:[2,4,1,3][i]},(_,j)=>({
          ...base.topics[0],id:'topic-'+i+'-'+j,title:'Lesson '+i+'-'+j,
          completed:j<[2,1,0,2][i],confidence:[2,5,3,1][i],revisionStatus:i===3?'in_review':'not_started'
        }))
      }));
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('studyflow-sites-workspace',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('snapshots');
        request.onsuccess=()=>{
          const txn=request.result.transaction('snapshots','readwrite');
          txn.oncomplete=resolve;txn.onerror=reject;
          txn.objectStore('snapshots').put(data,'workspace');
        };
      });
    });
  }else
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
  await button(p,'More note actions').click();
  await button(p,'Pin note').click();
  await list.getByRole('button',{name:/^Pinned/}).click();
  assert.deepEqual(await names.allTextContents(),['Atomic structure']);
  await button(p,'More note actions').click();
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
  await button(p,'All subjects').click();
  const subjects=p.getByRole('group',{name:'Filter by subject'});
  await subjects.getByRole('button',{name:/Chemistry/}).click();
  assert.equal(await p.locator('.fc-deck').count(),4);
  await button(p,'More flashcard actions').click();
  await button(p,'Generate flashcards from notes').click();
  await p.getByRole('dialog').getByLabel('Source Note',{exact:true}).waitFor();
  await p.keyboard.press('Escape');
  await button(p,'Study stats').click();
  await p.getByText('Daily cards reviewed',{exact:true}).waitFor();
  await button(p,'Close panel').click();
  await button(p,'Chemistry').click();
  assert.equal(await subjects.getByRole('button',{name:/Chemistry/}).getAttribute('aria-pressed'),'true');
  await p.keyboard.press('Escape');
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
  await button(p,'New test').click();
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
  await button(p,'All subjects').click();
  await p.getByRole('group',{name:'Filter by subject'}).getByRole('button',{name:/Physics/}).click();
  await button(p,'Clear filters').click();
  await p.locator('.exam-countdown').first().waitFor();
});

// Each click starts from a fresh, disposable browser profile. Never point
// this sweep at a user's working database or a live service.
if (built && process.env.TEST_SWEEP) test('Desktop control sweep',async()=>{
  const routes=process.env.TEST_SWEEP.split(',');
  const failures=[];
  let count=0;
  const selector='main :is(button,summary,[role="button"],[role="tab"],[role="checkbox"],input[type="checkbox"],input[type="radio"],select):visible';
  async function prepared(route){
    const p=await browser.newPage({viewport:{width:1363,height:936},reducedMotion:'reduce'});
    await mountBuild(p);
    p.on('pageerror',error=>failures.push([route,'pageerror',error.message]));
    p.setDefaultTimeout(4000);
    const [hash,mode]=route.split(':');
    await p.goto(origin+'/#'+hash,{timeout:30000});
    await p.locator('main').waitFor({timeout:20000});
    await p.locator('main button').first().waitFor();
    if(mode==='Chapters'||mode==='ChapterGrid'){await tab(p,'Chapters (102)').click();if(mode==='ChapterGrid'){for(const id of ['Chemistry','Physics','Combined Mathematics'])await button(p,'Expand '+id).click();await tab(p,'Grid').click()}}
    else if(mode==='Start')await button(p,'Start test').first().click();
    else if(mode==='Review')await button(p,'Practice').first().click();
    else if(mode && ['analytics','achievements'].includes(hash))await button(p,mode==='Gear'?'Pip & titles':mode).click();
    else if(mode)await tab(p,mode).click();
    await p.evaluate(()=>document.fonts.ready);
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    return p;
  }
  async function run(route){
    const page=await prepared(route);
    const buttons=await page.locator(selector).evaluateAll(nodes=>nodes.map((el,i)=>{
      const r=el.getBoundingClientRect();
      const label=el.getAttribute('aria-label')||el.getAttribute('title')||el.textContent.trim().slice(0,40);
      return {i,x:Math.round(r.x),y:Math.round(r.y),label,disabled:el.disabled||el.getAttribute('aria-disabled')==='true'};
    }).sort((a,b)=>a.y-b.y||a.x-b.x));
    console.log('inventory',route,buttons.length,buttons.filter(b=>b.disabled).length,'disabled');
    await page.close();
    let done=0;
    const remaining=buttons.filter(b=>!b.disabled && (!process.env.RETRY_INDEX || b.i===Number(process.env.RETRY_INDEX)));
    // Long, repetitive lists can use several independent profiles.
    async function worker(){
    while(remaining.length){
      const b=remaining.shift();
      let p;
      try{
        p=await prepared(route);
        const control=p.locator(selector).nth(b.i);
        const label=await control.evaluate(el=>el.getAttribute('aria-label')||el.getAttribute('title')||el.textContent.trim().slice(0,40));
        if(label!==b.label && label.replace(/[0-9]/g,'')!==b.label.replace(/[0-9]/g,''))throw Error('layout changed to '+label);
        await control.click({timeout:8000});
        await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        if(await p.getByText('Workspace Recovery',{exact:true}).count())throw Error('Error boundary');
        done++; count++;
        if(done%25===0)console.log(route,done);
      }catch(err){ console.log('MISS',route,b.i,b.label,err.message.slice(0,160));failures.push([route,b.i,b.label,err.message.slice(0,500)]); }
      finally{await p?.close()}
    }
    }
    await Promise.all(Array.from({length:routes.length===0 && buttons.length>150 ? 4 : 1},worker));
    console.log('completed',route,done);
  }
  await Promise.all(Array.from({length:Math.min(routes.length,4)},async()=>{while(routes.length)await run(routes.shift())}));
  console.log('successful control clicks',count);
  assert.deepEqual(failures,[]);
});

test('Audit · save, restore, discard and submit a timed attempt only once',async t=>{
  const p=await open(t,'practice');
  const first=p.locator('.practice-row').first();
  await button(first,'Start test').click();
  await p.locator('.practice-option').first().click();
  await button(p,'Next Question').click();
  await button(p,'Exit practice test').click();
  await button(p,'Continue test').click();
  await button(p,'Exit practice test').click();
  await button(p,'Save and exit').click();
  await button(first,'Resume test').waitFor();
  await p.reload();
  await button(first,'Resume test').click();
  assert.equal(await p.locator('.practice-nav [aria-current]').innerText(),'2');
  await button(p,'Previous').click();
  assert.equal(await p.locator('.practice-option').first().getAttribute('aria-pressed'),'true');
  await button(p,'Exit practice test').click();
  await button(p,'Discard').click();
  await button(first,'Start test').click();
  assert.equal(await p.locator('.practice-option[aria-pressed=true]').count(),0);
  for(const question of await p.locator('.practice-nav button').all()){
    await question.click();
    await p.locator('.practice-option').first().click();
  }
  await button(p,'Finish & Grade').click();
  await button(p,'Confirm & Submit').click();
  await button(p,'Back to Practice Tests').click();
  await button(first,'Retake').waitFor();
  assert.match(await first.innerText(),/History \(1\)/);
  await button(first,'Retake').click();
  await button(p,'Exit practice test').click();
  await button(first,'Retake').waitFor();
});

test('Audit · every rating needs a reveal and Undo restores the original session',async t=>{
  const p=await open(t,'flashcards');
  await button(p,'Practice').first().click();
  for(const rating of ['Again','Hard','Good','Easy']){
    assert.equal(await p.locator('.flash-rating').count(),0);
    await button(p,'Reveal answer').click();
    assert.equal(await p.locator('.flash-rating').count(),4);
    await p.getByRole('button',{name:new RegExp('^'+rating)}).click();
    await p.getByText(/Card 2 \/ 5/).waitFor();
    assert.equal(await p.locator('.flash-rating').count(),0);
    await button(p,'Undo last rating').click();
    await p.getByText(/Card 1 \/ 5/).waitFor();
    await button(p,'Show card front').click();
  }
  await button(p,'Back to decks').click();
  await p.reload();
  await p.getByText(/0 cards due today/).first().waitFor();
  await button(p,'All subjects').click();
  await p.getByRole('button',{name:/^Unassigned/}).click();
  assert.equal(await p.locator('.fc-deck').count(),1);
  await button(p,'Clear filters').first().click();
  for(const deck of await p.locator('.fc-deck').all()){
    await deck.locator('details>summary').first().click();
    for(const row of await deck.locator('.card-question').all()){
      await row.locator('summary').click();
      assert.ok(await row.locator('p').first().isVisible());
    }
    await deck.locator('details>summary').first().click();
    await deck.getByRole('button',{name:/^Actions for/}).click();
    await button(p,'Organize syllabus').click();
    await p.keyboard.press('Escape');
  }
});

test('Audit · summary scope, test actions, credential-free Pip and exam linking',async t=>{
  const p=await open(t,'practice');
  await p.getByRole('group',{name:'Filter by subject'}).getByRole('button',{name:/Physics/}).click();
  assert.match(await p.locator('.practice-library .work-header p').innerText(),/0 tests · 0 attempts/);
  await button(p,'Study stats').click();
  assert.equal(await p.locator('.practice-history article').count(),0);
  await button(p,'Close panel').click();
  await button(p,'Clear filters').first().click();
  for(const row of await p.locator('.practice-row').all()){
    const actions=row.getByRole('button',{name:/^Actions for/});
    await actions.click();
    await p.locator('.test-menu .resource-top button').click();
    await button(p,'Cancel').click();
    await button(p,'Organize syllabus').click();
    await actions.click();
    await button(p,'Close organizer').click();
    await row.locator('.test-actions button:has(svg.lucide-play)').click();
    await button(p,'Exit practice test').click();
  }
  await button(p,'New test').click();
  await button(p,'Ask Pip').click();
  await p.getByText(/Connect a provider in Pip Settings/).first().waitFor();
  await p.goto(origin+'/#exams');
  await button(p,'Link subject').click();
  await p.locator('.exam-edit #learning-exSubject').click();
  await p.locator('.exam-edit').getByRole('checkbox').first().click();
  await button(p,'Save exam').click();
  await button(p,'Prep plan').waitFor();
});

test('Audit · chapter preview, bulk confidence undo and prefilled topic tasks',async t=>{
  const p=await open(t,'subjects');
  await button(p,'Chemistry').click();
  await p.locator('.sy-unit .sy-chevron').first().click();
  const ch=p.locator('.sy-chapter').first();
  await ch.locator('.sy-title').click();
  const topic=p.locator('.sy-topic').first();
  const ratings=topic.locator('.sy-scale button');
  const state=()=>ratings.evaluateAll(el=>el.map(e=>e.getAttribute('aria-pressed')));
  const before=await state();
  await ch.locator('.sy-scale button').nth(4).click();
  await button(p,'Cancel').click();
  assert.deepEqual(await state(),before);
  await ch.locator('.sy-scale button').nth(4).click();
  await p.getByRole('button',{name:/^Set all/}).click();
  assert.equal((await state())[4],'true');
  await button(p,'Undo').click();
  assert.deepEqual(await state(),before);
  await topic.getByRole('button',{name:/^Topic actions/}).click();
  await p.getByRole('menuitem',{name:'Create task'}).click();
  assert.equal(await p.locator('#work-taskTitle').inputValue(),await topic.locator('.sy-topic-title').innerText());
  assert.match(await p.locator('#work-taskSubject option:checked').innerText(),/Chemistry/);
  await p.keyboard.press('Escape');
  await topic.getByRole('button',{name:/^Topic actions/}).click();
  await p.getByRole('menuitem',{name:'Create note'}).click();
  await p.getByLabel('Note title',{exact:true}).waitFor();
  await button(p,'Flashcards').click();
  await p.waitForURL('**/#flashcards');
  await p.reload();
  await p.locator('.fc-deck').first().waitFor();
  await p.goBack();
  await p.getByLabel('Note title',{exact:true}).waitFor();
  await p.goForward();
  await p.locator('.fc-deck').first().waitFor();
});

test('Audit · rapid Workspace and Learning transitions, goal cancellation and narrow layouts',async t=>{
  const p=await open(t,'goals');
  const remove=p.getByRole('button',{name:/^Delete goal /});
  await remove.first().waitFor();
  const total=await remove.count();
  await remove.first().click();
  await button(p,'Cancel').click();
  assert.equal(await remove.count(),total);
  const names=['Dashboard','Study Planner','Focus Timer','Tasks','Goals','Subjects','Notes','Flashcards','Practice Tests','Exams'];
  const routes=['dashboard','planner','focus','tasks','goals','subjects','notes','flashcards','practice','exams'];
  for(const i of [1,0,5,0,1,0,1,2,3,4,5,6,7,8,9]){
    await p.locator('.study-nav').getByRole('button',{name:new RegExp('^'+names[i]+'( |$)')}).first().click();
    assert.equal(new URL(p.url()).hash,'#'+routes[i]);
    assert.ok((await p.locator('.study-nav [aria-current=page]').innerText()).includes(names[i]));
    assert.ok((await p.locator('main').innerText()).trim().length);
  }
  for(const route of routes.slice(5)){
    await p.goto(origin+'/#'+route);
    await p.locator('main h1').first().waitFor();
    for(const width of [360,390,768,1366]){
      await p.setViewportSize({width,height:820});
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      await checkWidth(p);
    }
  }
});

test('Audit · dark theme, drawing recovery, keyboard-selected widths and filters',async t=>{
  const p=await open(t,'dashboard');
  await button(p,'Theme and appearance').click();
  await button(p,'Dark').click();
  await p.locator('html.dark').waitFor();
  await p.keyboard.press('Escape');
  for(const route of ['subjects','notes','flashcards','practice','exams']){
    await p.goto(origin+'/#'+route);
    await p.locator('main h1').first().waitFor();
    await checkWidth(p);
    assert.ok(await p.locator('html.dark').count());
    if(route==='notes'){
      await tab(p,'Draw').click();
      const swatch=p.getByRole('group',{name:'Ink color'}).getByRole('button').last();
      await swatch.press('Space');
      assert.equal(await swatch.getAttribute('aria-pressed'),'true');
      const size=p.getByRole('group',{name:'Stroke thickness'}).getByRole('button').last();
      await size.press('Enter');
      assert.equal(await size.getAttribute('aria-pressed'),'true');
      const box=await p.getByLabel('Note drawing ink layer').boundingBox();
      await p.mouse.move(box.x+30,box.y+50);
      await p.mouse.down();
      await p.mouse.move(box.x+130,box.y+125,{steps:7});
      await p.mouse.up();
      await button(p,'Undo stroke').click();
      await button(p,'Redo stroke').click();
      await button(p,'Clear').click();
      await button(p,'Undo stroke').click();
      await tab(p,'View').click();
      for(const name of ['Narrow','Standard','Wide','Full']){
        const width=p.getByRole('button',{name:new RegExp('^'+name+'$','i')});
        await width.press('Enter');
        assert.equal(await width.getAttribute('aria-pressed'),'true');
      }
    }
    if(route==='practice'||route==='flashcards'){
      await button(p,'Filters').click();
      const unit=p.getByLabel('Unit filter',{exact:true});
      const chapter=p.getByLabel('Chapter filter',{exact:true});
      await unit.selectOption({index:1});
      await chapter.selectOption({index:1});
      await p.locator('.learning-filter-panel').getByRole('button',{name:'Clear filters'}).click();
      assert.equal(await unit.inputValue(),'');
      assert.equal(await chapter.inputValue(),'');
      await p.keyboard.press('Escape');
      await tab(p,'By syllabus').click();
      await p.getByLabel('Show empty chapters').check();
      await tab(p,'All').click();
    }
  }
});

test('Audit · review only due cards and cancel destructive menu actions',async t=>{
  const p=await open(t,'flashcards');
  await button(p,'Add card').click();
  await p.locator('#learning-fcDeck').selectOption({index:0});
  await p.locator('#learning-fcFront').fill('A temporary question');
  await p.locator('#learning-fcBack').fill('A temporary answer');
  await p.getByRole('dialog').locator('button[type=submit]').click();
  await button(p,'Review due (1)').click();
  await p.getByText(/Card 1 \/ 1/).waitFor();
  await button(p,'Delete this flashcard').click();
  await button(p,'Cancel').click();
  await button(p,'Reveal answer').click();
  await p.getByRole('button',{name:/^Good/}).click();
  await button(p,'Undo last rating').click();
  await button(p,'Back to decks').click();
  await button(p,'Review due (1)').waitFor();
  const row=p.locator('.fc-deck').filter({hasText:'Review due (1)'});
  await row.getByRole('button',{name:/Actions for/}).click();
  await button(p,'Practice all cards').click();
  await button(p,'Back to decks').click();
  for(const deck of await p.locator('.fc-deck').all()){
    await deck.getByRole('button',{name:/Actions for/}).click();
    await p.locator('.fc-menu .resource-top button').click();
    await button(p,'Cancel').click();
    await p.keyboard.press('Escape');
  }
  await p.goto(origin+'/#goals');
  const remove=p.getByRole('button',{name:/^Remove /}).first();
  await remove.click();
  await button(p,'Cancel').click();
  await tab(p,'List').click();
  await p.locator('.gl-row [aria-haspopup=menu]').first().click();
  await p.getByRole('menuitem',{name:'Delete goal'}).click();
  await button(p,'Cancel').click();
});

test('Audit · every note study tool handles missing setup without sending',async t=>{
  const p=await open(t,'notes');
  for(let i=0;i<5;i++){
    await button(p,'Study tools').click();
    const action=p.locator('.note-popover[aria-label="Study tools"] button').nth(i);
    await action.click();
    await p.getByText(/Connect a provider in Pip Settings/).first().waitFor();
    await p.keyboard.press('Escape');
    if(i<4)await p.reload();
  }
});

test('Audit · library spacing, no duplicate empty-state actions and linked settings',async t=>{
  const p=await open(t,'flashcards');
  await p.evaluate(()=>document.fonts.ready);
  for(const [route,selector] of [['flashcards','.fc-deck'],['practice','.practice-row'],['exams','.exam-countdown']]){
    await p.goto(origin+'/#'+route);
    await p.locator(selector).first().waitFor();
    await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,200)));
    const top=Math.round((await p.locator(selector).first().boundingBox()).y);
    console.log(route,'first row',top);
    assert.ok(top>=165&&top<=205);
    const input=p.locator('main input[type=search]').first();
    await input.fill('deliberate-empty-result');
    assert.equal(await p.locator(selector).count(),0);
    assert.equal(await button(p,'Clear filters').count(),1);
    await button(p,'Clear filters').click();
    await p.locator(selector).first().waitFor();
  }
  await button(p,'Import syllabus').click();
  await p.locator('.learning-import input[type=file]').setInputFiles({
    name:'mock.md',mimeType:'text/markdown',buffer:Buffer.from('# Unit 1\nMotion\n')
  });
  assert.equal(await button(p,'Analyze with Pip').isEnabled(),false);
  await button(p,'Pip Settings').click();
  await p.waitForURL('**/#settings');
});

test('Audit · rapid changing routes after pausing focus retain the active view',async t=>{
  const p=await open(t,'dashboard');
  await button(p,'Start quick focus timer').click();
  const nav=p.locator('.study-nav');
  const visit=name=>nav.getByRole('button',{name:new RegExp('^'+name)}).click();
  await visit('Focus Timer');
  await p.locator('main').getByRole('button',{name:/pause/i}).first().click();
  for(let i=0;i<3;i++){
    await visit('Study Planner');
    await visit('Dashboard');
    await p.locator('.pip-stats').waitFor();
    await visit('Subjects');
    await visit('Dashboard');
    await p.locator('.pip-stats').waitFor();
    assert.equal(new URL(p.url()).hash,'#dashboard');
  }
  await visit('Flashcards');
  await p.reload();
  await p.locator('.fc-deck').first().waitFor();
});

test('Audit · goal and milestone cancellation preserves every card',async t=>{
  const p=await open(t,'goals');
  const targets=p.locator('.gl-card button[aria-label^="Remove "], .gl-card button[aria-label^="Delete goal "]');
  const initial=await targets.count();
  assert.ok(initial>1);
  for(const item of await targets.all()){
    await item.click();
    const dialog=p.locator('dialog[open]');
    await dialog.waitFor();
    await button(dialog,'Cancel').click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await targets.count(),initial);
  }
  console.log('Verified goal and milestone cancellation controls',initial);
});

test('Feedback · multiple exam subjects and topics survive reload',async t=>{
  const p=await open(t,'exams');
  await button(p,'Edit exam').click();
  const pick=p.locator('#learning-exSubject');
  await pick.click();
  const choices=p.locator('.exam-edit').getByRole('checkbox');
  assert.equal(await choices.count(),3);
  for(const c of await choices.all())await c.click();
  assert.equal(await pick.innerText(),'All Subjects');
  const field=p.locator('textarea[name=topics]');
  assert.equal(await field.inputValue(),'');
  await field.fill('Vectors\nHeat');
  await button(p,'Save exam').click();
  await p.getByText('Vectors',{exact:true}).first().waitFor();
  await p.reload();
  await button(p,'Edit exam').click();
  assert.equal(await field.inputValue(),'Vectors\nHeat');
  assert.equal(await pick.innerText(),'All Subjects');
  await pick.click();
  await choices.last().click();
  assert.match(await pick.innerText(),/Chemistry \+ Physics/);
  await field.fill('');
  await button(p,'Save exam').click();
  await p.getByText('No topics added yet').waitFor();
  await p.setViewportSize({width:390,height:844});
  await checkWidth(p);
});
test('Feedback · resource buttons and URL input',async t=>{
 const p=await open(t,'notes');
 await button(p,'Create new note').click();
 await button(p,'Files and PDF').click();
 await tab(p,'Files (0)').click();
 await button(p,'Add link').click();
 await p.getByLabel('Resource URL').fill('https://example.org/reference');
 await button(p,'Save link').click();
 await button(p,'Remove link').waitFor();
 await p.setViewportSize({width:360,height:740});
 const panel=p.locator('#note-right-panel');
 assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
});

test('Parity · mobile pickers and keyboard-first card creation',async t=>{
 const p=await open(t,'flashcards');
 await button(p,'Add first card').first().click();
 assert.equal(await p.evaluate(()=>document.activeElement.id),'learning-fcFront');
 const deck=await p.locator('#learning-fcDeck').inputValue();
 await p.locator('#learning-fcFront').fill('Sample');
 await p.locator('#learning-fcBack').fill('Answer');
 await p.locator('dialog button[type=submit]').click();
 assert.equal(await button(p,'Add first card').count(),0);
 assert.ok(deck);
 for(const width of [360,390]){
  await p.setViewportSize({width,height:815});
  for(const route of ['exams','practice']){
   await p.goto(origin+'/#'+route);
   const pick=p.locator('main .resource-picker');
   await pick.click();
   await p.locator('.subject-picker').getByRole('button',{name:/Combined Mathematics/}).click();
   assert.match(await pick.innerText(),/Combined Mathematics/);
   await checkWidth(p);
   await button(p,'Clear filters').first().click();
  }
 }
});
test('Parity · Notes formatting fits phone and opens paragraph tools',async t=>{
 const p=await open(t,'notes');
 await p.setViewportSize({width:390,height:815});
 await button(p,'Open note library').click();
 await button(p,'Create new note').click();
 await tab(p,'Home').click();
 await button(p,'Paragraph tools').click();
 await button(p,'Increase indent').click();
 await p.keyboard.press('Escape');
 for(const mode of ['Home','Insert']){
   await tab(p,mode).click();
   const ribbon=p.locator('.note-commands');
   assert.ok(await ribbon.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 }
});
test('Parity · multi-subject plan scope survives parsing and rejects a removed subject',async()=>{
 const {build}=await import('esbuild');
 const out=await build({entryPoints:['src/assistant/commands.ts'],bundle:true,format:'esm',platform:'node',write:false});
 const commands=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
 const subjects=['chem','phy','math','language'].map(id=>({id,name:id,chapters:[]}));
 const part=commands.parseCommand('/plan '+commands.planMention(subjects.map(s=>s.id))+' Exam prep');
 const selection=commands.resolveCommandScope(part,subjects);
 assert.deepEqual(selection.planSubjects.map(s=>s.id),subjects.map(s=>s.id));
 assert.ok(commands.resolveCommandScope(part,subjects.slice(1)).error);
});

test('Parity · keyboard entry and successful submissions in shared creation windows',async t=>{
 const p=await open(t,'tasks');
 for(const [route,action,id,name] of [['tasks','New task','work-taskTitle','Sample new task'],['goals','New goal','work-goalTitle','Sample new goal'],['subjects','New subject','learning-subCode','TEST24']]){
   await p.goto(origin+'/#'+route);
   await button(p,action).click();
   const dialog=p.locator('dialog[open]');
   await p.locator('#'+id).waitFor();
   assert.equal(await p.evaluate(()=>document.activeElement.id),id);
   await p.locator('#'+id).fill(name);
   if(route==='subjects'){
     await p.locator('#learning-subName').fill('Sample subject');
     await p.locator('#learning-subInstructor').fill('Instructor');
     for(const swatch of await dialog.getByRole('button',{name:/^Color /}).all())await swatch.click();
   }
   await dialog.locator('button[type=submit]').click();
   await dialog.waitFor({state:'hidden'});
   await p.getByText(route==='subjects'?'Sample subject':name,{exact:true}).first().waitFor();
 }
});
test('Parity · exam topics, confirmation, mobile action sheet and empty states',async t=>{
 const p=await open(t,'exams');
 await p.setViewportSize({width:390,height:815});
 await button(p,'Add topics').click();
 await p.locator('.exam-edit textarea').fill('Newton');
 await button(p,'Save exam').click();
 await button(p,'Edit topics').click();
 await button(p,'Close exam editor').click();
 await p.getByText('Newton',{exact:true}).waitFor();
 await button(p,'More exam actions').click();
 await button(p,'Delete exam').click();
 await button(p,'Cancel').click();
 await button(p,'More exam actions').click();
 await button(p,'Delete exam').click();
 await button(p,'Delete').click();
 await p.locator('.exam-countdown').waitFor({state:'hidden'});
 await checkWidth(p);
});
test('Parity · compact Notes entry and invalid link recovery',async t=>{
 const p=await open(t,'notes');
 await button(p,'Create new note').click();
 await button(p,'Files and PDF').click();
 await tab(p,'Files (0)').click();
 const chooser=p.waitForEvent('filechooser');
 await p.getByRole('button',{name:/Drop files here/}).click();
 await (await chooser).setFiles([]);
 await button(p,'Add link').click();
 await p.getByLabel('Resource URL').fill('not a valid address');
 await button(p,'Save link').click();
 await p.locator('#note-link-error').waitFor();
 await button(p,'Cancel').click();
 await button(p,'Close files dialog').click();
 await button(p,'Files and PDF').waitFor();
});
