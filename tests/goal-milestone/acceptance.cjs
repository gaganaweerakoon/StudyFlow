// Real Tasks and Goals routes; the mounted app and a new process read ordinary local IndexedDB.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.GOAL_MILESTONE_ORIGIN || 'http://127.0.0.1:4460';
const title = 'Proportional fixture goal';
const first = '2028-02-29T10:00:00.000Z';
const second = '2028-02-29T11:00:00.000Z';
const third = '2028-02-29T12:00:00.000Z';
const extra = 'Extra standalone milestone';
const created = 'New linked fixture task';
const manual = 'Independent manual fixture goal';
const existing = 'Existing link fixture goal';
const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' });
const history = p => p.getByRole('heading', { name: 'Goal Achievement History' }).locator('xpath=../..');
const dialog = p => p.getByRole('dialog', { name: 'Add Milestone', exact: true });
const goal = (row, id = 'fixture-meter') => row?.data.goals.find(g => g.id === id);
const disk = p => p.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('studyflow-browser-workspaces', 1);
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction('account-workspaces', 'readonly');
    const read = tx.objectStore('account-workspaces').get('synthetic-goal-milestone');
    tx.oncomplete = () => { db.close(); resolve(read.result); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  };
}));
async function waitForDisk(p, match, label) {
  for (let i = 0; i < 120; i++) {
    const row = await disk(p);
    if (match(row)) return row;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw Error('Timed out waiting for ' + label);
}
async function openComposer(p, name) {
  const expand = button(p, 'Expand ' + name);
  if (await expand.count()) await expand.click();
  const row = button(p, 'Collapse ' + name).locator('xpath=../../..');
  await button(row, /^add milestone$/i).click();
  await dialog(p).waitFor({ state: 'visible' });
}
async function addStandalone(p, title, label, cancel = false) {
  await openComposer(p, title);
  await dialog(p).getByPlaceholder('e.g., Complete Chapter 4 problem review').fill(label);
  await button(dialog(p), cancel ? 'Cancel' : 'Add Milestone').click();
}
async function createLinked(p, title, label, cancel = false) {
  await openComposer(p, title);
  await dialog(p).getByRole('tab', { name: 'New Task' }).click();
  await dialog(p).getByPlaceholder('Also added to Tasks and linked here...').fill(label);
  await button(dialog(p), cancel ? 'Cancel' : 'Create & Link Task').click();
}
async function go(p, route) {
  await button(p, 'Fixture ' + route).click();
  if (route === 'Goals') {
    await history(p).waitFor({ state: 'visible' });
    const list = button(p.getByRole('group', { name: 'Goals view mode' }), 'List');
    if (await list.getAttribute('aria-pressed') !== 'true') await list.click();
  } else {
    await p.getByRole('heading', { name: 'Tasks', exact: true }).first().waitFor({ state: 'visible' });
  }
}
async function checkLive(p, percent, complete, done, total) {
  const chevron = button(p, new RegExp('^(Expand|Collapse) ' + title + '$'));
  const row = chevron.locator('xpath=../..');
  await row.getByText(percent + '%', { exact: true }).waitFor({ state: 'visible' });
  await row.getByText(new RegExp('^' + done + '\\s*/\\s*' + total + '(?: milestones)?$')).waitFor({ state: 'visible' });
  await row.getByText(complete ? 'Completed' : 'In progress', { exact: true }).waitFor({ state: 'visible' });
  await history(p).getByText(title, { exact: true }).waitFor({ state: complete ? 'visible' : 'detached' });
}
async function main() {
  assert.match(origin, /^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'studyflow-goal-milestone-'));
  const api = [];
  let context;
  const launch = async (time = first) => {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.PIP_CHROMIUM, args: ['--no-sandbox'],
      timezoneId: 'UTC', viewport: { width: 1440, height: 950 }, serviceWorkers: 'block',
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith('/api/')) { api.push(url.pathname); return route.abort(); }
      return route.fallback();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date(time));
    await page.goto(origin + '/tests/goal-milestone/fixture.html');
    await page.getByTestId('goal-milestone-ready').waitFor({ state: 'attached' });
    return page;
  };
  try {
    let p = await launch();
    await go(p, 'Tasks');
    const seed = await disk(p);
    for (const name of ['First linked task', 'Second linked task']) {
      await button(p, 'Toggle completion for "' + name + '"').click();
    }
    const completed = await waitForDisk(p, row => goal(row)?.completedAt === first, 'completion of both linked Tasks');
    assert.equal(goal(completed).current, 100);
    await go(p, 'Goals');
    await checkLive(p, 100, true, 2, 2);

    const beforeCancel = await waitForDisk(p, row => row?.data.preferences.goalsPrefs?.viewMode === 'list', 'list preference save');
    await addStandalone(p, title, 'Cancelled standalone', true);
    await createLinked(p, title, 'Cancelled task', true);
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await disk(p), beforeCancel, 'Cancel leaves the exact durable row unchanged');
    await addStandalone(p, title, extra);
    let row = await waitForDisk(p, r => goal(r)?.milestones.length === 3, 'standalone append');
    if (process.env.CHECK_UNCHANGED_BASE === '1') {
      assert.equal(goal(row).current, 100);
      assert.equal(goal(row).completedAt, first);
      await checkLive(p, 100, true, 2, 3);
      await button(p, new RegExp('^' + extra)).click();
      await waitForDisk(p, r => goal(r)?.milestones[2].done, 'completion of standalone item');
      await createLinked(p, title, created);
      row = await waitForDisk(p, r => goal(r)?.milestones.length === 4, 'create and link append');
      assert.equal(goal(row).current, 100);
      assert.equal(goal(row).completedAt, first);
      await checkLive(p, 100, true, 3, 4);
      console.log('BASELINE REPRODUCED: existing completed tasks, two first-party add paths kept 100%, Completed and stale achievement despite unfinished milestones.');
      return;
    }
    assert.equal(goal(row).current, 67);
    assert.equal(goal(row).completedAt, undefined);
    await checkLive(p, 67, false, 2, 3);
    await context.close(); context = undefined;
    p = await launch(second);
    await go(p, 'Goals');
    await checkLive(p, 67, false, 2, 3);
    await button(p, 'Expand ' + title).click();
    await button(p, new RegExp('^' + extra)).click();
    row = await waitForDisk(p, r => goal(r)?.completedAt === second, 'new standalone completion timestamp');
    await checkLive(p, 100, true, 3, 3);

    await createLinked(p, title, created);
    row = await waitForDisk(p, r => goal(r)?.milestones.length === 4, 'create and link append');
    const newTask = row.data.tasks.find(task => task.title === created);
    assert.equal(newTask.status, 'todo');
    assert.equal(goal(row).milestones[3].taskId, newTask.id);
    assert.equal(goal(row).current, 75);
    assert.equal(goal(row).completedAt, undefined);
    await checkLive(p, 75, false, 3, 4);
    await context.close(); context = undefined;
    p = await launch(third);
    await go(p, 'Goals');
    await checkLive(p, 75, false, 3, 4);
    await go(p, 'Tasks');
    await button(p, 'Toggle completion for "' + created + '"').click();
    row = await waitForDisk(p, r => goal(r)?.completedAt === third, 'newly linked task becomes done');
    assert.equal(row.data.tasks.find(task => task.id === newTask.id).status, 'done');
    await go(p, 'Goals');
    await checkLive(p, 100, true, 4, 4);

    await addStandalone(p, manual, 'Optional discrete milestone');
    row = await waitForDisk(p, r => goal(r, 'fixture-manual')?.milestones.length === 1, 'independent manual goal append');
    assert.deepEqual({ ...goal(row, 'fixture-manual'), milestones: [] }, goal(seed, 'fixture-manual'));
    await openComposer(p, existing);
    await dialog(p).getByRole('tab', { name: 'Existing Task' }).click();
    await dialog(p).getByRole('searchbox', { name: 'Search existing tasks' }).fill('Previously completed task');
    await button(dialog(p), /^Previously completed task/).click();
    await dialog(p).getByText('No matching unlinked tasks.', { exact: true }).waitFor({ state: 'visible' });
    await button(dialog(p), 'Close add milestone popup').click();
    row = await waitForDisk(p, r => goal(r, 'fixture-existing-link')?.completedAt === third, 'existing completed task credit');
    assert.equal(goal(row, 'fixture-existing-link').milestones.length, 1);
    assert.equal(goal(row, 'fixture-existing-link').milestones[0].taskId, 'fixture-existing');
    assert.deepEqual(goal(row, 'fixture-unrelated'), goal(seed, 'fixture-unrelated'));
    assert.equal(row.data.tasks.length, seed.data.tasks.length + 1);
    await context.close(); context = undefined;
    p = await launch(third);
    await go(p, 'Goals');
    await checkLive(p, 100, true, 4, 4);
    assert.deepEqual(goal(await disk(p)), goal(row));
    assert.deepEqual(api, [], 'no provider traffic');
    console.log('PASS actual Tasks and Goals: linked Tasks complete, standalone and newly-created milestones reopen, actual history and durable reopen/recompletion agree; Cancel, existing link, manual and unrelated goals stay correct.');
  } finally {
    await context?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
