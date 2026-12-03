/* Mounted PDF Notes acceptance. Run from the repo with:
 * PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/usr/bin/chromium node tests/notes/pdfStudyNoteAcceptance.cjs
 * Playwright/Chromium must already be available. Vite listens only on loopback.
 */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const project = path.resolve(__dirname, '../..');

const storageKey = 'pdf-note-acceptance-existing-workspace';
const storageSeed = JSON.stringify({ revision: 7, notes: [{id: 'unrelated-existing-note', content: 'WORKSPACE_STORAGE_CANARY'}] });
const fileName = 'private-fixture-shared-filename.pdf';

function stream(body, extra = '') {
  return '<< /Length ' + Buffer.byteLength(body) + ' ' + extra + ' >>\nstream\n' + body + '\nendstream';
}

function makePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pages.map((_, n) => (5 + n * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('FF8800>', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'),
  ];
  for (const page of pages) {
    const contentRef = objects.length + 2;
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> ' +
      '/XObject << /Im1 4 0 R >> >> /Contents ' + contentRef + ' 0 R >>');
    const clean = String(page.text ?? '').replace(/[\\()]/g, '');
    objects.push(stream(page.scan ? 'q 160 0 0 160 40 500 cm /Im1 Do Q' : 'BT /F1 12 Tf 40 700 Td (' + clean + ') Tj ET'));
  }
  let doc = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(doc));
    doc += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(doc);
  doc += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  doc += offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  doc += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return {name: fileName, mimeType: 'application/pdf', buffer: Buffer.from(doc)};
}

const first = makePdf(Array.from({length: 69}, (_, i) => ({
  text: i === 1 ? 'QUESTION_ONLY_CANARY 1. What is the solution?' :
    i === 2 ? 'COPIED_LIST_CANARY 1. What is the value?' :
    'First PDF viewer page ' + (i + 1) + ' study concepts' + (i === 68 ? ' FIRST_FINAL_CANARY' : ''),
})));
const second = makePdf([
  {text: 'Second PDF initial concept and demonstration'},
  {scan: true},
  {text: 'Second PDF concluding concept SECOND_FINAL_CANARY'},
]);
const reselectionOld = makePdf([
  {text: 'Study data FILE_RESELECT_OLD_CANARY'},
  {text: 'Unsent old range STALE_SECOND_PAGE_MUST_NOT_SEND'},
]);
const reselectionNew = makePdf([{text: 'Study data FILE_RESELECT_NEW_CANARY'}]);
const fidelitySafe = makePdf([{text: 'Independent readable evidence FIDELITY_SAFE_CANARY'}]);
// Synthetic ReportLab PDF with an embedded Noto Sans Sinhala subset and two mapped U+200D.
// It contains only example study phrases, not any user or exported workspace material.
const fidelityFixture = {
  name: 'embedded-sinhala-fidelity.pdf', mimeType: 'application/pdf',
  buffer: fs.readFileSync(path.join(__dirname, 'pdfStudyNoteAcceptance.sinhala.pdf')),
};
assert.equal(createHash('sha256').update(fidelityFixture.buffer).digest('hex'),
  'ee2014a932c16b305cb6ad1c0ce505983894d4dc166c099afb35623b25eec164');
const same = (file) => createHash('sha256').update(file.buffer).digest('hex');
const json = async (page, id) => JSON.parse(await page.getByTestId(id).textContent());
const text = (page, value) => page.getByText(value, {exact: true}).waitFor({state: 'visible'});
const status = (page, value) => page.getByTestId('run-status').getByText(value, {exact: true}).waitFor({state: 'visible'});
const button = (page, name) => page.getByRole('button', {name, exact: true});

async function choosePayloads(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Choose PDF files').click();
  await (await chooser).setFiles(files);
}

async function choosePdfs(page) {
  await choosePayloads(page, [first, second]);
  await text(page, 'PDF 1: ' + fileName + ' (69 viewer pages)');
  await text(page, 'PDF 2: ' + fileName + ' (3 viewer pages)');
  const loaded = await json(page, 'sources');
  assert.deepEqual(loaded.map(source => source.contentSha256), [same(first), same(second)]);
  assert.equal(new Set(loaded.map(source => source.sourceId)).size, 2);
  return loaded;
}

