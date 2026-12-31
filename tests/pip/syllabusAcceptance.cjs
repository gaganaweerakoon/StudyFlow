const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const { readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');

const maxChapter = [5, 3, 3, 5, 4, 6, 4, 7, 6, 3, 5, 7, 4, 7];
const expected = maxChapter.flatMap((count, index) =>
  Array.from({ length: count }, (_, chapter) => `${index + 1}.${chapter + 1}`));
const unitSamples = ['පරමාණුක ව්‍යුහය', 'රසායනික ගණනය', 'චාලක රසායනය', 'සමතුලිතතාව', 'විද්‍යුත් රසායනය'];
const fixtureUrl = 'http://127.0.0.1:4173/tests/pip/syllabus-fixture.html';
const chatEndpoint = '**/api/study-assistant/chat';
const needle = 'DO_NOT_SEND_EXCLUDED_NOTE_79D';

function eventResponse(events) {
  return { contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' };
}

async function verifyExclusions(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12_000);
  try {
    const requests = [];
    await page.route('**/api/study-assistant/status', route => route.fulfill({ json: { geminiConfigured: true } }));
    await page.route(chatEndpoint, async route => {
      const request = route.request().postDataJSON();
      if (request.studyGeneration === 'turn_intent' || request.prompt.startsWith('Write a crisp 3 to 6 word title')) {
        return route.fulfill(eventResponse([{ type: 'text', text: JSON.stringify({ routingText: request.prompt, explicitWrite: false, detailed: false, reminder: 'none' }) }, { type: 'done' }]));
      }
      if (!request.prompt.includes('fixture request')) return route.fulfill(eventResponse([{ type: 'text', text: 'Test' }, { type: 'done' }]));
      requests.push(request);
      return route.fulfill(eventResponse(requests.length === 1
        ? [{ type: 'error', message: 'Fixture failure', status: 400 }]
        : [{ type: 'text', text: 'Fixture response' }, { type: 'done' }]));
    });
    await page.goto(fixtureUrl);
    await page.getByRole('button', { name: 'Open chat fixture' }).click();
    const editor = page.getByRole('textbox', { name: 'Message Pip' });
    await editor.fill('/explain @Fixture Subject #notes fixture request');
    await page.getByLabel('Request context', { exact: true }).click();
    await page.getByRole('button', { name: /Remove #notes/i }).click();
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('button', { name: /Retry/i }).first().click();
    await page.getByLabel('Pip', { exact: true }).getByText('Fixture response', { exact: true }).waitFor({ state: 'attached' });
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/study-assistant/chat') &&
        response.request().postDataJSON()?.prompt?.includes('fixture request')),
      page.getByRole('button', { name: 'Regenerate reply' }).first().click(),
    ]);
    assert.equal(requests.length, 3, 'Initial send, Retry and Regenerate should each send one request');
    for (const request of requests) {
      assert.ok(!JSON.stringify(request).includes(needle), 'Excluded note text reached the provider');
      assert.ok(!request.clientContext.includes('#notes'), 'Excluded note channel was reintroduced');
    }
    console.log('Verified note exclusion on send, Retry, and Regenerate.');
  } finally { await page.close(); }
}

