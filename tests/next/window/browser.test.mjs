// Run after build:offline with PIP_DRIVER and PIP_CHROMIUM from docs/next/verification.md.
// The current integration branch includes the review and context controller.
// Only the owner runs the production entry. Playwright intercepts all requests.
// No desktop, Tauri credentials, live provider or personal profile is used.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';

const root = resolve('dist');
const origin = 'https://studyflow.test';
const { PIP_DRIVER, PIP_CHROMIUM } = process.env;

function syntheticDesktop() {
  if (location.protocol === 'about:') return;
  const label = 'main';
  if (label === 'main' && !localStorage.workspace) {
    localStorage.workspace = JSON.stringify({
      revision: 1,
      data: {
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
        tasks: [],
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
      },
    });
  }
  let generation = 0;
  const handlers = new Map();
  const subscriptions = new Map();
  let next = 0;
  const qa = (window.qa = {
    commands: [],
    calls: [],
    mode: 'crop',
    captures: 0,
    shortcut: false,
    emit(event, payload) {
      for (const [id, name] of subscriptions) {
        if (name === event) handlers.get(id)?.({ id, event, payload });
      }
    },
  });

  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (_, id) => subscriptions.delete(id),
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label } },
    transformCallback(callback) {
      handlers.set(++next, callback);
      return next;
    },
    unregisterCallback: (id) => handlers.delete(id),
    async invoke(cmd, args = {}) {
      qa.commands.push(cmd);
      if (cmd === 'plugin:event|listen') {
        subscriptions.set(args.handler, args.event);
        return args.handler;
      }
      if (cmd === 'plugin:event|unlisten') return;
      switch (cmd) {
        case 'reminder_enabled':
          return true;
        case 'show_study_reminder':
          if (args.id === 'pc:test') qa.testAlert = args;
          return;
        case 'open_pip_window':
          return ++generation;
        case 'pip_window_state':
          if (args.generation !== generation) throw Error('expired');
          qa.revealed = !args.close;
          return;
        case 'load_snapshot':
          return JSON.parse(localStorage[args.document] || 'null');
        case 'save_snapshot': {
          const revision = JSON.parse(localStorage[args.document] || 'null')?.revision ?? 0;
          if (revision !== args.revision) throw Error('CAS conflict');
          localStorage[args.document] = JSON.stringify({ revision: revision + 1, data: args.data });
          return revision + 1;
        }
        case 'check_for_app_update':
          return qa.update ?? { available: false };
        case 'download_app_update':
          (qa.transfers ??= []).push(args);
          if (!args.full && qa.interrupt) throw Error('Download interrupted');
          qa.emit('update-download-progress', { downloaded: 100, total: qa.update.full_size_bytes, speed_bps: 25 });
          await new Promise(resolve => { qa.transferDone = resolve; });
          return;
        case 'assistant_saved_providers':
          return ['gemini'];
        case 'assistant_chat':
          qa.calls.push(args.request);
          if (qa.failOnce && !args.request.studyGeneration) {
            qa.failOnce = false;
            args.events.onmessage({ type: 'error', status: 401, message: 'Synthetic rejection' });
            return;
          }
          const text =
            args.request.studyGeneration === 'turn_intent'
              ? JSON.stringify({
                  routingText: args.request.prompt,
                  explicitWrite: false,
                  detailed: false,
                  reminder: 'none',
                })
              : args.request.image
                ? 'A private image reply.'
                : 'The synthetic answer is 42.';
          args.events.onmessage({ type: 'text', text });
          if (qa.holdReply && !args.request.studyGeneration)
            await new Promise((resolve) => {
              qa.finishReply = resolve;
            });
          args.events.onmessage({ type: 'done' });
          return;
        case 'focus_main_window':
          return;
        case 'pip_capture_supported':
          return true;
        case 'pip_shortcut_available':
          return qa.shortcut;
        case 'capture_for_pip': {
          qa.captures++;
          if (qa.mode === 'cancel') return new ArrayBuffer(0);
          if (qa.mode === 'delay')
            await new Promise((resolve) => {
              qa.finish = resolve;
            });
          // Simulate a late native completion even after a cancellation request.
          const crop = new Uint8Array(8 + 24 * 16 * 4);
          crop.set([24, 0, 0, 0, 16, 0, 0, 0]);
          crop.fill(255, 8);
          return crop.buffer;
        }
      }
      return null;
    },
  };
}