function checkRequestBoundary(requests, loaded) {
  const all = JSON.stringify(requests);
  for (const forbidden of [fileName, ...loaded.flatMap(source => [
    source.fileName, source.contentSha256, source.sourceId, source.sourceVersion]),
    'private-fixture-', 'pdfjs-study-text-v1', 'WORKSPACE_STORAGE_CANARY']) {
    assert.ok(!all.includes(forbidden), 'unexpected adapter disclosure: ' + forbidden);
  }
  for (const request of requests) {
    assert.deepEqual(Object.keys(request).sort(), ['batchId', 'chunks', 'outputLanguage']);
    assert.match(request.batchId, /^[a-f0-9-]{36}$/u);
    assert.equal(request.outputLanguage, 'si-LK');
    assert.equal(request.chunks.length, 1);
    for (const chunk of request.chunks) assert.deepEqual(Object.keys(chunk).sort(), ['chunkId', 'text']);
  }
}

async function checkReadOnly(page) {
  const observed = await page.evaluate(key => ({
    snapshot: localStorage.getItem(key),
    writes: window.__pdfFixtureWrites,
    localKeys: Object.keys(localStorage).sort(),
    sessionKeys: Object.keys(sessionStorage).sort(),
  }), storageKey);
  assert.deepEqual(observed, {snapshot: storageSeed, writes: [], localKeys: [storageKey], sessionKeys: []});
}

async function checkMountedFlow(page) {
  await text(page, 'PDF notes read-only acceptance fixture');
  await status(page, 'idle');
  assert.ok(await button(page, 'Generate preview').isDisabled());
  assert.ok(await button(page, 'Check save handoff').isDisabled());
  await checkReadOnly(page);
  const loaded = await choosePdfs(page);
  await button(page, 'Generate preview').click();
  await status(page, 'settled');
  await text(page, '69 of 72 selected viewer pages accounted for');
  await text(page, 'PDF 1, viewer page 3: rejected');
  await text(page, 'PDF 2, viewer page 2: scan_needs_ocr');
  await text(page, 'PDF 2, viewer page 3: rejected');
  const article = page.getByRole('article', {name: 'Generated study note'});
  await article.getByText(/FIRST_FINAL_CANARY/u).waitFor();
  assert.equal(await article.getByText(/SECOND_FINAL_CANARY/u).count(), 0, 'unconfirmed EOF cannot enter note');
  assert.equal(await article.getByText(/QUESTION_ONLY_CANARY|COPIED_LIST_CANARY/u).count(), 0, 'raw exercises must not enter note');
  const requests = await json(page, 'trace');
  assert.equal(requests.length, 71, 'all extractable pages except the scanned page reached the adapter');
  assert.ok(JSON.stringify(requests).includes('FIRST_FINAL_CANARY'));
  assert.ok(JSON.stringify(requests).includes('SECOND_FINAL_CANARY'));
  assert.ok(JSON.stringify(requests).includes('QUESTION_ONLY_CANARY'));
  assert.ok(JSON.stringify(requests).includes('COPIED_LIST_CANARY'));
  checkRequestBoundary(requests, loaded);

  await button(page, 'Check chapter suggestion').click();
  await text(page, 'Suggestion blocked: ambiguous_match');
  assert.ok(await button(page, 'Check save handoff').isDisabled());
  await page.getByLabel('Unit', {exact: true}).selectOption('private-fixture-second-unit-id');
  await page.getByLabel('Chapter', {exact: true}).selectOption('private-fixture-second-chapter-id');
  await button(page, 'Confirm destination').click();
  await text(page, 'රසායන විද්‍යාව → ඔක්සිහරණය → හැඳින්වීම');
  await button(page, 'Check save handoff').click();
  await text(page, 'Handoff blocked: acknowledgement_required');
  await button(page, 'Acknowledge this partial preview').click();

  await button(page, 'Retry unaccepted batches').click();
  await status(page, 'settled');
  await text(page, '71 of 72 selected viewer pages accounted for');
  await text(page, 'PDF 2, viewer page 2: scan_needs_ocr');
  assert.equal(await page.getByText(/: rejected/u).count(), 0);
  await article.getByText(/SECOND_FINAL_CANARY/u).waitFor();
  await article.getByText('PDF 1 viewer page 2–3: question_only (2 page(s), 2 chunk(s))', {exact: true}).waitFor();
  assert.equal(await article.getByText(/QUESTION_ONLY_CANARY|COPIED_LIST_CANARY/u).count(), 0);
  const afterRetry = await json(page, 'trace');
  checkRequestBoundary(afterRetry, loaded);
  const replayed = afterRetry.slice(requests.length);
  assert.equal(replayed.length, 2);
  assert.ok(replayed[0].chunks[0].text.includes('COPIED_LIST_CANARY'));
  assert.ok(replayed[1].chunks[0].text.includes('SECOND_FINAL_CANARY'));
  assert.ok(requests.some(req => req.batchId === replayed[0].batchId));
  assert.ok(requests.some(req => req.batchId === replayed[1].batchId));

  await button(page, 'Check save handoff').click();
  await text(page, 'Handoff blocked: acknowledgement_required');
  await button(page, 'Acknowledge this partial preview').click();
  await button(page, 'Check save handoff').click();
  await text(page, 'Eligible read-only handoff. Nothing saved.');
  await button(page, 'Simulate chapter moved').click();
  await button(page, 'Check save handoff').click();
  await text(page, 'Destination blocked: destination_unavailable');
  await checkReadOnly(page);
  await page.reload();
  await status(page, 'idle');
  assert.equal(await article.count(), 0);
  await checkReadOnly(page);
}

