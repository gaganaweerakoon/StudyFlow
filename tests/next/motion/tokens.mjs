// Exercise live changes, including a body portal and both phone roots.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await browser.newPage();
  await page.addStyleTag({ content: await readFile(new URL(
    '../../../.studyflow-preview/src/motion/tokens.css', import.meta.url), 'utf8') });
  for (const [root, value] of [['class="sf-workspace"', 'reduced'], ['class="phone"', 'true'], ['id="intro"', 'true']]) {
    await page.evaluate(root => {
      document.body.innerHTML = `<main ${root}><button></button></main><aside></aside>`;
    }, root);
    const elements = page.locator(root.includes('workspace') ? 'button, aside' : 'button');
    const check = async reduced => {
      const durations = await elements.evaluateAll(nodes => nodes.map(node =>
        ['fast', 'enter', 'exit'].map(name => getComputedStyle(node).getPropertyValue('--sf-motion-' + name).trim())));
      for (const actual of durations) {
        assert.deepEqual(actual, reduced ? ['0ms', '0ms', '0ms'] : ['120ms', '180ms', '140ms']);
      }
    };
    await check(false);
    await page.locator('main').evaluate((el, value) => el.dataset.motion = value, value);
    await check(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('main').evaluate(el => delete el.dataset.motion);
    await check(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await check(false);
  }
} finally {
  await browser.close();
}
