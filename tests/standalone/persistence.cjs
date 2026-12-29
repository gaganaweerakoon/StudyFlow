// Exercise the actual built Android web entry in Chromium with a synthetic
// native notification bridge. This is not an Android system-alarm test.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4174/';
async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    const unexpected = [];
    await context.route('**/*', (route) => {
      if (route.request().url().startsWith(url)) return route.continue();
      unexpected.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript(() => {
      window.alarms = [];
      window.permission = false;
      window.StudyFlowAlarms = {
        status: () => JSON.stringify({ notifications: window.permission }),
        enableNotifications: () => {
          window.permission = true;
          window.dispatchEvent(new Event('studyflow-reminders-refresh'));
        },
        replace: value => {
          const entries = JSON.parse(value);
          window.alarms.push(entries);
          if (entries.length && !window.refused) {
            window.refused = true;
            return 0; // AlarmManager scheduled none of the requested reminders.
          }
          return entries.length;
        },
      };
    });
    const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
    const db = (page) => page.evaluate(require('../mobile/perf/read-phone.cjs'));
    const page = await context.newPage();
    await page.goto(url);
    await button(page, 'Focus').waitFor();
    assert.equal((await db(page)).tasks.length, 0);
    assert.equal((await db(page)).notifications, false);
    await page.waitForFunction(() => window.alarms.at(-1)?.length === 0);
    assert.deepEqual(await page.evaluate(() => window.alarms), [[]]);

    await button(page, 'Notifications').click();
    // A slow second renderer must not let the idle saver cover either tab.
    await page.getByLabel(/Show after 15 seconds of inactivity/).uncheck();
    await page.getByRole('checkbox', { name: 'Study, focus and break reminders' }).check();
    await page.getByLabel('Sound alerts and focus chimes').uncheck();
    await button(page, 'Allow Android notifications').click();
    await page.getByText('Android notifications: allowed').waitFor();

    await button(page, 'Focus').click();
    await button(page, /^Session setup/).click();
    await page.getByLabel('Session name').fill('Private focus title never shown in Android alerts');
    await button(page, 'Apply').click();
    await button(page, 'Start focus').click();
    await page.waitForFunction(() => window.alarms.at(-1)?.[0]?.title === 'Focus target reached');
    assert.equal((await db(page)).timer.mode, 'focus');
    const first = (await page.evaluate(() => window.alarms.at(-1)))[0];
    assert.equal(first.exact, false);
    assert.equal(first.silent, true);
    assert.ok(!JSON.stringify(first).includes('Private focus'));
    // Android emits this event on resume even when permission is unchanged.
    await page.evaluate(() => window.dispatchEvent(new Event('studyflow-reminders-refresh')));
    await page.waitForFunction(() => window.alarms.filter(entries => entries.length).length === 2, null, {timeout: 5000});
    assert.deepEqual(await page.evaluate(() => window.alarms.at(-1)), [first]);
    await page.evaluate(() => window.dispatchEvent(new Event('studyflow-reminders-refresh')));
    assert.equal(first.time, (await db(page)).timer.since + (await db(page)).timer.target);

    await button(page, 'Pause').click();
    await page.waitForFunction(() => window.alarms.at(-1)?.length === 0);
    assert.equal(await page.evaluate(() => window.alarms.filter(entries => entries.length).length), 2);
    assert.equal((await db(page)).timer.mode, 'paused');
    await button(page, '5 min break').click();
    await page.waitForFunction(() => window.alarms.at(-1)?.[0]?.title === 'Your break has ended');
    assert.equal((await db(page)).timer.mode, 'break');
    await button(page, 'End break').click();
    await page.waitForFunction(() => window.alarms.at(-1)?.[0]?.title === 'Focus target reached');

    // Second tab starts on the same revision, then tries to overwrite a newer change.
    const stale = await context.newPage();
    await stale.goto(url);
    await button(stale, 'Settings').click();
    await button(stale, 'Appearance').click();
    await button(page, 'Pause').click();
    await page.waitForFunction(() => window.alarms.at(-1)?.length === 0);
    await button(stale, 'Midnight').click();
    await stale.getByText('Not saved. Check storage or another open window.').waitFor();
    assert.equal((await db(page)).theme, 'light');
    assert.equal((await db(page)).timer.mode, 'paused');
    await stale.close();

    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(url);
    await button(reopened, 'Focus').click();
    await button(reopened, 'Resume').waitFor();
    const saved = await db(reopened);
    assert.equal(saved.timer.mode, 'paused');
    assert.equal(saved.notifications, true);
    assert.equal(unexpected.length, 0);
    console.log('Android web entry: fresh data, opt-in, committed reminders, pause/break/resume, stale-window protection, offline asset-only load and renderer reopen passed.');
  } finally {
    await browser.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
