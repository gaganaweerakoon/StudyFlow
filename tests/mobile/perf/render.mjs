import assert from 'node:assert/strict';
import { fixture, origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 1000, 0);
  page.setDefaultTimeout(30000);
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  await page.goto(origin);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  await click('Tasks');
  const rows = page.locator('main[data-page=Tasks] .task');
  assert.equal(await rows.count(), 30);
  await click('Show more (970)');
  assert.equal(await rows.count(), 60);
  await click('More');
  await click('Notes');
  await click('Resume draft · Typing');
  // Each mounted task calls pretty(date) once per render. Count just those
  // format operations during draft edits, excluding the Home header.
  const formats = await page.locator('textarea.writing').evaluate(async field => {
    const original = Date.prototype.toLocaleDateString;
    let calls = 0;
    Date.prototype.toLocaleDateString = function(locale, options) {
      if (options?.weekday === 'short') calls++;
      return original.call(this, locale, options);
    };
    try {
      for (let i = 0; i < 5; i++) {
        const committed = new Promise(ok => addEventListener('studyflow-lan-saved', ok, { once: true }));
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'updated ' + i);
        field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await committed;
        await new Promise(requestAnimationFrame);
      }
      return calls;
    } finally { Date.prototype.toLocaleDateString = original; }
  });
  await click('Back');
  await click('Tasks');
  assert.equal(await rows.count(), 60);
  await click('Home');
  const before = await heap();
  for (let i = 0; i < 3; i++) {
    await click('Tasks');
    await click('More');
    await click('Notes');
    await click('Pip');
    await click('Home');
  }
  const after = await heap();
  await click('More');
  await click('Notes');
  await click('Resume draft · Typing');
  assert.equal(await page.locator('textarea.writing').inputValue(), 'updated 4');
  console.log({ formats, before, after });
} finally { await browser.close(); }
