import assert from 'node:assert/strict';
import { fixture, origin } from '../../mobile/perf/fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  for (const [width, height] of [[740, 340], [320, 640]]) {
    const page = await fixture(browser, 0, 0);
    page.setDefaultTimeout(30000);
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('studyflow-standalone');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('phone', 'readwrite');
        const store = tx.objectStore('phone');
        const read = store.get('data');
        read.onsuccess = () => store.put({ ...read.result, scale: 1.5 }, 'data');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.goto(origin);
    await page.getByRole('navigation').getByRole('button', { name: 'More' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Planner', exact: true }).click();
    const date = page.getByLabel('Selected date');
    await date.fill('2026-08-02');
    const selected = page.locator('.pl-dates [aria-pressed=true]');
    async function check(view, value) {
      await page.locator('.pl-' + view + ' [aria-pressed=true]').waitFor();
      assert.equal(await date.inputValue(), value);
      const visible = await selected.evaluate(el => new Promise(resolve => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect();
          const scroller = el.closest('[data-slot=tabs]');
          // A 130px week tile can exceed the available landscape viewport.
          const { width, height } = entry.boundingClientRect;
          resolve(entry.intersectionRect.width >= width - 1 &&
            entry.intersectionRect.height >= Math.min(height, scroller.clientHeight) - 1);
        }, { threshold: [0, 1] });
        observer.observe(el);
      }));
      assert.ok(visible, width + 'px ' + view + ' should reveal the selected date');
    }
    for (const view of ['Week', 'Month']) {
      await page.getByRole('tab', { name: view }).click();
      await check(view, '2026-08-02');
    }
    const next = page.getByRole('button', { name: 'Next month' });
    await next.focus();
    await page.keyboard.press('Enter');
    await check('Month', '2026-09-02');
    assert.ok(await next.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await check('Month', '2026-08-02');
    await page.getByRole('tab', { name: 'Day' }).click();
    await check('Day', '2026-08-02');
    console.log('PASS selected date stays visible', width, height);
    await page.context().close();
  }
} finally {
  await browser.close();
}
