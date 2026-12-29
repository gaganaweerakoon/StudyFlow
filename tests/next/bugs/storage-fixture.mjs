// Serve the Android production web build on loopback as in docs/next/verification.md.
import { fixture, origin } from '../../mobile/perf/fixture.mjs';
export { default as readPhone } from '../../mobile/perf/read-phone.cjs';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
export const click = (page, name) => page.getByRole('button', { name, exact: true }).click();

export async function openBackup(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await fixture(browser, 1, 0, true);
  page.setDefaultTimeout(30000);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('studyflow-standalone');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('phone', 'readwrite');
      const store = tx.objectStore('phone');
      const read = store.get('data');
      read.onsuccess = () => {
        store.put({
          ...read.result, draft: null,
          progress: {
            profile: { name: 'Student', email: 'synthetic@example.invalid', major: 'Biology', phonePin: '', pcPins: [] },
            phoneAwards: [], pcAwards: [], xp: 500, paid: ['task:old'], days: ['2026-01-01'],
          },
          earnedMedals: ['Old award'], pcPins: ['old'], removedOccurrences: ['old'],
          discardedRun: 'old', lanClaims: ['claimed'],
        }, 'data');
      };
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await page.goto(origin);
  await click(page, 'More');
  await click(page.getByRole('dialog'), 'Settings');
  await click(page, 'Data & Backup');
  return page;
}