async function checkCancel(page) {
  await choosePdfs(page);
  await button(page, 'Generate preview').click();
  await button(page, 'Release delayed provider').waitFor();
  await status(page, 'running');
  await button(page, 'Cancel preview').click();
  await status(page, 'cancelled');
  assert.equal(await json(page, 'aborts'), 1);
  await button(page, 'Release delayed provider').click();
  await text(page, 'Late synthetic reply released.');
  await status(page, 'cancelled');
  assert.equal((await json(page, 'trace')).length, 1);
  assert.equal(await page.getByRole('article', {name: 'Generated study note'}).count(), 0);
  assert.ok(await button(page, 'Check save handoff').isDisabled());
  await checkReadOnly(page);
}

async function checkReselection(page) {
  await choosePayloads(page, [reselectionOld]);
  await text(page, 'PDF 1: ' + fileName + ' (2 viewer pages)');
  const [oldSource] = await json(page, 'sources');
  assert.equal(oldSource.contentSha256, same(reselectionOld));
  await button(page, 'Generate preview').click();
  await button(page, 'Release old file provider').waitFor();
  await status(page, 'running');
  const initialRequests = await json(page, 'trace');
  assert.equal(initialRequests.length, 1);
  assert.match(initialRequests[0].chunks[0].text, /FILE_RESELECT_OLD_CANARY/u);

  // Replace the actual file while the old, non-cooperative provider is still pending.
  await choosePayloads(page, [reselectionNew]);
  await text(page, 'PDF 1: ' + fileName + ' (1 viewer pages)');
  await status(page, 'idle');
  const [newSource] = await json(page, 'sources');
  assert.equal(newSource.contentSha256, same(reselectionNew));
  assert.notEqual(newSource.sourceId, oldSource.sourceId);
  assert.notEqual(newSource.sourceVersion, oldSource.sourceVersion);
  assert.equal(await json(page, 'aborts'), 1);
  assert.ok(await button(page, 'Check save handoff').isDisabled());
  await button(page, 'Generate preview').click();
  await button(page, 'Release replacement file provider').waitFor();
  await status(page, 'running');
  await button(page, 'Release replacement file provider').click();
  await status(page, 'settled');
  const article = page.getByRole('article', {name: 'Generated study note'});
  await article.getByText(/FILE_RESELECT_NEW_CANARY/u).waitFor();
  const current = await article.innerText();
  assert.ok(!current.includes('FILE_RESELECT_OLD_CANARY'));

  // Let the abandoned result arrive only after the fresh preview is visibly settled.
  await button(page, 'Release old file provider').click();
  await text(page, 'Old file synthetic reply released.');
  await status(page, 'settled');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await article.innerText(), current, 'late stale result must leave the new preview untouched');
  const calls = await json(page, 'trace');
  assert.equal(calls.length, 2, 'only the original first call and the new file call ever dispatched');
  assert.match(calls[1].chunks[0].text, /FILE_RESELECT_NEW_CANARY/u);
  assert.notEqual(calls[0].batchId, calls[1].batchId);
  assert.equal(JSON.stringify(calls).includes('STALE_SECOND_PAGE_MUST_NOT_SEND'), false);
  checkRequestBoundary(calls, [oldSource, newSource]);
  await checkReadOnly(page);
}

