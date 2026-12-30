// Production standalone build with a disposable profile and a local Android bridge.
import assert from 'node:assert/strict';
import { fixture, origin } from '../../mobile/perf/fixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 0, 0);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.AndroidUpdates = { installed: () => '{}' };
    window.StudyFlowLan = { request(id) {
      dispatchEvent(new CustomEvent('studyflow-workspace', { detail: { id } }));
    } };
  });
  await page.goto(origin);
  const button = name => page.getByRole('button', { name, exact: true });
  const back = async () => assert.equal(await page.evaluate(() => window.studyFlowBack()), true);
  const picker = page.getByRole('combobox', { name: /Focus session/ });
  const options = page.getByRole('listbox');
  await button('Continue without pairing').press('Enter');
  for (const dismiss of [back, () => page.keyboard.press('Escape')]) {
    await picker.press('Enter');
    await options.waitFor();
    await dismiss();
    await options.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('#intro .sf-picker'));
  }
  await back();
  await page.locator('#intro-stage:focus', { hasText: 'Welcome to StudyFlow' }).waitFor();
  await button('Continue without pairing').click();
  await button('Skip for now').click();

  const more = button('More');
  const menu = page.locator('dialog.ws-menu');
  await more.waitFor();
  // Pause at the first rendered style. Changing either preference must stop
  // already-running transitions without waiting for a transitionend.
  const pause = async (selector, trigger) => page.evaluate(async ([selector, trigger]) => {
    document.querySelector(trigger).click();
    await new Promise(requestAnimationFrame);
    const target = document.querySelector(selector);
    return target.getAnimations().map(animation => {
      animation.pause();
      return animation.transitionProperty;
    });
  }, [selector, trigger]);
  const idle = async element => assert.deepEqual(await element.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.opacity, style.transform, node.getAnimations({ subtree: true }).length];
  }), ['1', 'none', 0]);
  assert.ok((await pause('dialog.ws-menu[open]', 'nav [aria-haspopup=dialog]')).includes('transform'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await idle(menu);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await idle(menu);
  await back();
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await more.evaluate(node => node === document.activeElement));

  await button('Settings').click();
  const current = 'main[data-page=Settings]:not([hidden])';
  assert.ok((await pause(current, current + ' [aria-label=General]')).includes('opacity'));
  await page.getByLabel('Reduce motion').check();
  await page.locator('.phone[data-motion=true]').waitFor();
  await idle(page.locator(current));
  await more.press('Enter');
  await menu.waitFor();
  await idle(menu);
  await page.setViewportSize({ width: 740, height: 340 });
  await page.mouse.click(10, 150);
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await more.evaluate(node => node === document.activeElement));
  assert.deepEqual(errors, []);
  console.log('PASS onboarding picker Back and Escape, live OS/app reduction, landscape backdrop and focus');
} finally {
  await browser.close();
}
