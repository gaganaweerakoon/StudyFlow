// Start Vite on loopback, then run with Playwright available on NODE_PATH.
// Only the in-memory demo is used. Enable the Offline UI for the Pip checks.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const origin = process.env.FIXTURE_ORIGIN || 'http://127.0.0.1:3100';
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 830 }, timezoneId: 'Asia/Colombo' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
    });
    await page.clock.setFixedTime(new Date('2026-12-19T09:41:00+05:30'));
    await page.goto(origin + '/?demo=1');
    const click = text => page.getByText(text, { exact: true }).first().click();
    const button = name => page.getByRole('button', { name, exact: true });
    const toggle = name => page.getByRole('switch', { name, exact: true });
    const fits = async element => {
      const overflow = await element.evaluate(el => el.scrollWidth - el.clientWidth);
      assert.ok(overflow <= 1, element + ' overflows by ' + overflow + 'px');
    };
    await click('Settings');
    await click('Appearance');
    assert.equal(await toggle('Smart Accent').getAttribute('aria-checked'), 'false');
    for (const theme of ['Mist', 'Plum', 'Espresso', 'Dark']) {
      await click(theme);
      await page.locator('html[data-theme="' + theme.toLowerCase() + '"]').waitFor();
    }
    await toggle('Smart Accent').click();
    await page.locator('.sf-workspace[data-smart="active"]').waitFor();
    await toggle('Smart Accent').click();
    const zoom = page.locator('#sf-zoom');
    await button('Increase text size').click();
    assert.equal(await zoom.inputValue(), '105');
    await zoom.selectOption('90');
    assert.ok(await button('Decrease text size').isDisabled());
    await zoom.selectOption('130');
    assert.ok(await button('Increase text size').isDisabled());
    await click('Notes');
    const ribbon = page.getByRole('region', { name: 'Notes Editing Ribbon' });
    await ribbon.waitFor();
    for (const width of [1600, 1280, 1024, 800, 390]) {
      await page.setViewportSize({ width, height: 800 });
      if (width === 390) {
        const folders = page.getByRole('navigation', { name: 'Note folders' });
        assert.ok(await folders.evaluate(el => {
          const pane = el.parentElement;
          return getComputedStyle(pane).overflowY === 'auto' && pane.scrollHeight > pane.clientHeight;
        }), 'Folders and notes scroll within the narrow list');
      }
      for (const tab of ['Insert', 'Draw', 'View', 'Home']) {
        await ribbon.getByRole('tab', { name: tab }).click();
        await fits(ribbon);
        await fits(ribbon.locator('.note-commands'));
      }
      assert.ok((await button('Bold').locator('svg').boundingBox()).width >= 20, `Small icon at ${width}px`);
      await button('Read').click();
      assert.equal(await ribbon.locator('.note-commands').count(), 0);
      await button('Edit').click();
    }
    console.log('Appearance and ribbon passed at 130%');
    await page.setViewportSize({ width: 1280, height: 800 });
    await click('Goals');
    const chart = page.getByText('Weekly Target vs Actual by Subject').locator('../../..');
    await chart.locator('.recharts-wrapper').hover({ position: { x: 100, y: 100 } });
    await chart.locator('.recharts-tooltip-item-value').first().waitFor();
    const cursor = chart.locator('.recharts-tooltip-cursor');
    assert.equal(await cursor.getAttribute('fill'), 'var(--chart-grid)');
    assert.equal(await cursor.getAttribute('stroke'), 'none');
    const colors = await chart.locator('.recharts-tooltip-item-value').evaluateAll(items =>
      items.map(item => getComputedStyle(item).color));
    assert.deepEqual(colors, ['rgb(241, 243, 248)', 'rgb(241, 243, 248)']);
    console.log('Goals chart passed');
    await page.setViewportSize({ width: 1024, height: 740 });
    await fits(page.locator('main'));
    await click('Focus Timer');
    const tabs = page.getByRole('tablist', { name: 'Session queue and history' });
    await tabs.waitFor();
    await fits(tabs.locator('..'));
    await fits(page.locator('main'));
    await tabs.getByRole('tab').last().click();
    await fits(tabs.locator('..'));
    await click('Study Planner');
    const offset = page.getByText('+05:30', { exact: true });
    await offset.first().waitFor();
    await fits(offset.first());
    await page.setViewportSize({ width: 1280, height: 800 });
    console.log('Zoomed Goals, Timer and Planner passed');
    await page.evaluate(async () => (await import('/src/domain/capabilities.ts')).setActiveEdition('offline'));
    await click('AI Assistant');
    await click('Companion');
    const today = page.locator('.pip-today-toggle');
    const panel = page.getByRole('dialog', { name: 'Today in Pip' });
    const draft = page.locator('.pip-chat-content textarea').last();
    await draft.fill('Keep this draft');
    const height = await draft.evaluate(el => el.getBoundingClientRect().top);
    await today.click();
    await panel.waitFor();
    assert.equal(await draft.evaluate(el => el.getBoundingClientRect().top), height);
    for (const row of await panel.locator('summary').all()) {
      assert.ok((await row.boundingBox()).height >= 44);
      await row.press('Enter');
      assert.ok(await row.evaluate(el => el.parentElement.open));
      await row.press('Space');
      assert.ok(await row.evaluate(el => !el.parentElement.open));
    }
    await panel.locator('.sf-local-agenda summary').click();
    await panel.getByText('Open in Planner').first().waitFor();
    await page.setViewportSize({ width: 390, height: 650 });
    await fits(panel);
    await fits(page.locator('.pip-mode-strip'));
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await today.evaluate(el => el === document.activeElement));
    assert.equal(await draft.inputValue(), 'Keep this draft');
    await page.setViewportSize({ width: 1280, height: 800 });
    await today.click();
    await panel.locator('.sf-local-agenda summary').click();
    await button('Check-in settings').click();
    await toggle('10 minutes before class').click();
    await toggle('Mute all local check-ins').click();
    await page.getByText('Check-ins and reminders are muted.').waitFor();
    assert.equal(await toggle('10 minutes before class').getAttribute('aria-checked'), 'true');
    await page.getByRole('radio', { name: 'Formal and precise' }).check();
    await button('Open Pip chat').click();
    await today.click();
    await panel.waitFor();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    assert.ok(await page.locator('.pip-chat-floating').isVisible());
    await today.click();
    await page.mouse.click(10, 10);
    await panel.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log('Pip Today, draft, focus return, settings and floating chat passed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
