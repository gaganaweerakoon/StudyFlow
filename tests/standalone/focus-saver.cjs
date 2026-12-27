// Run against the built standalone entry with a controllable Android activity lifecycle.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const url = process.env.PHONE_URL || 'http://127.0.0.1:4174/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);

async function testLaunch(browser) {
  const p = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  p.setDefaultTimeout(5000);
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(() => {
    window.launches = [];
    window.StudyFlowDisplay = { keepAwake(on) { window.awake = on; } };
    window.FocusDisplay = {
      sync(raw) { window.display = JSON.parse(raw); },
      show() { window.launches.push(window.display); },
    };
  });
  const tap = name => p.getByRole('button', { name, exact: true }).tap();
  const screen = p.getByRole('dialog', { name: 'Focus screensaver' });
  const lifecycle = event => p.evaluate(name => window.dispatchEvent(new Event(name)), event);
  const count = () => p.evaluate(() => window.launches.length);
  await p.clock.install({ time: new Date('2026-01-02T11:00:00Z') });
  await p.goto(url);
  await tap('Focus');
  await p.clock.pauseAt(new Date('2026-01-02T11:01:00Z'));
  await tap('Start focus');
  await p.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  assert.equal(await p.evaluate(() => window.awake), true);
  await p.clock.fastForward(14999);
  assert.equal(await count(), 0);
  await p.clock.fastForward(1);
  assert.equal(await count(), 1);
  // A native launch pauses the WebView. No second saver should appear on return.
  await lifecycle('studyflow-app-pause');
  assert.equal(await p.evaluate(() => window.awake), false);
  await p.clock.fastForward(20000);
  await lifecycle('studyflow-app-resume');
  await p.clock.fastForward(2000);
  assert.equal(await screen.count(), 0);
  assert.equal(await count(), 1);

  // Hold the actual touch target, then simulate a silently refused Android launch.
  const dial = await p.locator('.ft-dial').boundingBox();
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart',
    touchPoints: [{ x: dial.x + dial.width / 2, y: dial.y + dial.height / 2 }] });
  await p.clock.fastForward(3000);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal(await count(), 2);
  await p.clock.fastForward(1500);
  await screen.waitFor();
  await p.keyboard.press('Escape');
  await screen.waitFor({state:'hidden'});
  await tap('5 min break');
  await p.clock.fastForward(15000);
  assert.equal(await count(), 3);
  await p.clock.fastForward(1500);
  await screen.getByText('Break remaining').waitFor();
  await p.keyboard.press('Escape');
  await screen.waitFor({state:'hidden'});
  await tap('Pause break');
  await p.clock.fastForward(20000);
  assert.equal(await count(), 3);
  assert.equal(await p.evaluate(() => window.awake), false);
  await p.evaluate(() => { window.FocusDisplay.show = () => { throw Error('bridge unavailable'); }; });
  await tap('Screensaver');
  await screen.getByText('Break paused').waitFor();
  assert.deepEqual(errors, []);
  await p.close();
  console.log('PASS idle launch, native pause, dial hold, refused launch, break and manual fallback');
}

async function test() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/chromium',
    args: ['--no-sandbox'],
  });
  try {
    await testLaunch(browser);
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
