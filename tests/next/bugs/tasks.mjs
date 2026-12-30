import assert from 'node:assert/strict';
import { fixture, origin } from '../../mobile/perf/fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 1000, 0, true);
  page.setDefaultTimeout(30000);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('studyflow-standalone');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('phone', 'readwrite');
      const store = tx.objectStore('phone');
      const read = store.get('data');
      read.onsuccess = () => {
        for (const task of read.result.tasks) task.date = '2020-01-01';
        store.put(read.result, 'data');
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await page.goto(origin);
  await page.getByRole('navigation').getByRole('button', { name: 'Tasks' }).click();
  const list = page.getByRole('region', { name: 'Overdue' });
  const rows = list.locator('.sf-task');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 8);
  await list.getByRole('button', { name: 'Show more (992)' }).click();
  assert.equal(await rows.count(), 16);
  await page.getByLabel('Search tasks').fill('Synthetic task 999');
  const edit = list.getByRole('button', { name: 'Edit Synthetic task 999' });
  await edit.waitFor();
  assert.equal(await rows.count(), 1);
  await edit.click();
  assert.equal(await page.getByLabel('Task name').inputValue(), 'Synthetic task 999');
  console.log('PASS 1000 overdue tasks, incremental display and editing a filtered result');
} finally {
  await browser.close();
}
