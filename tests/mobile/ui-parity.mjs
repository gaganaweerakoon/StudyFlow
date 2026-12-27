// Serve only the locally built Android web assets at the intercepted WebView origin. The bridge
// callbacks below exercise routing only. They do not represent an Android or LAN run.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
const origin = 'https://appassets.androidplatform.net';
const web = resolve('android/build/web');

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });

async function createPage(width, height, colorScheme) {
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme, hasTouch: true, isMobile: true,
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const path = resolve(web, url.pathname.slice(1) || 'index.html');
    if (url.origin !== origin || !path.startsWith(web + sep) || url.pathname === '/favicon.ico')
      return route.abort();
    return route.fulfill({path});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  return page;
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}

async function more(page, item) {
  await button(page, 'More').click();
  await page.getByRole('dialog', { name: 'More in StudyFlow' }).getByRole('button', { name: item, exact: true }).click();
}

async function back(page) {
  assert.equal(await page.evaluate(() => window.studyFlowBack()), true);
}

async function shot(page, name) {
  if (shots) await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
}

try {
  for (const [width, height] of [[320, 640], [390, 844]]) {
    for (const theme of ['light', 'dark']) {
      const page = await createPage(width, height, theme);
      const suffix = '-' + width + '-' + theme;
      await page.goto(origin);
      await page.locator('#intro h1:focus').waitFor();
      assert.equal(await page.locator('#intro.night').count(), Number(theme === 'dark'));
      const choices = await page.locator('#intro button.option').evaluateAll((controls) =>
        controls.map((control) => control.getBoundingClientRect().bottom));
      assert.equal(choices.length, 2);
      assert.ok(choices.every((bottom) => bottom <= height));
      await shot(page, 'welcome' + suffix);
      await button(page, 'Pair with your PC').click();
      await page.getByText('LAN pairing requires StudyFlow for Android.', { exact: false }).waitFor();
      assert.equal(await button(page, 'Open pairing settings').count(), 0);
      await shot(page, 'pairing-unavailable' + suffix);
      await back(page);
      await page.getByRole('heading', { name: 'Welcome to StudyFlow' }).waitFor();
      await button(page, 'Continue without pairing').click();
      await page.locator('#intro h1:focus').waitFor();
      await page.getByLabel('Your name').fill('Synthetic Learner');
      await page.getByLabel('Focus session').selectOption('45');
      await button(page, theme === 'dark' ? '☾ Dark' : '☀ Light').click();
      await shot(page, 'personalisation' + suffix);
      await button(page, 'Create workspace').click();
      await page.locator('.phone[data-theme="' + theme + '"] .home-day').waitFor();
      await shot(page, 'home' + suffix);
      for (const [action, tab] of [['General settings', '0'], ['Appearance', '1'], ['Notifications', '2']]) {
        await button(page, action).click();
        assert.equal(await page.getByLabel('Settings section').inputValue(), tab);
        await back(page);
        await page.locator('.home-day').waitFor();
      }

      await page.locator('nav [data-route=Focus]').click();
      const focus = page.locator('main[data-page=Focus]');
      const digits = focus.locator('.digits');
      assert.equal(await digits.textContent(), '45:00');
      const presets = focus.getByRole('group', { name: 'Focus duration presets' });
      const positions = await presets.getByRole('button').evaluateAll((buttons) =>
        buttons.map((control) => Math.round(control.getBoundingClientRect().top)));
      assert.equal(positions.length, 4);
      assert.equal(new Set(positions).size, 1);
      await shot(page, 'focus' + suffix);
      const bounds = await focus.locator('.focus-clock').boundingBox();
      await focus.getByLabel('Minutes', { exact: true }).fill('600');
      assert.equal(await digits.textContent(), '10:00:00');
      const after = await focus.locator('.focus-clock').boundingBox();
      assert.equal(after.width, bounds.width);
      assert.equal(after.height, bounds.height);
      const digitsBounds = await digits.boundingBox();
      assert.ok(digitsBounds.width < after.width);
      await page.setViewportSize({ width: height, height: width });
      assert.ok((await digits.boundingBox()).width < (await focus.locator('.focus-clock').boundingBox()).width);
      await page.setViewportSize({ width, height });

      await more(page, 'Settings');
      await page.getByLabel('Settings section').selectOption({ label: 'Appearance' });
      const sizes = page.getByRole('group', { name: 'UI size' });
      assert.equal(await sizes.getByRole('button', { name: /Medium/ }).getAttribute('aria-pressed'), 'true');
      await shot(page, 'size-presets' + suffix);
      for (const size of ['Small', 'Large', 'Medium']) {
        const control = sizes.getByRole('button', { name: new RegExp(size) });
        await control.click();
        assert.equal(await control.getAttribute('aria-pressed'), 'true');
      }
      await more(page, 'Achievements');
      const grid = page.locator('.medal-grid');
      await grid.waitFor();
      const medals = await grid.locator('section').evaluateAll(async (cards) => {
        await Promise.all(cards.slice(0, 2).map((card) => card.querySelector('img').decode()));
        return cards.slice(0, 2).map((card) => {
          const { x, y, width } = card.getBoundingClientRect();
          return { x, y, width };
        });
      });
      assert.equal(medals[0].y, medals[1].y);
      assert.ok(Math.abs(medals[0].width - medals[1].width) <= 1);
      assert.ok(medals[1].x > medals[0].x);
      await shot(page, 'medals' + suffix);

      await page.locator('nav [data-route=Tasks]').click();
      await button(page, 'Add task').click();
      await page.getByLabel('Task name').fill('Synthetic search task');
      await button(page, 'Save task').click();
      await button(page, 'Edit Synthetic search task').waitFor();
      await more(page, 'Search workspace');
      const search = page.getByRole('dialog', { name: 'Search workspace' });
      const input = search.getByRole('searchbox', { name: 'Search' });
      await search.waitFor();
      await page.locator('.phone-search input:focus').waitFor();
      const inset = await search.boundingBox();
      assert.ok(inset.x >= width * .06 && inset.x + inset.width <= width * .94);
      await input.fill('synthetic search');
      await search.getByRole('status').filter({ hasText: /^1 match$/ }).waitFor();
      await shot(page, 'search' + suffix);
      await page.keyboard.press('Tab');
      await page.locator('.phone-search button[aria-label="Close search"]:focus').waitFor();
      await page.keyboard.press('Escape');
      await search.waitFor({ state: 'hidden' });
      await page.locator('nav button[aria-haspopup=dialog]:focus').waitFor();
      await more(page, 'Search workspace');
      await search.waitFor();
      await input.fill('synthetic search');
      await search.getByRole('button', { name: /Synthetic search task/ }).click();
      await page.getByRole('textbox', { name: 'Task name' }).waitFor();
      await search.waitFor({ state: 'hidden' });
      await back(page);
      await search.waitFor();
      assert.equal(await input.inputValue(), 'synthetic search');
      await back(page);
      await search.waitFor({ state: 'hidden' });
      await page.reload();
      await page.locator('.home-day').waitFor();
      assert.equal(await page.locator('#intro').count(), 0);
      await page.getByRole('heading', { name: 'Welcome, Synthetic Learner' }).waitFor();
      await page.locator('nav [data-route=Tasks]').click();
      await button(page, 'Edit Synthetic search task').waitFor();
      await page.context().close();
      console.log('Passed', width, '×', height, theme, 'onboarding, layout, search, and relaunch');
    }
  }

  const page = await createPage(390, 844, 'light');
  await page.addInitScript(() => {
    window.StudyFlowLan = {
      request(id) {
        window.dispatchEvent(new CustomEvent('studyflow-workspace', { detail: { id } }));
      },
      scan() { window.scannerOpened = true; },
    };
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(origin);
  await page.locator('#intro .art').waitFor();
  assert.equal(await page.locator('#intro .art').evaluate((element) => getComputedStyle(element).animationName), 'none');
  await button(page, 'Pair with your PC').click();
  await button(page, 'Open pairing settings').click();
  await button(page, 'Scan Windows QR code').click();
  assert.equal(await page.evaluate(() => window.scannerOpened), true);
  await button(page, 'More').click();
  const menu = page.getByRole('dialog', { name: 'More in StudyFlow' });
  assert.equal(await menu.evaluate((element) => getComputedStyle(element).animationName), 'none');
  assert.equal(await menu.evaluate((element) => getComputedStyle(element, '::backdrop').backdropFilter), 'none');
  await back(page);
  await menu.waitFor({ state: 'hidden' });
  await page.reload();
  assert.equal(await page.locator('#intro').count(), 0);
  await more(page, 'Settings');
  await button(page, 'Scan Windows QR code').waitFor();
  await page.context().close();
  console.log('Passed onboarding handoff to the simulated scanner, pairing later, and reduced motion');
} finally {
  await browser.close();
}