const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const composer = (page) => page.getByRole('textbox', { name: 'Message Pip' });
const remove = (page) => button(page, 'Remove Screenshot.png');
const calls = (main) => main.evaluate(() => qa.calls.length);
async function privacy(main, name, enabled) {
  await button(main, 'Context and privacy controls').click();
  await main.getByRole('checkbox', { name }).setChecked(enabled);
  await main.keyboard.press('Escape');
}

describe('Pip desktop with synthetic IPC', { skip: !PIP_DRIVER || !PIP_CHROMIUM }, () => {
  let browser;
  before(async () => {
    assert.ok(existsSync(resolve(root, 'index.html')), 'Run build:offline first');
    const { chromium } = await import(pathToFileURL(resolve(PIP_DRIVER, 'index.mjs')));
    browser = await chromium.launch({ executablePath: PIP_CHROMIUM });
  });
  after(() => browser?.close());

  async function open(t) {
    const context = await browser.newContext({
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      deviceScaleFactor: 1.5,
      viewport: { width: 1440, height: 920 },
    });
    const errors = [];
    t.after(async () => {
      await context.close();
      assert.deepEqual(errors, []);
    });
    context.on('weberror', (event) => errors.push(event.error().message));
    context.setDefaultTimeout(25000);
    context.setDefaultNavigationTimeout(30000);
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      const file = resolve(root, '.' + url.pathname);
      if (url.origin !== origin || !file.startsWith(root + sep) || !existsSync(file)) {
        return route.abort();
      }
      return route.fulfill({ path: file });
    });
    const main = await context.newPage();
    await main.addInitScript(syntheticDesktop);
    await main.goto(origin + '/index.html');
    await main.getByText('AI Assistant', { exact: true }).first().click();
    await button(main, 'Study Tools').first().waitFor();
    const launch = async (savedTitle) => {
      const popup = main.waitForEvent('popup');
      await button(main, 'Open Pip in a separate window').press('Enter');
      const pip = await popup;
      await pip.setViewportSize({ width: 340, height: 390 });
      await main.waitForFunction(() => qa.revealed);
      // The original chat opens history automatically when multiple threads
      // exist. The detached component starts with the composer instead.
      const history = pip.getByLabel('Chat history', { exact: true });
      const toggle = button(pip, 'Toggle chat history');
      if (savedTitle) {
        if (!(await history.isVisible())) await toggle.click();
        await history.getByText(savedTitle, { exact: true }).click();
      }
      if (await history.isVisible()) await toggle.click();
      await composer(pip).waitFor();
      assert.equal(await button(pip, 'AI settings').count(), 0);
      assert.equal(await button(pip, 'Open Pip in a separate window').count(), 0);
      return pip;
    };
    return { main, launch, pip: await launch() };
  }

  it('shows measured savings and asks before a full recovery download', async (t) => {
    const { main } = await open(t);
    await main.evaluate(() => {
      qa.update = {
        available: true, current_version: '2.5.0', version: '2.5.1',
        size_bytes: 1375618, full_size_bytes: 10299839, differential: true,
      };
      qa.interrupt = true;
    });
    await button(main, 'Settings').click();
    await main.getByText('Updates & About', { exact: true }).first().click();
    await button(main, 'Check for updates').click();
    await main.getByText('86.6%', { exact: true }).waitFor();
    assert.ok(await main.evaluate(() => qa.commands.includes('acknowledge_update_start')));
    await button(main, /^Download Update/).click();
    await main.getByText(/couldn’t finish/).waitFor();
    assert.deepEqual(await main.evaluate(() => qa.transfers), [{ targetVersion: '2.5.1', full: false }]);
    await button(main, /^Download full installer .*MB/).click();
    await main.getByRole('progressbar', { name: 'Update download' }).waitFor();
    assert.deepEqual(await main.evaluate(() => qa.transfers[1]), { targetVersion: '2.5.1', full: true });
    await main.evaluate(() => qa.emit('studyflow-update-phase', 'verifying'));
    await main.getByText('Verifying update…').waitFor();
    await main.evaluate(() => qa.transferDone());
    await button(main, 'Restart & Update').waitFor();
    assert.equal(await main.getByText('86.6%').count(), 0);
  });

  it('keeps Send reachable with document actions at the minimum popup size', async (t) => {
    const { main, pip } = await open(t);
    await pip.locator('input[type=file]').first().setInputFiles({
      name: 'motion.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Inertia and motion'),
    });
    await button(pip, 'Preview motion.txt').waitFor();
    for (const draft of ['', 'Physics\n'.repeat(11)]) {
      await composer(pip).fill(draft);
      await pip.waitForFunction(() => {
        const el = document.querySelector('button[aria-label="Send message"]');
        if (!el) return false;
        const box = el.getBoundingClientRect();
        return box.bottom <= innerHeight && box.right <= innerWidth &&
          el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      });
    }
    assert.equal(await calls(main), 0);
  });

  it('offers a keyboard fallback, cancels, previews and removes without sending', async (t) => {
    const { main, pip } = await open(t);
    const input = composer(pip);
    await pip.getByText('Alt + P unavailable. Use Capture instead.').waitFor();
    await main.evaluate(() => qa.emit('pip-shortcut', true));
    await pip.getByTitle('Capture screen area (Alt + P)').waitFor();
    await main.evaluate(() => qa.emit('pip-shortcut', false));
    await pip.getByTitle('Alt + P unavailable. Click to capture a screen area.').waitFor();
    await input.fill('Keep this draft');
    await main.waitForFunction(
      () => document.querySelector('.pip-input textarea').value === 'Keep this draft',
    );
    await main.evaluate(() => {
      qa.mode = 'cancel';
      qa.emit('pip-capture');
    });
    await main.waitForFunction(() => qa.captures === 1);
    assert.equal(await input.inputValue(), 'Keep this draft');
    assert.equal(await remove(pip).count(), 0);
    await main.evaluate(() => {
      qa.mode = 'crop';
    });
    await button(pip, /Capture/).press('Enter');
    await remove(pip).waitFor();
    await pip.locator('img[src^="data:image/"]').first().waitFor();
    assert.equal(await input.inputValue(), 'Keep this draft');
    await button(pip, 'Preview Screenshot.png').press('Enter');
    const dialog = pip.getByRole('dialog', { name: 'Image preview' });
    await dialog.waitFor();
    await pip.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    for (const [width, height] of [
      [340, 390],
      [460, 660],
      [720, 520],
      [270, 310],
      [900, 780],
    ]) {
      await pip.setViewportSize({ width, height });
      // Chromium can return the previous viewport's layout on the resize tick.
      // Sample after paint at the requested size, including when shrinking.
      await pip.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
      await pip.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      assert.ok(await pip.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const box = await input.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= height, 'Composer fits in the window');
    }
    await remove(pip).press('Enter');
    await remove(pip).waitFor({ state: 'hidden' });
    assert.equal(await calls(main), 0);
  });

  it('discards late captures across revocation and rejects old projections and actions', async (t) => {
    const { main, pip } = await open(t);
    await main.evaluate(() => {
      qa.mode = 'delay';
      qa.emit('pip-capture');
      qa.emit('pip-capture');
    });
    await main.waitForFunction(() => qa.finish !== undefined);
    assert.equal(await main.evaluate(() => qa.captures), 1);
    await privacy(main, 'Attached files', false);
    await main.waitForFunction(() => qa.commands.includes('cancel_pip_capture'));
    await privacy(main, 'Attached files', true);
    await main.evaluate(() => {
      qa.mode = 'crop';
      qa.finish();
    });
    await composer(pip).fill('Previous chat');
    await main.waitForFunction(
      () => document.querySelector('.pip-input textarea').value === 'Previous chat',
    );
    assert.equal(await remove(pip).count(), 0);
    await main.evaluate(() => qa.emit('pip-capture'));
    await pip.locator('img[src^="data:image/"]').first().waitFor();
    await button(pip, 'Preview Screenshot.png').click();
    await pip.getByRole('dialog', { name: 'Image preview' }).waitFor();
    await privacy(main, 'Attached files', false);
    await pip.getByRole('dialog', { name: 'Image preview' }).waitFor({ state: 'hidden' });
    await remove(pip).waitFor({ state: 'hidden' });
    assert.equal(await pip.locator('img[src^="data:image/"]').count(), 0);
    await main.evaluate(() => qa.emit('pip-capture'));
    await button(main, /Temporary chat/).click();
    await main.evaluate(() => qa.emit('pip-action', { type: 'draft', text: 'Stale draft' }));
    await pip.waitForFunction(() => document.querySelector('textarea')?.value === '');
    assert.equal(await main.locator('.pip-input textarea').first().inputValue(), '');
    assert.equal(await pip.locator('img[src^="data:image/"]').count(), 0);
    assert.equal(await main.evaluate(() => qa.captures), 2);
    assert.equal(await calls(main), 0);
  });

  it('submits one image only after explicit send even on a double click', async (t) => {
    const { main, pip } = await open(t);

    await main.evaluate(() => qa.emit('pip-capture'));
    await remove(pip).waitFor();
    assert.equal(await composer(pip).inputValue(), '');
    assert.equal(await calls(main), 0);
    await button(pip, 'Send message').evaluate((b) => {
      b.click();
      b.click();
    });
    assert.equal(await main.locator('dialog.pip-review').count(), 0);
    await main.getByText('Study this reply', { exact: true }).first().waitFor();
    await main.getByText('A private image reply.').first().waitFor();
    // The same controller renders the reply. No content is serialized to another app.
    await pip.getByText('A private image reply.').first().waitFor();
    assert.equal(await main.evaluate(() => qa.commands.includes('pip_view')), false);
    const requests = await main.evaluate(() => qa.calls);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].image?.base64);
    assert.deepEqual(requests[0].history, []);
    assert.equal(requests[0].prompt, '');
    assert.equal(requests[0].context, '');
    assert.deepEqual(requests[0].allowedTools, []);
    assert.equal(requests[0].workspaceActions, false);
    assert.equal(await pip.evaluate(() => !!window.opener || !!window.qa), false);
  });

  it('keeps the active conversation in sync on keyboard send', async (t) => {
    const { main, pip } = await open(t);
    const input = composer(pip);
    const control = button(main, 'Context');
    assert.equal(await control.count(), 1);
    await control.click();
    const dialog = main.getByRole('dialog', { name: 'Pip context' });
    await dialog.waitFor();
    await main.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await calls(main), 0);
    await input.fill('What is 6 times 7?');
    await input.press('Enter');
    await main.getByText('The synthetic answer is 42.').first().waitFor();
    await pip.getByText('The synthetic answer is 42.').first().waitFor();
    await privacy(main, 'Recent chat history', false);
    assert.equal(await main.evaluate(() => qa.commands.includes('pip_view')), false);
    assert.equal(await input.inputValue(), '');
    assert.equal(
      await main.evaluate(() => qa.calls.filter((r) => r.studyGeneration !== 'turn_intent').length),
      1,
    );
    await button(pip, 'Return to StudyFlow').click();
    await main.waitForFunction(() => qa.commands.includes('focus_main_window'));
  });

  it('sends a follow-up from Pip without prompting or focusing the main window', async (t) => {
    const { main, pip } = await open(t);
    const dialogs = [];
    for (const page of [main, pip]) page.on('dialog', d => { dialogs.push(d.message()); return d.dismiss(); });
    const focusCount = () => main.evaluate(() => qa.commands.filter(c => c === 'focus_main_window').length);
    const before = await focusCount();
    await composer(pip).fill('/due');
    await composer(pip).press('Enter');
    await pip.getByText(/Open tasks|deadlines|No tasks|Nothing due/i).first().waitFor();
    await composer(pip).fill('Can you send me the pending physics work?');
    await composer(pip).press('Enter');
    await pip.getByText('The synthetic answer is 42.').first().waitFor();
    assert.deepEqual(dialogs, []);
    assert.equal(await main.locator('dialog[open]').count(), 0);
    assert.equal(await focusCount(), before);
  });

  it('brings consent and shared menus into view and restores one existing window', async (t) => {
    const { main, pip } = await open(t);
    await main.evaluate(() => qa.emit('pip-open'));
    await main.waitForFunction(
      () => qa.commands.filter((c) => c === 'pip_window_state').length === 2,
    );
    assert.equal(
      await main.evaluate(() => qa.commands.filter((c) => c === 'open_pip_window').length),
      1,
    );
    await button(pip, 'Context and privacy controls').click();
    await Promise.race(
      [main, pip].map((page) => page.getByRole('checkbox', { name: 'Attached files' }).waitFor()),
    );
    const owner = (await pip.getByRole('checkbox', { name: 'Attached files' }).isVisible())
      ? pip
      : main;
    if (owner === main) await main.waitForFunction(() => qa.commands.includes('focus_main_window'));
    await owner.keyboard.press('Escape');
    await button(pip, 'Context').click();
    await main.getByRole('dialog', { name: 'Pip context' }).waitFor();
    await main.keyboard.press('Escape');
    assert.equal(await calls(main), 0);
  });

  it('shares theme, custom fonts, attachments and draft without a second worker', async (t) => {
    const { main, pip, launch } = await open(t);
    await main.evaluate(() => {
      const root = document.documentElement;
      root.dataset.theme = 'espresso';
      root.classList.add('dark');
      root.style.setProperty('--accent', '#123456');
      root.style.setProperty('--font-body', 'monospace');
    });
    await pip.waitForFunction(() => {
      const root = document.documentElement;
      return (
        root.dataset.theme === 'espresso' &&
        root.classList.contains('dark') &&
        root.style.getPropertyValue('--accent') === '#123456' &&
        getComputedStyle(root).getPropertyValue('--font-body') === 'monospace'
      );
    });
    await composer(pip).fill('Restored draft');
    await pip
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'lesson.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Synthetic lesson'),
      });
    await button(main, 'Remove lesson.txt').first().waitFor();
    await pip.close();
    await main.evaluate(() => qa.emit('pip-closed', 1));
    const reopened = await launch();
    await main.evaluate(() => qa.emit('pip-closed', 1));
    assert.equal(await composer(reopened).inputValue(), 'Restored draft');
    await button(reopened, 'Remove lesson.txt').first().click();
    await button(main, 'Remove lesson.txt').waitFor({ state: 'hidden' });
    assert.equal(await calls(main), 0);
    await main.evaluate(() => qa.emit('pip-capture'));
    await remove(reopened).waitFor();
    await main.goto('about:blank');
    await main.waitForTimeout(200);
    assert.ok(reopened.isClosed() || !(await reopened.locator('img,textarea').count()));
  });

  it('keeps an interrupted file question for one explicit retry and revokes the preview', async (t) => {
    const { main, pip } = await open(t);
    await pip
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'lesson.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Synthetic lesson'),
      });
    await button(pip, 'Remove lesson.txt').waitFor();
    await main.evaluate(() => {
      qa.failOnce = true;
    });
    await composer(pip).fill('Summarize the file');
    await composer(pip).press('Enter');
    await button(pip, 'Retry').click();
    await pip.getByText('The synthetic answer is 42.').first().waitFor();
    const attempts = await main.evaluate(() => qa.calls.filter((r) => !r.studyGeneration));
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every((r) => JSON.stringify(r).includes('lesson.txt')));
    assert.equal(await pip.locator('.pip-row-user').count(), 1);
    if (await pip.locator('[data-detached=true]').count()) {
      await button(pip, 'Open lesson.txt').click();
      await pip
        .getByRole('dialog', { name: 'Attachment · lesson.txt' })
        .getByText('Synthetic lesson')
        .waitFor();
    }
    await privacy(main, 'Attached files', false);
    if (await pip.locator('[data-detached=true]').count()) {
      const preview = pip.getByRole('dialog', { name: 'Attachment · lesson.txt' });
      await preview.getByText(/File access is off/).waitFor();
      assert.equal(await preview.locator('pre,img,canvas,a[download]').count(), 0);
    }
  });

  it('routes a test notification to delivery settings and surfaces late Windows failure', async (t) => {
    const { main, pip } = await open(t);
    await composer(pip).fill('Still editing');
    await main.evaluate(() => qa.emit('study-reminder-open', 'pc:test'));
    const send = button(main, 'Send test notification');
    await send.waitFor();
    if (await send.isDisabled()) {
      await main.getByRole('switch', { name: 'Desktop notifications' }).click();
    }
    await send.click();
    await main.getByText(/Sent to Windows/).waitFor();
    assert.equal(await main.evaluate(() => qa.testAlert.id), 'pc:test');
    await main.evaluate(() => qa.emit('study-reminder-test-failed'));
    await main.getByText(/Could not send the test/).waitFor();
    assert.equal(await composer(pip).inputValue(), 'Still editing');
    assert.equal(await calls(main), 0);
  });

  it('opens history, switches chats and shares the active conversation and study tools', async (t) => {
    const { main, pip } = await open(t);
    await button(pip, 'Study Tools').click();
    await pip.getByRole('dialog').first().waitFor();
    await pip.keyboard.press('Escape');
    await button(pip, /^Temporary chat/).click();
    await button(main, 'New chat').first().click();
    await button(pip, 'Toggle chat history').click();
    await pip.getByLabel('Chat history', { exact: true }).waitFor();
    await button(pip, 'Toggle chat history').click();
    await composer(pip).fill('Owner draft');
    await main.waitForFunction(
      () => document.querySelector('.pip-input textarea').value === 'Owner draft',
    );
    assert.equal(await calls(main), 0);
  });

  it('recovers a saved detached answer after an owner restart without replaying it', async (t) => {
    const { main, pip, launch } = await open(t);
    await composer(pip).fill('What is 6 times 7?');
    await composer(pip).press('Enter');
    await pip.getByText('The synthetic answer is 42.').first().waitFor();
    await main.waitForFunction(() =>
      Object.values(localStorage).some((value) => value.includes('The synthetic answer is 42.')),
    );
    await main.reload();
    await main.getByText('AI Assistant', { exact: true }).first().click();
    await button(main, 'Study Tools').first().waitFor();
    assert.ok(pip.isClosed() || !(await pip.locator('img,textarea').count()));
    const restored = await launch('What is 6 times 7?');
    await restored.getByText('The synthetic answer is 42.').first().waitFor();
    assert.equal(await calls(main), 0);
  });

  it('continues a single stream through close and reopen and permits cancellation', async (t) => {
    const { main, pip, launch } = await open(t);
    await main.evaluate(() => {
      qa.holdReply = true;
    });
    await composer(pip).fill('What is 6 times 7?');
    await composer(pip).press('Enter');
    await main.waitForFunction(() => !!qa.finishReply);
    await button(pip, 'Stop reply').waitFor();
    await pip.locator('.pip-turn-activity[open] li[data-state=running]').last().waitFor();
    await pip.close();
    await main.evaluate(() => qa.emit('pip-closed', 1));
    const reopened = await launch();
    await button(reopened, 'Stop reply').click();
    await main.evaluate(() => qa.finishReply());
    await button(main, 'Send message').first().waitFor();
    assert.equal(await main.evaluate(() => qa.calls.filter((r) => !r.studyGeneration).length), 1);
  });
});
