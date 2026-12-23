import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { fixture, origin } from './fixture.mjs';
const root = 'android/build/web/';
const files = readdirSync(root, { recursive: true }).filter(f => statSync(root + f).isFile());
const inventory = {};
for (const f of files) {
  const group = inventory[f.split('.').at(-1)] ??= { count: 0, bytes: 0 };
  group.count++;
  group.bytes += statSync(root + f).size;
}
console.log(inventory);
assert.ok(!files.some(f => /KaTeX_.*\.(woff|ttf)$/.test(f)));
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 0, 0);
  page.setDefaultTimeout(30000);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  await page.goto(origin);
  await click('More');
  await click('Notes');
  await click('New note');
  await page.locator('textarea.writing').fill(String.raw`$\sum_{i=1}^{n}\sqrt{i}\in\mathbb{R}$`);
  await click('Preview');
  await page.locator('.katex').waitFor();
  const faces = await page.evaluate(async images => {
    const fonts = [...document.fonts];
    await Promise.all(fonts.map(font => font.load()));
    for (const path of images) {
      const image = new Image();
      image.src = path;
      await image.decode();
    }
    return fonts.filter(font => font.family.includes('KaTeX') && font.status === 'loaded').length;
  }, files.filter(f => f.endsWith('.webp')));
  assert.equal(faces, 20);
  console.log('Loaded all font faces, rendered math and decoded offline artwork.');
} finally { await browser.close(); }
