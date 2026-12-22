// Serve dist with SPA fallback on loopback. Use a clean Chromium profile only.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4173/mobile';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/(mobile)?$/);
const web = url.endsWith('/mobile');
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  });
  let p,
    failures = [],
    requests = [];
  context.on('request', (r) => {
    if (
      !r.url().startsWith(new URL(url).origin + '/') ||
      /latest|companion|pairing|sync|relay|updater/i.test(r.url())
    )
      requests.push(r.url());
  });
  const open = async () => {
    p = await context.newPage();
    p.setDefaultTimeout(Number(process.env.STUDYFLOW_QA_TIMEOUT || '6000'));
    p.on('pageerror', (e) => failures.push(e.message));
    p.on('dialog', (d) => d.accept());
    p.on('console', (msg) => {
      if (msg.type() === 'error') console.warn(msg.text().slice(0, 180));
    });
    await p.goto(url);
    await p.getByRole('navigation').waitFor();
  };
  const main = () => p.locator('main:visible');
  const click = (name) => p.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const nav = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true });
  const v8 = () => nav('Home').count().then(Boolean);
  const menu = async (name) => {
    await nav('More').click();
    return p.getByRole('dialog', { name: 'More in StudyFlow' }).getByRole('button', { name, exact: true }).click();
  };
  const studyDestination = async (name) => {
    if (await v8()) return menu(name);
    await nav('Study').click();
    return click(new RegExp('^' + name));
  };
  const moreDestination = async (name) => {
    if (await v8()) return menu(name);
    await nav('More').click();
    return click(new RegExp('^' + name));
  };
  const field = (name) => main().getByLabel(name, { exact: typeof name === 'string' });
  const fill = (name, v) => field(name).fill(v);
  const see = (text) =>
    main()
      .getByText(text, { exact: typeof text === 'string' })
      .first()
      .waitFor();
  const shot = async (name) => {
    await p.evaluate(() => document.fonts.ready);
    if (process.env.SHOTS)
      await p.screenshot({ path: process.env.SHOTS + '/' + (web ? '' : 'bundle-') + name + '.png' });
  };
  const idle = () =>
    p.waitForFunction(
      () => !document.querySelector('[role=alert]') && !document.body.innerText.includes('Saving…'),
    );
  const restart = async () => {
    await idle();
    await p.close();
    await open();
  };
  try {
    await open();
    if (web) {
      await p.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await context.setOffline(true);
      await restart();
    }
    await shot('fresh');
    await moreDestination('Subjects');
    await click('Add subject');
    await fill('Subject name', 'Biology');
    await fill('New Syllabus', 'Photosynthesis');
    await click('Add item');
    await click('Save');
    await see('Biology');
    await nav((await v8()) ? 'Home' : 'Today').click();
    await click('Add task');
    await fill('Task name', 'Study chloroplasts');
    await field(/^Subject/).selectOption({ label: 'Biology' });
    await click('Save task');
    await click('Edit Study chloroplasts');
    await fill(/Start time/, '15:30');
    await click('Save task');
    await shot('today');
    if (await v8()) await menu('Planner'); else await nav('Plan').click();
    await click('Week');
    await shot('week');
    await click('Start Study chloroplasts');
    await p.waitForTimeout(1550);
    await click('Pause');
    await shot('focus');
    await click('Resume');
    await click(/Take .*break/);
    await click('End break');
    await restart();
    await click('Focus');
    await field('Complete linked task').check();
    await click('Finish & save');
    await click(/^Focus history/);
    await see(/Study chloroplasts/);
    await shot('history');
    await moreDestination('Analytics');
    await see(/1 session/);
    await shot('analytics');
    await restart();
    await click('Focus');
    await click(/^Focus history/);
    await see(/Study chloroplasts/);
    console.log('planning, timer, restart, history and analytics OK');
    await studyDestination('Notes');
    await click('New note');
    await fill('Note title', 'Cell energy');
    await fill(/Markdown/, '**Energy** $x^2$');
    await p.setViewportSize({ width: 360, height: 405 });
    await field(/Markdown/).focus();
    await shot('keyboard');
    await p.setViewportSize({ width: 360, height: 800 });
    await click('Back');
    await click(/^Resume draft/);
    await click('Preview');
    await main().locator('.katex').first().waitFor();
    const blank = await context.newPage();
    await blank.setContent('<h1>Photosynthesis</h1>');
    const pdf = await blank.pdf();
    await blank.close();
    await field(/Attach a PDF/).setInputFiles({
      name: 'cells.pdf',
      mimeType: 'application/pdf',
      buffer: pdf,
    });
    await click('Pen');
    const paper = main().locator('.paper svg');
    await paper.scrollIntoViewIfNeeded();
    const box = await paper.boundingBox();
    await p.mouse.move(box.x + 20, box.y + 25);
    await p.mouse.down();
    await p.mouse.move(box.x + 95, box.y + 30, { steps: 5 });
    await p.mouse.up();
    await paper.locator('polyline').waitFor();
    await shot('annotation');
    await click('Save note');
    await click(/^Cell energy/);
    await main().locator('.paper polyline').waitFor();
    await shot('note');
    await studyDestination('Flashcards');
    await fill('Deck name', 'Plants');
    await click('Create deck');
    await click('Add card');
    await fill('Front', 'Site of photosynthesis?');
    await fill('Back', 'Chloroplast');
    await click('Save card');
    await click('Review 1 due');
    await click('Show answer');
    await shot('cards');
    await click('Good');
    await see('Review complete');
    await studyDestination('Practice tests');
    await click('Create test');
    await fill('Test name', 'Biology 1');
    await fill('Question 1', 'Name the pigment.');
    await fill('Correct answer', 'Chlorophyll');
    await click('Save test');
    await click('Start test');
    await fill('Your answer', 'Chlorophyll');
    await click('Back');
    await click('Resume');
    await click('Submit test');
    await click(/^Biology 1 · 1/);
    await see('Score 1/1');
    await shot('results');
    console.log('draft, math, PDF, cards and test OK');
    if (await v8()) await nav('Pip').click(); else await moreDestination('Pip');
    await click('New conversation');
    await fill('Message Pip', 'Add task: Read a chapter');
    await click('Send');
    await click('Apply task');
    await see((await v8()) ? 'Task added' : 'applied');
    await moreDestination('Settings');
    await field('Settings section').selectOption('1');
    await field(/^Theme/).selectOption('dark');
    await field('Settings section').selectOption('4');
    const download = p.waitForEvent('download');
    await click('Export backup');
    const file = await (await download).path();
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(json.logs.length, 1);
    assert.equal(json.cards[0].reviewCount, 1);
    assert.equal(json.attempts[0].score, 1);
    assert.equal(json.notes[0].assets[0].ink.length, 1);
    await click('Erase workspace');
    await moreDestination('Settings');
    await field('Settings section').selectOption('4');
    await field('Restore phone backup').setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: fs.readFileSync(file),
    });
    await click('Replace local data');
    await main().getByText(/Read a chapter/).first().waitFor();
    await restart();
    await see(/Read a chapter/);
    await shot('restored');
    await studyDestination('Notes');
    await click(/^Cell energy/);
    await main().locator('.paper polyline').waitFor();
    assert.deepEqual(failures, []);
    assert.deepEqual(requests, []);
    console.log('Pip, backup, restore and network isolation OK', url);
  } catch (e) {
    console.log(failures, requests, (await p.locator('body').innerText()).slice(-500));
    await shot('failure');
    throw e;
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
