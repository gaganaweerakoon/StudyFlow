import assert from 'node:assert/strict';
import { fixture, origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
// ASCII-only xref offsets. Large padding exercises file reads without making
// drawing complexity or a copyrighted document part of the fixture.
function pdf(n) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + n + ' /Kids [' + Array.from({length:n}, (_,i) => (i+3)+' 0 R').join(' ') + '] >>'];
  for (let i = 0; i < n; i++)
    objects.push('<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 400 ' + (500+i) + '] >>');
  let text = '%PDF-1.4\n%' + 'x'.repeat(4 * 1048576) + '\n';
  const offsets = [];
  for (const object of objects) {
    offsets.push(text.length);
    text += offsets.length + ' 0 obj\n' + object + '\nendobj\n';
  }
  const start = text.length;
  text += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (const offset of offsets) text += String(offset).padStart(10,'0') + ' 00000 n \n';
  return Buffer.from(text + 'trailer\n<< /Size ' + (objects.length+1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF');
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await fixture(browser, 0, 0);
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  await click('More');
  await click('Notes');
  await click('New note');
  await page.evaluate(() => {
    window.reads = 0;
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function() {
      if (this.type === 'application/pdf') window.reads++;
      return read.call(this);
    };
  });
  const upload = buffer => page.locator('input[type=file]').setInputFiles({
    name: 'synthetic.pdf', mimeType: 'application/pdf', buffer,
  });
  const ready = async n => {
    await page.getByText(n + ' / 12', { exact: true }).waitFor();
    await page.waitForFunction(n => {
      const canvas = document.querySelector('.paper:not([hidden]) canvas');
      return canvas && Math.abs(canvas.height / canvas.width - (499 + n) / 400) < .001;
    }, n);
  };
  await upload(pdf(12));
  await ready(1);
  await click('Zoom in');
  const times = [];
  for (let i = 2; i <= 11; i++) {
    times.push(await page.evaluate(async n => {
      const start = performance.now();
      [...document.querySelectorAll('button')].find(b => b.innerText === 'Next').click();
      while (true) {
        await new Promise(requestAnimationFrame);
        const canvas = document.querySelector('.paper:not([hidden]) canvas');
        if (canvas && Math.abs(canvas.height / canvas.width - (499 + n) / 400) < .001)
          return Math.round(performance.now() - start);
        if (performance.now() - start > 15000) throw Error('Page turn failed');
      }
    }, i));
  }
  const reads = await page.evaluate(() => window.reads);
  times.sort((a,b) => a-b);
  console.log({ reads, median: (times[4]+times[5])/2, p95: times[9] });
  if (!process.env.BASELINE) assert.equal(reads, 1);
  await page.evaluate(async () => {
    for (const label of ['Prev', 'Next', 'Prev', 'Next']) {
      [...document.querySelectorAll('button')].find(b => b.innerText === label).click();
      await Promise.resolve();
    }
  });
  await ready(11);
  await page.getByText('150%', { exact: true }).waitFor();
  await click('Pen');
  const svg = page.locator('svg[aria-label="Page annotations"]');
  await svg.scrollIntoViewIfNeeded();
  const { x, y } = await svg.boundingBox();
  await page.mouse.move(x + 60, y + 90);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 130, { steps: 5 });
  await page.mouse.up();
  await page.locator('polyline[stroke="#3730a3"]').waitFor();
  await click('Prev');
  await ready(10);
  assert.equal(await page.locator('polyline[stroke="#3730a3"]').count(), 0);
  await click('Next');
  await ready(11);
  await page.locator('polyline[stroke="#3730a3"]').waitFor();
  page.once('dialog', d => d.accept());
  await click('Remove attachment');
  await upload(Buffer.from('invalid PDF'));
  await page.getByText(/Cannot display this PDF/).waitFor();
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
