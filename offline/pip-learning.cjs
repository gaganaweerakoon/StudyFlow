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
    page.on('dialog', (dialog) => { errors.push('Unexpected browser prompt: ' + dialog.type()); void dialog.dismiss(); });
    await click('AI Assistant');
    assert.equal(await page.getByRole('button', { name: 'Study Tools' }).count(), 0);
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
    assert.equal(await page.getByText('Study this reply').count(), 0);
    assert.ok(await page.evaluate(() => window.calls.some(r => r.studyGeneration !== 'turn_intent')));
    const calls = await page.evaluate(() => window.calls.length);
    await page.getByRole('button', { name: 'Context and privacy controls' }).click();
    await page.getByText('Review dialog before sending').click();
    await page.keyboard.press('Escape');
    await input.fill('Review this question first');
    await input.press('Enter');
    await page.locator('dialog.pip-review').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog.pip-review').waitFor({state: 'hidden'});
    assert.equal(await page.evaluate(() => window.calls.length), calls);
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
