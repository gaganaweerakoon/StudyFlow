import assert from 'node:assert/strict';
import { fixture, origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  for (const count of [10, 1000]) {
    const page = await fixture(browser, count, 0, true);
    page.setDefaultTimeout(60000);
    const cdp = await page.context().newCDPSession(page);
    const click = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
    const main = page.locator('main:not([hidden])');
    const more = async name => { await click('More'); await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); };
    async function measure(label, selector, expected) {
      await main.locator(selector).first().waitFor();
      const sample = await main.evaluate(async (element, selector) => {
        const frames = [];
        let last;
        for (let i = 0; i <= 20; i++) {
          const time = await new Promise(requestAnimationFrame);
          if (last) frames.push(time - last);
          last = time;
          element.scrollTop = (element.scrollHeight - element.clientHeight) * i / 20;
        }
        element.scrollTop = 0;
        return { mounted: element.querySelectorAll(selector).length,
          slow: frames.filter(ms => ms > 17).length, maxMs: Math.round(Math.max(...frames)) };
      }, selector);
      await cdp.send('HeapProfiler.collectGarbage');
      console.log({ count, label, ...sample, heap: (await cdp.send('Runtime.getHeapUsage')).usedSize });
      if (!process.env.BASELINE) assert.equal(sample.mounted, expected);
    }
    await page.goto(origin);
    await click('Tasks');
    const limit = Math.min(count, 30);
    await measure('Tasks', '.task', limit);
    await main.locator('input[type=search]').fill('task ' + (count - 1));
    assert.equal(await main.locator('.task').count(), 1);
    await click('Home');
    await more('Planner');
    await measure('Planner', '.task', limit);
    await click('Home');
    await more('Notes');
    await measure('Notes', 'button.link', Math.min(count/10, 30));
    await click('Home');
    await more('Flashcards');
    await click(/Deck fixture/);
    await measure('Deck', 'button.link', limit);
    await click('Home');
    await more('Focus history');
    await measure('History', 'button.link', limit);
    await click('Home');
    await more('Subjects');
    const summary = main.locator('summary');
    await summary.waitFor();
    console.log({ count, collapsed: await main.locator('.task').count() });
    await summary.click();
    await measure('Subject tasks', '.task', limit);
    if (!process.env.BASELINE && count > 30) {
      await click('Show more (970)');
      await click('Edit Synthetic task 59');
      await click('Back');
      assert.equal(await main.locator('.task').count(), 60);
      await summary.click();
      await page.waitForFunction(() => !document.querySelector('main:not([hidden]) .task'));
    }
    await page.context().close();
  }
} finally { await browser.close(); }
