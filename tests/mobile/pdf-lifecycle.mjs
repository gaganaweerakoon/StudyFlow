// Run against the packaged Android web bundle on loopback. No native metrics.
import assert from 'node:assert/strict';
import { fixture, origin } from './perf/fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

// Reuse a vector stream to exercise PDF.js operator lists on every page.
function documentBytes(count) {
  const drawing = Array.from({length: 4000}, (_, i) =>
    (i % 390) + ' ' + (i * 17 % 490) + ' 2 3 re f\n').join('');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + count + ' /Kids [' +
      Array.from({length: count}, (_, i) => (4 + i) + ' 0 R').join(' ') + '] >>',
    '<< /Length ' + drawing.length + ' >>\nstream\n' + drawing + 'endstream',
    ...Array.from({length: count}, (_, i) =>
      '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 3 0 R /MediaBox [0 0 400 ' + (500+i) + '] >>'),
  ];
  let text = '%PDF-1.4\n';
  const offsets = [];
  for (const object of objects) {
    offsets.push(text.length);
    text += offsets.length + ' 0 obj\n' + object + '\nendobj\n';
  }
  const start = text.length;
  text += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (const offset of offsets) text += String(offset).padStart(10, '0') + ' 00000 n \n';
  return Buffer.from(text + 'trailer\n<< /Size ' + (objects.length+1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF');
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 0, 0);
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  const click = name => page.getByRole('button', {name, exact:true}).first().click();
  const ready = async n => page.waitForFunction(n => {
    const canvas = document.querySelector('main:not([hidden]) .paper:not([hidden]) canvas');
    return canvas?.width && Math.abs(canvas.height / canvas.width - (499 + n) / 400) < .001;
  }, n);
  const cdp = await page.context().newCDPSession(page);
  await click('More');
  await page.getByRole('dialog').getByRole('button', {name:'Notes', exact:true}).click();
  await click('New note');
  await page.getByLabel('Note title').fill('Vector workbook');
  await page.locator('input[type=file]').setInputFiles({
    name: 'vectors.pdf', mimeType: 'application/pdf', buffer: documentBytes(48),
  });
  await ready(1);
  await click('Save note');
  await page.getByRole('button', { name: /Vector workbook/ }).click();
  await ready(1);
  await click('Zoom in');
  const samples = [];
  for (let n = 2; n <= 11; n++) {
    const start = performance.now();
    await click('Next');
    await ready(n);
    samples.push(Math.round(performance.now() - start));
  }
  const memory = async () => ({
    jsHeap: (await cdp.send('Runtime.getHeapUsage')).usedSize,
    pdfWorkers: page.workers().filter(w => w.url().includes('pdf.worker')).length,
    canvasBytes: await page.evaluate(() => [...document.querySelectorAll('.paper canvas')]
      .reduce((n, el) => n + el.width * el.height * 4, 0)),
  });
  const reader = await memory();
  await click('Edit note');
  await ready(1);
  const editing = await memory();
  console.log({turnsIncludingDriverMs:samples, reader, editing});
  if (!process.env.BASELINE) {
    assert.equal(await page.locator('main[hidden] canvas').evaluateAll(els => els.every(el => !el.width && !el.height)), true);
    assert.ok(editing.canvasBytes <= 1400 * 2000 * 4);
    assert.ok(editing.pdfWorkers <= 1);
  }
  await click('Back');
  await ready(11);
  await page.getByText('150%', {exact:true}).waitFor();
  await click('Back');
  await page.waitForFunction(() => !document.querySelector('.paper canvas'));
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
