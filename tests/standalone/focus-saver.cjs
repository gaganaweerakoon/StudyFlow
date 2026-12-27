// Run against the built standalone entry. The injected bridges only observe display snapshots.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4174/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(8000);
    await p.addInitScript(() => {
      window.StudyFlowWidget = { update(raw) { window.widget = JSON.parse(raw).focus; } };
      window.FocusDisplay = { sync(raw) { window.display = JSON.parse(raw); }, show() {} };
    });
    const button = name => p.getByRole('button', { name, exact: true });
    const dial = p.locator('.ft-dial [role=timer]');
    const screen = p.getByRole('dialog', { name: 'Focus screensaver' });
    const shot = async name => {
      if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/break-' + name + '.png' });
    };
    const open = async () => {
      await p.evaluate(() => window.dispatchEvent(new Event('studyflow-saver')));
      await screen.waitFor();
    };
    await p.clock.install({ time: new Date('2026-01-02T11:00:00Z') });
    await p.goto(url);
    await button('Focus').click();
    await p.clock.pauseAt(new Date('2026-01-02T11:01:00Z'));
    await button('Start focus').click();
    await p.clock.fastForward(733000);
    await button('5 min break').click();
    await p.clock.fastForward(5000);
    await button('Pause break').click();
    await p.waitForFunction(() => window.display?.rest && window.display.paused && window.widget?.phase === 'break_paused', null, {polling: 50});
    const {display, widget} = await p.evaluate(() => ({display: window.display, widget: window.widget}));
    assert.equal(display.spent, 733000);
    assert.deepEqual(display.rest, {total:300000, remaining:295000});
    assert.equal(widget.seconds, 295);
    assert.equal(widget.total, 300);
    assert.equal(widget.running, false);
    await p.clock.fastForward(10000);
    assert.equal(await dial.textContent(), '04:55');
    await shot('dial');
    await button('Home').click();
    await button('Break paused · 04:55').waitFor();
    await button('Focus').click();

    // Exercise the browser fallback too, including changes while the saver is already open.
    await p.evaluate(() => delete window.FocusDisplay);
    await open();
    assert.equal(await screen.getByRole('timer').textContent(), '04:55');
    assert.equal(await screen.locator('b').textContent(), '12:13');
    await screen.getByText('Break paused').waitFor();
    await shot('saver');
    await p.evaluate(() => document.querySelector('.ft-controls .ft-outline').click());
    await screen.getByText('Break remaining').waitFor();
    await p.clock.fastForward(3000);
    await screen.getByText('04:52').waitFor();
    await p.setViewportSize({width: 740, height: 360});
    await shot('landscape');
    await p.clock.fastForward(292000);
    await screen.getByText('Focus paused').waitFor();
    assert.equal(await screen.getByRole('timer').textContent(),'12:13');
    await p.keyboard.press('Escape');
    await screen.waitFor({state:'hidden'});
    await button('Resume').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS break countdown, paused snapshots, mini timer, open screensaver, expiry and frozen study time');
  } finally { await browser.close(); }
}
test().catch(e => { console.error(e); process.exitCode=1; });
