const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const readPhone = require('../../mobile/perf/read-phone.cjs');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4182/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(20000);
    const tap = name => page.getByRole('button', { name, exact: true }).click();
    const dial = () => page.locator('.ft-dial [role=timer]').innerText();
    const read = () => page.evaluate(readPhone);
    await page.clock.install({ time: new Date('2026-01-02T11:00:00Z') });
    await page.goto(url);
    await tap('Notifications');
    await page.getByLabel(/Show after 15 seconds/).uncheck();
    await tap('Focus');
    await page.clock.pauseAt(new Date('2026-01-02T11:02:00Z'));
    await tap('15 minutes');
    await tap('Start focus');
    await page.clock.fastForward(904000);
    await tap('Pause');
    assert.equal(await dial(), '+00:04');
    await page.clock.fastForward(120000);
    await tap('Resume');
    await page.clock.fastForward(5000);
    assert.equal(await dial(), '+00:09');
    await tap('Complete');
    await page.getByRole('button', { name: 'Start focus' }).waitFor();
    const saved = await read();
    assert.equal(saved.logs.length, 1);
    assert.equal(saved.logs[0].ms, 909000);
    assert.equal(saved.timer, null);
    await page.reload();
    await page.getByRole('button', { name: 'Focus', exact: true }).waitFor();
    assert.deepEqual((await read()).logs, saved.logs);
    console.log('Overtime excludes the two-minute pause and survives reload as one 909-second record');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
