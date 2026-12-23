// Run against the production Android web bundle served at QA_PORT (default 4182).
// BASELINE=1 records timings without requiring the new syllabus/milestone row cap.
import assert from 'node:assert/strict';
import { fixture, origin } from './perf/fixture.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  args: ['--disable-gpu'],
});
const capped = count => Math.min(count, 30);
const baseline = !!process.env.BASELINE;

async function seedChecklists(page, count) {
  await page.evaluate(async count => {
    localStorage.setItem('phone.welcome', '1');
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('studyflow-standalone', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction('phone', 'readwrite');
        const store = transaction.objectStore('phone');
        const read = store.get('data');
        read.onsuccess = () => {
          const data = read.result;
          const checklist = label => Array.from({ length: count }, (_, i) => ({
            id: `${label}-${i}`, title: `${label} ${i}`, done: false,
          }));
          data.subjects[0].topics = checklist('Synthetic topic');
          data.goals = [{ id: 'goal', title: 'Goal fixture', deadline: '', subject: 'course', milestones: checklist('Synthetic milestone') }];
          store.put(data, 'data');
        };
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    });
  }, count);
}

try {
  for (const count of [10, 1000]) {
    const page = await fixture(browser, count, 0, true);
    await seedChecklists(page, count);
    page.setDefaultTimeout(60000);
    const cdp = await page.context().newCDPSession(page);
    const rate = Number(process.env.CPU_THROTTLE || 1);
    if (rate !== 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    const main = page.locator('main:not([hidden])');
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const more = async name => {
      await button('More').click();
      await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
    };
    async function measure(label, selector, expected) {
      const sample = await main.evaluate(async (element, selector) => {
        const frames = [];
        let previous;
        element.scrollTop = 0;
        for (let step = 0; step <= 30; step++) {
          const time = await new Promise(requestAnimationFrame);
          if (previous !== undefined) frames.push(time - previous);
          previous = time;
          element.scrollTop = (element.scrollHeight - element.clientHeight) * step / 30;
        }
        element.scrollTop = 0;
        return { rows: element.querySelectorAll(selector).length, frames, over17ms: frames.filter(ms => ms > 17).length };
      }, selector);
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize: jsHeap } = await cdp.send('Runtime.getHeapUsage');
      console.log(JSON.stringify({ count, rate, label, ...sample, jsHeap }));
      assert.equal(sample.rows, expected, label);
    }
    async function checkReturn(row) {
      await row.scrollIntoViewIfNeeded();
      const top = await main.evaluate(element => element.scrollTop);
      assert.ok(top > 0, 'row requires scrolling');
      const original = await row.elementHandle();
      await row.click();
      await button('Back').click();
      await row.waitFor();
      assert.equal(await original.evaluate(element => element.isConnected), true, 'row retained its identity');
      assert.ok(Math.abs(await main.evaluate(element => element.scrollTop) - top) <= 1, 'list kept its scroll position');
      await original.dispose();
    }

    await page.goto(origin);
    await button('Tasks').click();
    await measure('Tasks', '.task', capped(count));
    if (count > 30) {
      await button('Show more (970)').click();
      await checkReturn(button('Edit Synthetic task 59'));
      assert.equal(await main.locator('.task').count(), 60);
      const formats = await button('Complete Synthetic task 59').evaluate(async element => {
        const original = Date.prototype.toLocaleDateString;
        let calls = 0;
        Date.prototype.toLocaleDateString = function(locale, options) {
          if (options?.weekday === 'short') calls++;
          return original.call(this, locale, options);
        };
        try {
          const committed = new Promise(resolve => addEventListener('studyflow-lan-saved', resolve, { once: true }));
          element.click();
          await committed;
          await new Promise(requestAnimationFrame);
          return calls;
        } finally {
          Date.prototype.toLocaleDateString = original;
        }
      });
      console.log(JSON.stringify({ count, rate, label: 'Task date formats on completion', formats }));
      if (!baseline) assert.ok(formats <= 6, 'completion reuses date labels for existing rows');
      await button('Done').click();
      await button('Edit Synthetic task 59').waitFor();
      assert.equal(await main.locator('.task').count(), 1);
      await button('Reopen Synthetic task 59').click();
      await button('Open').click();
      await main.locator('input[type=search]').fill('Synthetic task 997');
      await button('Edit Synthetic task 997').waitFor();
      assert.equal(await main.locator('.task').count(), 1);
      await main.getByRole('combobox', { name: 'Filter subjects' }).selectOption('course');
      await button('Edit Synthetic task 997').click();
      await button('Back').click();
      assert.equal(await main.locator('input[type=search]').inputValue(), 'Synthetic task 997');
      assert.equal(await main.getByRole('combobox', { name: 'Filter subjects' }).inputValue(), 'course');
    }
    await button('Home').click();
    await more('Planner');
    await measure('Planner', '.task', capped(count));
    await button('Week').click();
    await main.getByRole('button', { name: new RegExp(` · ${count} tasks$`) }).click();
    await measure('Planner day from week', '.task', capped(count));
    await button('Home').click();
    await more('Notes');
    await measure('Notes', '.link', capped(count / 10));
    await main.locator('input[type=search]').fill(`Note ${count / 10 - 1}`);
    assert.equal(await main.locator('.link').count(), 1);
    await button('Home').click();
    await more('Flashcards');
    await main.getByRole('button', { name: /Deck fixture/ }).click();
    await measure('Deck', '.link', capped(count));
    if (count > 30) {
      await button('Show more (970)').click();
      await checkReturn(main.getByRole('button', { name: /^Card 59 new/ }));
      await main.locator('input[type=search]').fill('Card 997');
      assert.equal(await main.locator('.link').count(), 1);
    }
    await button('Home').click();
    await more('Focus history');
    await measure('History', '.link', capped(count));
    if (count > 30) {
      await button('Show more (970)').click();
      await checkReturn(main.getByRole('button', { name: /^Session 59 / }));
    }
    await button('Home').click();
    for (const [name, checklist] of [['Subjects', 'topic'], ['Goals', 'milestone']]) {
      await more(name);
      const summary = main.locator('summary');
      await summary.waitFor();
      assert.equal(await main.locator('details button.wide').count(), 0);
      const elapsed = await summary.evaluate(async element => {
        const started = performance.now();
        element.click();
        while (!element.parentElement.querySelector('button.wide')) {
          if (performance.now() - started > 5000) throw Error('Checklist did not open');
          await new Promise(requestAnimationFrame);
        }
        return performance.now() - started;
      });
      console.log(JSON.stringify({ count, rate, label: `${name} open`, elapsed }));
      await measure(name, 'details button.wide', baseline ? count : capped(count));
      if (count > 30 && !baseline) {
        await button(`Show more ${name === 'Subjects' ? 'topics' : 'milestones'} (970)`).click();
        const row = main.getByRole('button', { name: `Synthetic ${checklist} 59`, exact: true });
        await row.press('Enter');
        assert.equal(await row.getAttribute('aria-pressed'), 'true');
      }
      await summary.click();
      await main.locator('details button.wide').first().waitFor({ state: 'detached' });
      await button('Home').click();
    }
    await page.context().close();
  }
} finally {
  await browser.close();
}
