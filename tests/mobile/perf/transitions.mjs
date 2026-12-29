// Production bundle with an offline native-shaped bridge. Measure from click
// to a usable control on an animation frame. No Android compositor claims.
import assert from 'node:assert/strict';
import { fixture, origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  for (const reducedMotion of ['reduce', 'no-preference']) {
    const page = await fixture(browser, 1000, 0);
    page.setDefaultTimeout(30000);
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(() => {
      window.AndroidUpdates = { installed: () => '{}' };
      window.StudyFlowLan = { request(id) {
        dispatchEvent(new CustomEvent('studyflow-workspace', { detail: { id } }));
      } };
    });
    await page.goto(origin);
    const art = page.locator('#intro .art');
    const animation = await art.evaluate(element => getComputedStyle(element).animationName);
    assert.equal(animation, reducedMotion === 'reduce' ? 'none' : 'arrive');
    await page.getByRole('button', { name: 'Continue without pairing' }).click();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.waitForSelector('main[data-page=Today]:not([hidden]) button');
    await page.waitForFunction(() => typeof window.studyFlowBack === 'function');
    const timings = await page.evaluate(async () => {
      const more = document.querySelector('nav [aria-haspopup=dialog]');
      const sheet = document.querySelector('dialog.phone-sheet');
      const frames = [], opens = [], closes = [], routes = [];
      let last;
      async function time(action, ready, samples) {
        const start = performance.now();
        action();
        do {
          const frame = await new Promise(requestAnimationFrame);
          if (last) frames.push(frame - last);
          last = frame;
          if (performance.now() - start > 5000) throw Error('Stranded navigation or focus');
        } while (!ready());
        samples.push(performance.now() - start);
      }
      for (let i = 0; i < 20; i++) {
        more.focus();
        await time(() => { more.click(); more.click(); },
          () => sheet.open && sheet.contains(document.activeElement), opens);
        await time(() => {
          if (i % 2) window.studyFlowBack();
          else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        }, () => !sheet.open && document.activeElement === more, closes);
        await time(() => document.querySelector('nav [data-route=Tasks]').click(),
          () => document.querySelector('main[data-page=Tasks] input')?.offsetWidth, routes);
        await time(() => window.studyFlowBack(), () => document.querySelector('main[data-page=Today]:not([hidden]) button')?.offsetWidth, routes);
      }
      const stats = values => {
        values.sort((a,b) => a-b);
        return { median: Math.round((values[values.length/2-1]+values[values.length/2])/2),
          p95: Math.round(values[Math.ceil(.95*values.length)-1]) };
      };
      return { open: stats(opens), close: stats(closes), route: stats(routes),
        intervals: frames.length, over17ms: frames.filter(n => n > 17).length };
    });
    console.log({ reducedMotion, ...timings });
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.locator('dialog.phone-sheet').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.studyFlowBack()), false);
    await page.context().close();
  }
} finally { await browser.close(); }