async function verifyScopePicker(browser) {
  const page = await browser.newPage({ viewport: { width: 860, height: 900 } });
  page.setDefaultTimeout(8_000);
  const requests = [];
  try {
    await page.route('**/api/study-assistant/status', route => route.fulfill({ json: { geminiConfigured: true } }));
    await page.route(chatEndpoint, async route => {
      const request = route.request().postDataJSON();
      if (request.studyGeneration === 'turn_intent' || request.prompt.startsWith('Write a crisp 3 to 6 word title')) {
        return route.fulfill(eventResponse([{ type: 'text', text: JSON.stringify({
          routingText: request.prompt, explicitWrite: false, detailed: false, reminder: 'none',
          ...(request.prompt === 'Remember to lead with an example' ? {
            memoryUpdate: { action: 'remember', field: 'general', value: 'Lead with an example' },
          } : {}),
        }) }, { type: 'done' }]));
      }
      if (request.prompt.startsWith('Generate 2 or 3 concise')) {
        return route.fulfill(eventResponse([{ type: 'text', text: '[]' }, { type: 'done' }]));
      }
      requests.push(request);
      return route.fulfill(eventResponse([{ type: 'text', text: 'Pip fixture reply ' + requests.length }, { type: 'done' }]));
    });
    await page.goto(fixtureUrl + '?mentions');
    await page.getByRole('button', { name: 'Create clean subject' }).click();
    const created = JSON.parse(await page.getByTestId('created-subject').textContent());
    assert.equal(created.name, 'New Subject');
    assert.deepEqual(created.chapters, []);
    assert.equal(created.units?.length ?? 0, 0);

    await page.getByRole('button', { name: 'Open chat fixture' }).click();
    const editor = page.getByRole('textbox', { name: 'Message Pip' });
    const send = page.getByRole('button', { name: 'Send message' });
    // Chromium's minimal headless shell does not always apply text-editing defaults.
    const draft = value => editor.evaluate((input, next) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, next);
      input.focus();
      input.setSelectionRange(next.length, next.length);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await draft('/explain @');
    const subjectPicker = page.getByRole('listbox', { name: 'Mention a subject' });
    await subjectPicker.getByRole('option', { name: /Fixture Subject/ }).click();
    const units = page.getByRole('listbox', { name: 'Units in Fixture Subject' });
    await units.waitFor();
    assert.equal(await units.getByRole('option').count(), 2);
    await editor.press('Tab');
    await units.waitFor({ state: 'hidden' });
    assert.equal((await editor.inputValue()).trim(), '/explain @Fixture Subject');

    await draft('/explain @Fixture Subject @');
    await units.getByRole('option', { name: /Spoken Japanese/ }).click();
    const chapters = page.getByRole('listbox', { name: 'Chapters in Spoken Japanese' });
    await chapters.waitFor();
    assert.equal(await chapters.getByRole('option').count(), 1);
    const label = chapters.locator('.pip-popover-option-label');
    assert.deepEqual(await label.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.textOverflow, style.whiteSpace, style.overflowX];
    }), ['ellipsis', 'nowrap', 'hidden']);
    const fullTitle = await chapters.getByRole('option').getAttribute('title');
    assert.ok(fullTitle.includes('挨拶と自己紹介') && fullTitle.length > 320);
    await editor.press('Enter');
    await chapters.waitFor({ state: 'hidden' });
    assert.match(await editor.inputValue(), /@Fixture Subject @Spoken Japanese @挨拶と自己紹介/);
    assert.equal(await page.getByRole('dialog', { name: 'Context and privacy' }).count(), 0);
    await send.click();
    await page.getByText('Pip fixture reply 1', { exact: true }).waitFor({ state: 'attached' });
    assert.match(requests[0].clientContext, /Fixture Subject \/ 1\. Spoken Japanese \/ 1\.1 挨拶と自己紹介/);

    await editor.fill('Could you give another example?');
    await send.click();
    await page.getByText('Pip fixture reply 2', { exact: true }).waitFor({ state: 'attached' });
    assert.match(requests[1].clientContext, /Spoken Japanese \/ 1\.1 挨拶と自己紹介/);
    assert.equal(await page.locator('.pip-sent-mentions').count(), 0);

    await editor.fill('/save Follow-up note');
    await send.click();
    await page.getByText(/Review the note from the previous reply/).waitFor({ state: 'attached' });
    await page.getByText(/Destination · Fixture Subject \/ 1\. Spoken Japanese/).waitFor({ state: 'attached' });

    await draft('/syllabus @Fixture Subject @');
    await units.getByRole('option', { name: /Written Japanese/ }).click();
    await editor.press('Tab');
    await send.click();
    const syllabusReply = page.getByLabel('Pip', { exact: true }).getByText(/Writing systems/);
    await syllabusReply.waitFor({ state: 'attached' });
    assert.ok(!(await syllabusReply.textContent()).includes('Spoken Japanese'));

    await page.getByRole('button', { name: 'New chat', exact: true }).click();
    await editor.fill('/explain A new unrelated topic');
    await send.click();
    await page.getByText('Pip fixture reply 3', { exact: true }).waitFor({ state: 'attached' });
    assert.ok(!requests[2].clientContext.includes('Focused syllabus scope'));
    await editor.fill('/progress @Fixture Subject');
    await send.click();
    const progress = page.getByRole('region', { name: 'Study progress' });
    await progress.waitFor({ state: 'attached' });
    assert.equal(requests.length, 3, 'The local card should not call Gemini');
    assert.match(await progress.textContent(), /Total logged45m/);
    assert.match(await progress.textContent(), /Scheduled this week2h/);
    assert.equal(await progress.getByRole('progressbar', { name: 'Tasks' }).getAttribute('max'), '1');
    const choice = progress.getByRole('combobox', { name: 'Progress subject' });
    const alternative = created.id;
    await choice.selectOption(alternative);
    assert.match(await progress.textContent(), /Scheduled this week0m/);
    await choice.selectOption('syllabus-test');
    await progress.getByRole('combobox', { name: 'AI review focus' }).selectOption('Schedule');
    await progress.getByRole('button', { name: 'Generate review' }).click();
    await progress.getByText('Pip fixture reply 4', { exact: true }).waitFor({ state: 'attached' });
    assert.equal(JSON.parse(requests[3].context).area, 'Schedule');
    assert.deepEqual(requests[3].allowedTools, []);
    assert.match(requests[3].clientContext, /language of the referenced learning material/);
    await editor.fill('Remember to lead with an example');
    await send.click();
    const remember = page.getByRole('button', { name: 'Save preference', exact: true });
    await remember.waitFor({ state: 'attached' });
    const memory = page.getByTestId('memory-fixture');
    assert.deepEqual(JSON.parse(await memory.textContent()), {});
    await remember.evaluate(button => button.click());
    assert.deepEqual(JSON.parse(await memory.textContent()), { general: 'Lead with an example' });
    await editor.fill('/forget general');
    await send.click();
    await page.getByText('Memory removed · General preferences', { exact: true }).waitFor({ state: 'attached' });
    assert.deepEqual(JSON.parse(await memory.textContent()), {});
    await editor.fill('/tasks');
    await send.click();
    const taskLink = page.getByRole('link', { name: '読解 · Reading practice', exact: true });
    await taskLink.waitFor({ state: 'attached' });
    assert.match(await taskLink.getAttribute('href'), /item=fixture-task/);
    assert.match(await taskLink.locator('..').textContent(), /2026-12-01/);
    assert.equal(await page.getByRole('button', { name: '読解 · Reading practice', exact: true }).count(), 0);
    await taskLink.evaluate(link => link.click());
    await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid=command-destination]').textContent).route === 'tasks');
    const destination = JSON.parse(await page.getByTestId('command-destination').textContent());
    assert.equal(destination.task.taskId, 'fixture-task');
    assert.equal(destination.task.scope, 'all');
    console.log('Verified optional pickers, truncation, scoped follow-ups, inherited note destination, and empty new subjects.');
  } finally { await page.close(); }
}

