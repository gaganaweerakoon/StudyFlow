// Run against a prepared production build. Tauri IPC is a disposable CAS fixture.
// Real SQLite rotation is tested in studyflow-storage and the Windows updater job.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('dist');
const server = createServer((req, res) => {
  const file = path.resolve(root, '.' + (req.url === '/' ? '/index.html' : req.url.split('?')[0]));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader(
    'Content-Type',
    {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.mjs': 'application/javascript',
      '.css': 'text/css',
      '.wasm': 'application/wasm',
    }[path.extname(file)] || 'application/octet-stream',
  );
  fs.createReadStream(file).pipe(res);
});
// Tiny, text-layer-only PDF fixture. All content is ASCII so string offsets are byte offsets.
function pagesPdf(lines) {
  const children = lines.map((_, i) => 4 + 2 * i + ' 0 R');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + children.join(' ') + '] /Count ' + lines.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const line of lines) {
    const content = 'BT /F1 12 Tf 30 250 Td (' + line + ') Tj ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
      '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const start = pdf.length;
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
    return String(start).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(pdf);
}
async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM, args: ['--no-sandbox'] });
  const page = await browser.newPage({ timezoneId: 'Asia/Colombo', viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(45000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const task = 'Chemical Kinetics – Day 01';
  try {
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
    );
    await page.addInitScript((title) => {
      const seed = {
        subjects: [
          {
            id: 'chem',
            name: 'Chemistry',
            code: 'CHEM',
            color: '#4060ac',
            units: [],
            chapters: [],
            weeklyGoalHours: 4,
          },
        ],
        tasks: [
          {
            id: 'day1',
            subjectId: 'chem',
            title,
            status: 'todo',
            priority: 'medium',
            dueDate: '2026-12-01',
            description: '',
            dueLabel: '2026-12-01',
            estimatedMinutes: 150,
            subtasks: [],
          },
        ],
        goals: [],
        notes: [],
        sessions: [],
        focusHistory: [],
        preferences: {
          name: 'QA',
          email: '',
          major: '',
          reducedMotion: true,
          pomodoroFocusMin: 25,
          localBackupAuto: true,
        },
      };
      if (!localStorage.workspace) localStorage.workspace = JSON.stringify({ revision: 1, data: seed });
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        unregisterCallback: () => {},
        invoke: async (cmd, args = {}) => {
          const key = args.document;
          if (cmd === 'load_snapshot') return JSON.parse(localStorage[key] || 'null');
          if (cmd === 'save_snapshot') {
            if (sessionStorage.fail && key === 'workspace') throw Error('Disk full');
            if ((JSON.parse(localStorage[key] || 'null')?.revision ?? 0) !== args.revision)
              throw Error('CAS conflict');
            const revision = args.revision + 1;
            localStorage[key] = JSON.stringify({ revision, data: args.data });
            return revision;
          }
          if (cmd === 'offline_copy') {
            if (args.revision !== JSON.parse(localStorage.workspace).revision) throw Error('Stale backup');
            localStorage[args.action] = localStorage.workspace;
            return 'synthetic.sqlite';
          }
          if (cmd === 'backup_info')
            return args.index != null
              ? {
                  name: 'synthetic.sqlite',
                  modified: Date.now(),
                  workspace: JSON.parse(localStorage.backup).data,
                }
              : { path: 'synthetic.sqlite', times: [Date.now()] };
          if (cmd === 'assistant_saved_providers') return ['gemini'];
          if (cmd === 'assistant_chat') {
            (window.calls ??= []).push(args.request);
            const steps = ['Ion', 'Atom'].map((term) => ({
              term,
              definition: 'Description of ' + term,
              question: 'Name the ' + term,
              hint: 'a clue',
              example: 'Sample',
              quote: 'A charged particle',
              parent: '',
            }));
            args.events.onmessage({
              type: 'text',
              text:
                args.request.studyGeneration === 'lesson'
                  ? JSON.stringify({ steps })
                  : args.request.studyGeneration === 'turn_intent'
                    ? JSON.stringify({
                        routingText: 'Explain quadratics',
                        explicitWrite: false,
                        detailed: false,
                        reminder: 'none',
                      })
                    : 'Parabolas represent quadratic functions. Symmetry divides the curve into two halves.\ny = x^2 - 2\n\n```pip-interactive\n' +
                      JSON.stringify({
                        title: 'Compare curves',
                        controls: [
                          { id: 'a', type: 'slider', label: 'Factor', min: 1, max: 4, step: 1, default: 1 },
                        ],
                        visual: {
                          type: 'plot',
                          xLabel: 'x',
                          yLabel: 'y',
                          xMin: -2,
                          xMax: 2,
                          yMin: -4,
                          yMax: 4,
                          curves: [
                            { label: 'Parabola', expr: 'a*x^2-2' },
                            { label: 'Line', expr: 'x' },
                          ],
                        },
                      }) +
                      '\n```',
            });
            args.events.onmessage({ type: 'usage', usage: { input: 90, output: 50, total: 140, cached: 0 } });
            args.events.onmessage({ type: 'done' });
            return;
          }
          if (cmd === 'check_for_app_update') return { available: false };
          if (cmd === 'plugin:event|listen') return 1;
          return null;
        },
      };
    }, task);
    await page.goto(origin);
    const click = async (text) => page.getByText(text, { exact: true }).first().click();
    const read = () => page.evaluate(() => JSON.parse(localStorage.workspace).data);
    page.on('dialog', (d) => d.accept());
    await click('AI Assistant');
    // The header button ships on the interface branch. Require its mount
    // when rehearsing both PRs, and exercise it whenever present.
    const context = page.locator('.pip-header').getByRole('button', { name: 'Context', exact: true });
    if (process.env.PIP_REQUIRE_CONTEXT || await context.count()) {
      await context.click();
      const panel = page.getByRole('dialog', { name: 'Pip context' });
      await panel.getByText('What Pip can use').waitFor();
      await panel.getByRole('button', { name: 'Done' }).click();
      await panel.waitFor({ state: 'hidden' });
      console.log('PASS Context header');
    }
    await click('Study Tools');
    const dlg = page.locator('dialog.pip-study');
    const mat = dlg.getByRole('textbox', { name: 'Study material', exact: true });
    const field = dlg.getByLabel('Topic', { exact: true });
    const save = async (name, file) => {
      const [d] = await Promise.all([page.waitForEvent('download'), click(name)]);
      assert.equal(d.suggestedFilename(), file);
      assert.ok(fs.statSync(await d.path()).size > 20);
    };
    await mat.fill('Ion: A charged particle\nAtom: Smallest unit of an element\nProton: A positive particle');
    await field.fill('Chemistry');
    await click('Build offline lesson');
    await save('Diagram SVG', 'lesson.svg');
    await save('Notes Markdown', 'lesson.md');
    await save('Cards TSV', 'cards.tsv');
    await save('Exam CSV', 'exam.csv');
    await click('Start exam');
    await dlg.locator('fieldset').first().getByText('Ion', { exact: true }).click();
    await click('Grade exam');
    await dlg.getByText(/Score 33%/).waitFor();
    await click('Save study pack');
    await click('Review & plan');
    await click('Flip card');
    await click('good');
    await click('Preview schedule');
    await click('Add selected blocks');
    await click('Graph & code');
    await save('Export SVG', 'graph.svg');
    await click('Animate trace');
    await click('Pause');
    await click('Fit & plot');
    await save('Data CSV', 'data.csv');
    await click('Run locally');
    const python = dlg.getByLabel('Python code');
    const stdout = dlg.getByLabel('Python output');
    await python.fill('print(sum(x*x for x in range(5)))');
    await click('Run Python');
    await stdout.filter({ hasText: '30' }).waitFor();
    await python.fill('while True: pass');
    await click('Run Python');
    await stdout.filter({ hasText: 'Execution timed out' }).waitFor();
    await python.fill('print(len(points))');
    await click('Insert plotted points');
    await click('Run Python');
    await stdout.filter({ hasText: /^4\s*$/ }).waitFor();
    await page.waitForFunction(() => JSON.parse(localStorage.workspace).data.sessions.length >= 4);
    const data = await read();
    console.log(
      'stored',
      data.notes.length,
      data.decks?.length,
      data.flashcards?.length,
      data.quizzes?.[0]?.lastScore,
      data.sessions.length,
    );
    assert.equal(data.notes.length, 1);
    assert.equal(data.decks.filter((d) => d.title === 'Chemistry').length, 1);
    assert.equal(data.flashcards.length, 3);
    assert.ok(data.flashcards.some((c) => c.intervalDays === 3));
    assert.equal(data.quizzes[0].lastScore, 33);
    assert.ok(data.sessions.length >= 4);
    assert.equal(await page.evaluate(() => window.calls?.length ?? 0), 0);
    await page.reload();
    await click('AI Assistant');
    await click('Study Tools');
    await click('Review & plan');
    await dlg.getByText(/2 due for review/).waitFor();
    await click('Learn');
    await field.fill('Atoms');
    await click('Research and sources');
    await mat.fill('Positive ions lose electrons.');
    await dlg.getByLabel('Source title or URL').fill('Lab notebook');
    await click('Keep excerpt and add another');
    await mat.fill('Email demo@example.org');
    await dlg.locator('input[type=file]').setInputFiles({
      name: 'Particles.pdf',
      mimeType: 'application/pdf',
      buffer: pagesPdf(['Private unrelated material', 'Atoms and ions. A charged particle.']),
    });
    const pages = dlg.locator('.st-excerpts label');
    await pages.first().waitFor();
    assert.match(await pages.first().innerText(), /page 2/);
    await pages.nth(1).locator('input').uncheck();

    await dlg.getByLabel(/Keep completed Gemini steps/).check();
    await click('Preview Gemini request');
    assert.equal(await page.evaluate(() => window.calls?.length ?? 0), 0);
    await click('Send to Gemini');
    await dlg.getByText(/Quote matched/).waitFor();
    const calls = await page.evaluate(() => window.calls);
    assert.equal(calls.length, 1);
    assert.match(calls[0].context, /Positive ions lose electrons/);
    assert.match(calls[0].context, /Particles.pdf · page 2/);
    assert.doesNotMatch(calls[0].context, /Private unrelated|page 1|pdfBase64/);
    assert.equal(calls[0].documents, undefined);
    assert.equal(calls[0].thinkingLevel, 'MEDIUM');
    assert.equal(calls[0].studyGeneration, 'lesson');
    assert.deepEqual(calls[0].history, []);
    assert.doesNotMatch(JSON.stringify(calls), /demo@example|Kinetics|Smallest unit/);
    await page.reload();
    await click('AI Assistant');
    await click('Study Tools');
    await click('Restore steps');
    await dlg.getByText('Description of Ion', { exact: true }).waitFor();
    await click('Discard checkpoint');
    await dlg.getByRole('button', { name: 'Close Study Tools' }).click();
    const input = page.locator('.pip-input textarea').first();
    await input.fill('Explain quadratics');
    await input.press('Enter');
    const trace = page.getByRole('slider', { name: 'Trace graph' }).first();
    await trace.focus();
    await trace.press('ArrowRight');
    await page.getByRole('button', { name: 'Zoom in plot' }).first().click();
    await page.getByText('2×', { exact: true }).first().waitFor();
    const line = page.getByRole('button', { name: /^Line =/ }).first();
    await line.click();
    await page.getByRole('button', { name: 'Line', exact: true, pressed: false }).first().waitFor();
    await click('Reset plot');
    await click('Study this reply');
    assert.match(await mat.inputValue(), /Parabolas/);
    await click('Explore this equation in Graph & code');
    assert.equal(await dlg.getByLabel('f(x)', { exact: true }).inputValue(), 'x^2 - 2');
    await dlg.getByLabel('Tangent').check();
    await click('Learn');
    await click('Build offline lesson');
    await dlg
      .getByText(/Fill the gap/)
      .first()
      .waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS browser');
  } catch (e) {
    console.error(errors, (await page.locator('body').innerText()).slice(-1400));
    throw e;
  } finally {
    await browser.close();
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
