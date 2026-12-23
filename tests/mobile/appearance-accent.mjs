import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { ACCENT_PRESETS, DEFAULT_ACCENT, normalizeAccentHex } from '../../src/data/appearancePalette.ts';

const origin = 'https://appassets.androidplatform.net';
const web = resolve(process.env.ANDROID_WEB || 'android/build/web');
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
assert.equal(normalizeAccentHex(''), undefined);
assert.equal(normalizeAccentHex('#5044d7'), '#5044D7'); // legacy saved custom/default value remains valid
assert.equal(normalizeAccentHex('#123'), undefined);
const context = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, colorScheme: 'light' });
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  const path = resolve(web, url.pathname.slice(1) || 'index.html');
  if (url.origin !== origin || !path.startsWith(web + sep) || url.pathname === '/favicon.ico') return route.abort();
  return route.fulfill({ path });
});

try {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const accentValue = () => page.locator('.phone').evaluate(node => getComputedStyle(node).getPropertyValue('--primary').trim());
  const swatches = page.getByRole('group', { name: 'Accent presets' }).getByRole('button');
  const hex = page.getByLabel('Accent hex value');
  const theme = page.locator('main:not([hidden]) select').filter({ has: page.locator('option[value=midnight]') });
  async function appearance() {
    await button('More').click();
    await page.getByRole('dialog', { name: 'More in StudyFlow' }).getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Settings section').selectOption({ label: 'Appearance' });
  }

  await page.goto(origin);
  await button('Continue without pairing').click();
  await button('Skip for now').click();
  await appearance();
  assert.equal(await accentValue(), DEFAULT_ACCENT);
  assert.equal(await swatches.count(), ACCENT_PRESETS.length);
  for (const { name, hex: color } of ACCENT_PRESETS) {
    const choice = button(`Use ${name} accent`);
    await choice.click();
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    assert.equal(await accentValue(), color);
  }
  const bounds = await swatches.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
  assert.ok(bounds.every(({ width, height, left, right }) => width >= 48 && height >= 48 && left >= 0 && right <= 320));
  await theme.selectOption('dark');
  assert.equal(await accentValue(), '#475569');
  await hex.fill('5044d7');
  await hex.press('Tab');
  assert.equal(await accentValue(), '#5044D7');
  assert.equal(await swatches.evaluateAll(items => items.filter(item => item.getAttribute('aria-pressed') === 'true').length), 0);
  await hex.fill('invalid');
  await hex.press('Tab');
  assert.equal(await hex.inputValue(), '#5044D7');
  const custom = page.getByLabel('Custom accent', { exact: true });
  await custom.fill('#ab2170');
  assert.equal(await accentValue(), '#AB2170');
  await hex.fill('#d97706');
  await hex.press('Tab');
  assert.equal(await button('Use Amber accent').getAttribute('aria-pressed'), 'true');
  await hex.fill('#ab2170');
  await hex.press('Tab');
  await page.waitForFunction(() => !document.querySelector('.phone-save-status')?.textContent);
  await page.reload();
  await appearance();
  assert.equal(await accentValue(), '#AB2170');
  assert.equal(await custom.inputValue(), '#ab2170');
  assert.equal(await theme.inputValue(), 'dark');
  assert.deepEqual(errors, []);
  console.log('Android appearance: eight desktop presets, default, custom color/hex, invalid input recovery, dark theme, touch targets, and reload persistence passed.');
} finally {
  await browser.close();
}