async function inspectActualPdf(browser) {
  const file = process.env.SYLLABUS_PDF;
  assert.ok(file, 'Set SYLLABUS_PDF to the source PDF');
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), '1c6306f2e6ca2713ca1831d33aeb301daedd8e2d0df573df2534e22e42f6c97e');
  const page = await browser.newPage();
  await page.addInitScript(() => {
    // The test runner may use an older Chromium than the PDF.js visual workers target.
    if (!Map.prototype.getOrInsertComputed) Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
      value(key, compute) {
        if (!this.has(key)) this.set(key, compute(key));
        return this.get(key);
      },
    });
  });
  try {
    await page.goto(fixtureUrl);
    await page.getByRole('button', { name: 'Import Syllabus', exact: true }).click();
    await page.locator('input[type=file]').setInputFiles(file);
    const local = await page.evaluate(async () => {
      const { openPdf, readFileData, preparePages } = await import('/src/notes/pdf.ts');
      const { syllabusMarkdownBatches } = await import('/src/notes/syllabusMarkdown.ts');
      const { compactNumberedSyllabus } = await import('/src/notes/syllabusOutline.ts');
      const pdf = await openPdf(await readFileData(document.querySelector('input[type=file]').files[0]), true);
      try {
        const pages = await preparePages(pdf, false, undefined, true);
        const input = pages.map((value, index) => ({ ...value, number: index + 1, markdown: value.text, needsRecovery: Boolean(value.unreliableText) }));
        const compact = compactNumberedSyllabus(input);
        return { pages: pages.length, compact: compact && { chars: compact.markdown.length, codes: compact.codes, units: compact.units.length },
          broken: pages.flatMap((value, index) => value.unreliableText || !value.text.trim() ? [index + 1] : []),
          chars: pages.reduce((sum, value) => sum + value.text.length, 0),
          batches: syllabusMarkdownBatches(pages.map((value, index) => ({ number: index + 1, markdown: value.text }))).length,
          unitTable: pages[5].text,
        };
      } finally { await pdf.destroy(); }
    });
    assert.equal(local.pages, 69);
    for (const sample of unitSamples) assert.ok(local.unitTable.includes(sample), 'Local Unicode unit table missing ' + sample);
    console.log('Attached PDF local extraction:', { pages: local.pages, recoveryPages: local.broken, textCharacters: local.chars, textBatches: local.batches, compactCharacters: local.compact?.chars, compactChapters: local.compact?.codes.length });
    assert.equal(local.broken.length, 0, 'Unexpected image recovery for the reference PDF');
    assert.equal(local.compact?.units, 14);
    assert.deepEqual([...local.compact.codes].sort(), [...expected].sort());
    assert.ok(local.compact.chars < local.chars / 3, 'Compact outline should be under one third of the full Markdown');
    if (!process.env.PIP_SYLLABUS_LIVE) return;

    const measured = { textRequests: 0, imageRequests: 0, inputTokens: 0, outputTokens: 0 };
    await page.route(chatEndpoint, async route => {
      const req = route.request().postDataJSON();
      if (req.studyGeneration === 'syllabus_bundle') measured.textRequests++;
      else if (req.studyGeneration === 'syllabus_page_markdown') measured.imageRequests++;
      else return route.continue();
      // Buffer the live server result for measurement. Chromium can discard the body of a
      // streaming response before Playwright's response observer asks DevTools for it.
      const response = await route.fetch({ timeout: 120_000 });
      const body = await response.text();
      console.log('Live syllabus request', req.studyGeneration, 'HTTP', response.status(), 'characters', req.context.length);
      for (const line of body.trim().split('\n')) {
        try {
          const event = JSON.parse(line);
          if (event.type === 'usage') {
            measured.inputTokens += event.usage.input;
            measured.outputTokens += event.usage.output;
          }
        } catch { /* An HTTP provider error is handled in the importer. */ }
      }
      await route.fulfill({ response, body });
    });
    await page.getByRole('button', { name: 'Analyze with Pip', exact: true }).click();
    await page.getByText(/Analyzed .*69 PDF pages/).or(page.getByRole('alert')).first().waitFor({ timeout: 135_000, state: 'attached' });
    const alert = await page.getByRole('alert').allTextContents();
    assert.deepEqual(alert, [], 'Live pipeline showed: ' + alert.join(' '));
    const dialog = page.getByRole('dialog');
    const titleInputs = dialog.getByLabel('Imported chapter title');
    const titles = await titleInputs.evaluateAll(inputs => inputs.map(input => input.value));
    const unitNames = await dialog.getByLabel('Unit for imported chapter').evaluateAll(inputs => inputs.map(input => input.value));
    const byCode = titles.map((title, index) => ({ code: title.trim().match(/^(\d+\.\d+)\b/)?.[1], title, unit: unitNames[index] }));
    const actual = new Set(byCode.map(row => row.code));
    const missing = expected.filter(code => !actual.has(code));
    const extra = byCode.filter(row => !expected.includes(row.code));
    const units = [...new Set(unitNames)];
    const report = { expectedUnits: 14, expectedChapters: expected.length, extractedUnits: units.length,
      extractedChapters: titles.length, missing, extra, units, byCode, measured };
    writeFileSync('syllabus-validation.json', JSON.stringify(report, null, 2));
    console.log('Live comparison:', { ...report, units: undefined, byCode: undefined });
    assert.deepEqual(missing, []);
    assert.deepEqual(extra, []);
    assert.equal(titles.length, expected.length);
    assert.equal(units.length, 14);
    for (const sample of unitSamples) assert.ok(units.some(unit => unit.includes(sample)), 'Live output missing Sinhala unit ' + sample);
    assert.equal(measured.imageRequests, 0);
    const coverage = dialog.getByRole('checkbox', { name: /reviewed these contents entries/i });
    if (await coverage.count()) await coverage.check();
    await dialog.getByRole('button', { name: /Approve & Import Selected/ }).click();
    const imported = JSON.parse(await page.getByTestId('subject-tree').textContent());
    assert.equal(imported.chapters.length, expected.length);
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM, args: ['--no-sandbox'] });
  try {
    await verifyExclusions(browser);
    await verifyScopePicker(browser);
    await inspectActualPdf(browser);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
