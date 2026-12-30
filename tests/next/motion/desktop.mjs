// Run against the built Offline shell. Never attach a real workspace.
import assert from 'node:assert/strict';
import { desktop } from './perf-fixtures.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const origin = 'http://127.0.0.1:' + (process.env.DESKTOP_PORT || 4279);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await desktop(page, { count: 100, preferences: { focusAlwaysOnTop: false } });
  const epoch = Date.parse('2026-12-17T10:48:00Z');
  await page.clock.setFixedTime(epoch);
  await page.goto(origin);
  const button = name => page.getByRole('button', { name, exact: true });
  const focused = async control => assert.ok(await control.evaluate(el => el === document.activeElement));
  const nav = name => page.getByRole('navigation').getByRole('button', { name });
  const palette = page.locator('.sf-palette');
  const search = button('Search workspace (Ctrl+K)');
  const idle = async control => assert.deepEqual(await control.evaluate(el =>
    [getComputedStyle(el).opacity, getComputedStyle(el).translate, el.getAnimations().length]), ['1', 'none', 0]);
  await search.waitFor();

  // A change in width must settle in the first frame, with no trailing reflows.
  const widths = await page.evaluate(async () => {
    const toggle = document.querySelector('[aria-label="Collapse sidebar"]');
    const rail = toggle.closest('aside');
    const samples = [];
    for (let i = 0; i < 4; i++) {
      toggle.click();
      const seen = new Set();
      const start = performance.now();
      do {
        await new Promise(requestAnimationFrame);
        seen.add(rail.clientWidth);
      } while (performance.now() - start < 250);
      samples.push([...seen]);
    }
    return samples;
  });
  assert.deepEqual(widths, [[60], [232], [60], [232]]);

  // Hold animations indefinitely. No closing, saving or routing action may wait.
  const cdp = await page.context().newCDPSession(page);
  const rate = playbackRate => cdp.send('Animation.setPlaybackRate', { playbackRate });
  await rate(0);
  await search.press('Enter');
  await focused(palette.locator('input'));
  assert.ok(await palette.evaluate(el => el.getAnimations().some(a => a.transitionProperty === 'translate')));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await idle(palette);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await idle(palette);
  await page.keyboard.press('Shift+Tab');
  assert.ok(await page.evaluate(() => !document.activeElement.closest('main, aside')));
  await page.keyboard.press('Escape');
  await focused(search);

  await search.press('Enter');
  await page.keyboard.press('Tab');
  await focused(button('Close command palette'));
  await page.keyboard.press('Enter');
  await focused(search);
  await page.keyboard.press('Control+k');
  await palette.locator('input').fill('Create New Task');
  await page.keyboard.press('Enter');
  const title = page.locator('#work-taskTitle');
  await focused(title);
  await title.fill('One keyboard action');
  await title.press('Enter');
  await title.waitFor({ state: 'hidden' });
  await focused(search);
  await nav(/^Tasks/).press('Enter');
  await page.locator('.work-tasks').waitFor();
  assert.equal(await page.getByText('One keyboard action', { exact: true }).count(), 1);
  await nav('Dashboard').press('Enter');
  await nav(/^Tasks/).press('Enter');
  assert.equal(await page.locator('main .sf-route').count(), 1);
  await button('Settings').press('Enter');
  const reduced = page.getByRole('switch', { name: 'Reduce motion' });
  await reduced.press('Space');
  await page.locator('.sf-workspace[data-motion=reduced]').waitFor();
  await idle(page.locator('.sf-route'));
  await page.keyboard.press('Control+k');
  await idle(palette);
  await page.keyboard.press('Escape');
  await focused(reduced);
  await reduced.press('Space');
  await rate(1);
  for (const name of ['App language', 'Schedule time zone']) {
    const picker = page.getByRole('combobox', { name, exact: true });
    await picker.press('Enter');
    await focused(page.locator('.sf-panel input'));
    await page.keyboard.press('Escape');
    await focused(picker);
  }

  await nav('Study Planner').press('Enter');
  const planner = page.locator('.planner');
  await planner.waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.planner[data-reduced-motion=true]').waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.planner[data-reduced-motion=false]').waitFor();
  await button('Schedule Block').press('Enter');
  await planner.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await focused(button('Schedule Block'));

  await page.setViewportSize({ width: 760, height: 440 });
  const tools = button('Calendar, subject filters and tasks');
  await tools.press('Enter');
  await focused(button('Close planning tools'));
  await page.keyboard.press('Escape');
  await focused(tools);
  const menu = button('Open navigation menu');
  await menu.press('Enter');
  await focused(button('StudyFlow dashboard'));
  await page.keyboard.press('Escape');
  await focused(menu);
  await menu.press('Enter');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.sf-nav-drawer').waitFor({ state: 'hidden' });

  // Simulate a suspension with wall time advancing while another route is open.
  await nav('Focus Timer').press('Enter');
  const primary = page.locator('#ft-primary');
  await primary.press('Enter');
  await page.locator('#ft-primary', { hasText: 'Pause' }).waitFor();
  await nav('Dashboard').press('Enter');
  const visibility = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await visibility(true);
  await page.clock.setFixedTime(epoch + 90_000);
  await visibility(false);
  await nav('Focus Timer').press('Enter');
  await page.getByText('01:30 elapsed', { exact: true }).waitFor();
  await idle(page.getByTestId('focus-timer-readout'));
  await primary.press('Enter');
  await page.clock.setFixedTime(epoch + 180_000);
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await page.getByText('01:30 elapsed', { exact: true }).waitFor();
  await rate(0);
  await button('Complete').press('Enter');
  const summary = page.getByRole('dialog', { name: 'Focus Session Summary' });
  await summary.waitFor();
  assert.ok(await summary.evaluate(el => el.contains(document.activeElement)));
  await button('Rate focus 4 out of 5').press('Enter');
  await button('Save & Start Break').press('Enter');
  await summary.waitFor({ state: 'hidden' });
  await page.locator('.ft-phase', { hasText: 'Study break' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS sidebar widths, keyboard, motion cancellation, single save, rapid routes, drawer, focus clock');
} finally {
  await browser.close();
}