async function checkFidelity(page) {
  await choosePayloads(page, [fidelityFixture, fidelitySafe]);
  await text(page, 'PDF 1: ' + fidelityFixture.name + ' (1 viewer pages)');
  await text(page, 'PDF 2: ' + fileName + ' (1 viewer pages)');
  const warning = 'Source text fidelity loss: PDF 1, viewer page 1 was withheld.';
  await text(page, warning);
  const loaded = await json(page, 'sources');
  assert.deepEqual(loaded.map(source => source.contentSha256), [same(fidelityFixture), same(fidelitySafe)]);
  assert.equal((await json(page, 'trace')).length, 0, 'PDF readiness is entirely local');

  await button(page, 'Generate preview').click();
  await status(page, 'settled');
  await text(page, '1 of 2 selected viewer pages accounted for');
  await text(page, 'PDF 1, viewer page 1: unreadable');
  await text(page, warning);
  const article = page.getByRole('article', {name: 'Generated study note'});
  await article.getByText(/FIDELITY_SAFE_CANARY/u).waitFor();
  const calls = await json(page, 'trace');
  assert.equal(calls.length, 1, 'fidelity-loss page never reaches the provider');
  assert.match(calls[0].chunks[0].text, /FIDELITY_SAFE_CANARY/u);
  assert.equal(/\p{Script=Sinhala}/u.test(calls[0].chunks[0].text), false);
  checkRequestBoundary(calls, loaded);

  await page.getByLabel('Unit', {exact: true}).selectOption('private-fixture-second-unit-id');
  await page.getByLabel('Chapter', {exact: true}).selectOption('private-fixture-second-chapter-id');
  await button(page, 'Confirm destination').click();
  await button(page, 'Check save handoff').click();
  await text(page, 'Handoff blocked: acknowledgement_required');
  await checkReadOnly(page);
}

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'studyflow-pdf-acceptance-'));
  let server;
  let browser;
  try {
    const [{createServer}, {default: react}] = await Promise.all([import('vite'), import('@vitejs/plugin-react')]);
    server = await createServer({
      root: project, configFile: false, cacheDir: path.join(temp, 'vite'), plugins: [react()],
      server: {
        host: '127.0.0.1', port: 0, strictPort: true, hmr: false, watch: null,
        fs: {allow: [project, fs.realpathSync(path.join(project, 'node_modules')), temp]},
      },
    });
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    const index = await (await fetch(origin + '/index.html')).text();
    assert.ok(!index.includes('pdfStudyNoteAcceptance') && !index.includes('notes read-only acceptance fixture'),
      'production HTML must not reference the isolated fixture');

    browser = await chromium.launch({
      headless: true, executablePath: process.env.PIP_CHROMIUM_PATH || undefined,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
    });
    const context = await browser.newContext({serviceWorkers: 'block'});
    const outside = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      outside.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    await context.addInitScript(({key, seed}) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, seed);
      const writes = [];
      Object.defineProperty(window, '__pdfFixtureWrites', {value: writes});
      for (const name of ['setItem', 'removeItem', 'clear']) {
        const original = Storage.prototype[name];
        Storage.prototype[name] = function (...args) {
          // Ignore unrelated no-op cleanup (e.g. removing an already absent dev-tool key).
          if (name === 'setItem' || (name === 'clear' ? this.length > 0 : this.getItem(args[0]) !== null)) writes.push(name);
          return original.apply(this, args);
        };
      }
      for (const [proto, methods] of [
        [window.IDBFactory?.prototype, ['open', 'deleteDatabase']],
        [window.CacheStorage?.prototype, ['open', 'delete']],
        [window.Cache?.prototype, ['put', 'add', 'addAll', 'delete']],
      ]) {
        for (const name of methods) {
          const original = proto?.[name];
          if (original) proto[name] = function (...args) {writes.push(name); return original.apply(this, args);};
        }
      }
    }, {key: storageKey, seed: storageSeed});
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error));
    const fixture = origin + '/tests/notes/pdfStudyNoteAcceptance.html';
    try {
      const scenarios = {
        core: [fixture, checkMountedFlow],
        cancel: [fixture + '?provider=held', checkCancel],
        reselection: [fixture + '?provider=reselection', checkReselection],
        fidelity: [fixture, checkFidelity],
      };
      const selected = process.env.STUDYFLOW_PDF_ACCEPTANCE_ONLY;
      if (selected) assert.ok(Object.hasOwn(scenarios, selected), 'unknown acceptance scenario: ' + selected);
      for (const [name, [url, check]] of Object.entries(scenarios)) {
        if (selected && name !== selected) continue;
        await page.goto(url);
        await check(page);
        console.log('PASS ' + name);
      }
    } catch (error) {
      console.error('Fixture state:', (await page.locator('body').innerText()).slice(0, 1800));
      if (pageErrors.length) console.error('Browser errors:', pageErrors);
      throw error;
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(outside, []);
    console.log('PDF notes Chromium acceptance passed with the real local adapter, no external requests or workspace writes.');
  } finally {
    await browser?.close();
    await server?.close();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
