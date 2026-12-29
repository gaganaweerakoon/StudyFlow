// Run after build:offline with PIP_DRIVER and PIP_CHROMIUM from docs/next/verification.md.
// Set PIP_COMBINED=1 only when the #150 controller supplies windowMessages.
// Both webviews run the production entry. Playwright intercepts all requests.
// No desktop, Tauri credentials, live provider or personal profile is used.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';

const root = resolve('dist');
const origin = 'https://studyflow.test';
const { PIP_DRIVER, PIP_CHROMIUM } = process.env;

function syntheticDesktop(instance) {
  if (location.protocol === 'about:') return;
  const label = location.search === '?window=pip' ? 'pip' : 'main';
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
  const bus = new BroadcastChannel('tauri-fixture');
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
  bus.onmessage = ({ data }) => qa.emit(data.event, data.payload);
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
      if (cmd === 'pip_action') {
        args.action.instance = instance;
        bus.postMessage({ event: 'pip-action', payload: args.action });
        if (qa.duplicate && args.action.type === 'send') {
          bus.postMessage({ event: 'pip-action', payload: args.action });
        }
        return;
      }
      if (label === 'pip') throw Error('Unexpected command from detached window ' + cmd);
      switch (cmd) {
        case 'load_snapshot':
          return JSON.parse(localStorage[args.document] || 'null');
        case 'save_snapshot': {
          const revision = JSON.parse(localStorage[args.document] || 'null')?.revision ?? 0;
          if (revision !== args.revision) throw Error('CAS conflict');
          localStorage[args.document] = JSON.stringify({ revision: revision + 1, data: args.data });
          return revision + 1;
        }
        case 'check_for_app_update':
          return { available: false };
        case 'assistant_saved_providers':
          return ['gemini'];
        case 'assistant_chat':
          qa.calls.push(args.request);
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
          args.events.onmessage({ type: 'done' });
          return;
        case 'focus_main_window':
          if (qa.holdFocus)
            await new Promise((resolve) => {
              qa.restore = resolve;
            });
          return;
        case 'pip_view':
          if (!args.view?.alive) qa.view = args.view;
          bus.postMessage({ event: 'pip-view', payload: args.view });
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
// The legacy controller uses a browser confirm for an unreviewed online turn.
// Answer only this fixture's exact test case in the fully intercepted context.
function expectSyntheticReview(main, marker) {
  main.on('dialog', (dialog) => {
    const summary = dialog.message();
    if (
      dialog.type() === 'confirm' &&
      summary.startsWith('Send this request online?') &&
      summary.includes(marker)
    ) {
      return dialog.accept();
    }
    return dialog.dismiss();
  });
}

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
    let instance = 0;
    const main = await context.newPage();
    await main.addInitScript(syntheticDesktop, 0);
    await main.goto(origin + '/index.html');
    await main.getByText('AI Assistant', { exact: true }).first().click();
    await main.getByText('Study Tools', { exact: true }).first().waitFor();
    const launch = async () => {
      await button(main, 'Open Pip in a separate window').press('Enter');
      await main.waitForFunction(
        (n) => qa.commands.filter((cmd) => cmd === 'open_pip_window').length > n,
        instance,
      );
      const pip = await context.newPage();
      await pip.addInitScript(syntheticDesktop, ++instance);
      await pip.setViewportSize({ width: 340, height: 390 });
      await pip.goto(origin + '/index.html?window=pip');
      await composer(pip).waitFor();
      return pip;
    };
    return { main, launch, pip: await launch() };
  }

  it('offers a keyboard fallback, cancels, previews and removes without sending', async (t) => {
    const { main, pip } = await open(t);
    const input = composer(pip);
    await pip.getByText('Alt + P unavailable. Use Capture instead.').waitFor();
    await main.evaluate(() => qa.emit('pip-shortcut', true));
    await pip.getByTitle('Capture screen area (Alt + P)').waitFor();
    await main.evaluate(() => qa.emit('pip-shortcut', false));
    await pip.getByTitle('Alt + P unavailable. Click to capture.').waitFor();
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
    await button(pip, 'Enlarge preview').press('Enter');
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
    await main.waitForFunction(() => qa.view?.draft === 'Previous chat');
    assert.equal(await remove(pip).count(), 0);
    await main.evaluate(() => qa.emit('pip-capture'));
    await pip.locator('img[src^="data:image/"]').first().waitFor();
    await button(pip, 'Enlarge preview').click();
    await pip.getByRole('dialog', { name: 'Image preview' }).waitFor();
    await main.evaluate(() => {
      qa.before = qa.view;
    });
    await privacy(main, 'Attached files', false);
    await pip.locator('dialog').waitFor({ state: 'detached' });
    await remove(pip).waitFor({ state: 'hidden' });
    assert.equal(await pip.locator('img[src^="data:image/"]').count(), 0);
    await main.evaluate(() => qa.emit('pip-capture'));
    await button(main, /Temporary chat/).click();
    await main.waitForFunction(() => qa.view?.temporary);
    await main.evaluate(() => {
      const { client, session, revision, seq } = qa.before;
      qa.emit('pip-action', {
        instance: 1,
        client,
        session,
        revision,
        seq: seq + 100,
        type: 'draft',
        text: 'Stale draft',
      });
    });
    const stale = await main.evaluate(() => qa.before);
    await pip.getByText('Temporary chat', { exact: true }).waitFor();
    await pip.evaluate((view) => qa.emit('pip-view', view), stale);
    await pip.waitForFunction(() => document.querySelector('textarea')?.value === '');
    assert.equal(await main.locator('.pip-input textarea').first().inputValue(), '');
    assert.equal(await pip.locator('img[src^="data:image/"]').count(), 0);
    assert.equal(await main.evaluate(() => qa.captures), 2);
    assert.equal(await calls(main), 0);
  });

  it('submits one image only after explicit send even if IPC delivers twice', async (t) => {
    const { main, pip } = await open(t);
    await pip.evaluate(() => {
      qa.duplicate = true;
    });
    await main.evaluate(() => qa.emit('pip-capture'));
    await remove(pip).waitFor();
    assert.equal(await composer(pip).inputValue(), '');
    assert.equal(await calls(main), 0);
    if (process.env.PIP_COMBINED !== '1') expectSyntheticReview(main, 'Image · ');
    await button(pip, 'Send').click();
    if (process.env.PIP_COMBINED === '1') {
      const review = main.locator('dialog.pip-review');
      await review.getByText('Image only', { exact: true }).waitFor();
      const submit = button(review, 'Send to Gemini');
      await review.getByLabel('Include Attachments').uncheck();
      assert.ok(await submit.isDisabled());
      await review.getByLabel('Include Attachments').check();
      assert.ok(await submit.isEnabled());
      assert.equal(await calls(main), 0);
      await submit.click();
    }
    await main.getByText('Study this reply', { exact: true }).first().waitFor();
    await main.getByText('A private image reply.').first().waitFor();
    await button(pip, /View this reply in StudyFlow/)
      .first()
      .waitFor();
    assert.doesNotMatch(await pip.locator('body').innerText(), /A private image reply/);
    assert.doesNotMatch(await main.evaluate(() => JSON.stringify(qa.view)), /A private image reply/);
    const requests = await main.evaluate(() => qa.calls);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].image?.base64);
    assert.deepEqual(requests[0].history, []);
    if (process.env.PIP_COMBINED === '1') {
      assert.equal(requests[0].prompt, '');
      assert.equal(requests[0].context, '');
      assert.deepEqual(requests[0].allowedTools, []);
      assert.equal(requests[0].workspaceActions, false);
    }
    const commands = await pip.evaluate(() => [...new Set(qa.commands)]);
    assert.deepEqual(
      commands.filter(
        (c) => !['plugin:event|listen', 'plugin:event|unlisten', 'pip_action'].includes(c),
      ),
      [],
    );
  });

  it('keeps the active conversation in sync on keyboard send', async (t) => {
    const { main, pip } = await open(t);
    const input = composer(pip);
    if (process.env.PIP_COMBINED === '1') {
      const control = button(main, 'Context');
      assert.equal(await control.count(), 1);
      await control.click();
      const dialog = main.getByRole('dialog', { name: 'Pip context' });
      await dialog.waitFor();
      await main.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await calls(main), 0);
    }
    expectSyntheticReview(main, 'What is 6 times 7?');
    await input.fill('What is 6 times 7?');
    await input.press('Enter');
    await main.getByText('The synthetic answer is 42.').first().waitFor();
    if (process.env.PIP_COMBINED === '1') {
      await pip.getByText('The synthetic answer is 42.').first().waitFor();
      await privacy(main, 'Recent chat history', false);
    }
    await button(pip, 'View this reply in StudyFlow').waitFor();
    assert.doesNotMatch(await pip.locator('body').innerText(), /The synthetic answer|What is 6 times 7/);
    assert.deepEqual(await main.evaluate(() => qa.view.messages), []);
    assert.equal(await input.inputValue(), '');
    assert.equal(
      await main.evaluate(() => qa.calls.filter((r) => r.studyGeneration !== 'turn_intent').length),
      1,
    );
    await button(pip, 'Open in StudyFlow').click();
    await main.waitForFunction(() => qa.commands.includes('focus_main_window'));
  });

  it('keeps approval in StudyFlow and does not send on review Escape', async (t) => {
    const { main, pip } = await open(t);
    await privacy(main, 'Review dialog before sending', true);
    await main.evaluate(() => qa.emit('pip-capture'));
    await remove(pip).waitFor();
    await button(pip, /Send|Review/).click();
    const review = main.locator('dialog.pip-review');
    await review.getByLabel('Include Attachments').waitFor();
    assert.equal(await pip.locator('dialog').count(), 0);
    assert.ok(await main.evaluate(() => qa.commands.includes('focus_main_window')));
    await main.keyboard.press('Escape');
    await review.waitFor({ state: 'hidden' });
    await main.waitForFunction(() => !qa.view.busy && qa.view.messages.length === 0);
    if (process.env.PIP_COMBINED === '1') await remove(pip).waitFor();
    assert.equal(await calls(main), 0);
  });

  it('discards a send if the chat changes while the owner is being restored', async (t) => {
    const { main, pip } = await open(t);
    await main.evaluate(() => {
      qa.holdFocus = true;
    });
    await composer(pip).fill('Pending synthetic question');
    await composer(pip).press('Enter');
    await main.waitForFunction(() => !!qa.restore);
    await button(main, /Temporary chat/).click();
    await pip.getByText('Temporary chat', { exact: true }).waitFor();
    await main.evaluate(() => qa.restore());
    await composer(pip).fill('Replacement draft');
    await main.waitForFunction(() => qa.view?.draft === 'Replacement draft');
    assert.equal(await calls(main), 0);
    assert.deepEqual(await main.evaluate(() => qa.view.messages), []);
    assert.equal(await main.locator('dialog[open]').count(), 0);
  });

  it('reopens with the current draft and drops the preview when the owner goes away', async (t) => {
    const { main, launch, pip } = await open(t);
    await composer(pip).fill('Restored draft');
    await main.waitForFunction(() => qa.view?.draft === 'Restored draft');
    await pip.close();
    await main.evaluate(() => qa.emit('pip-closed', 1));
    const reopened = await launch();
    assert.equal(await composer(reopened).inputValue(), 'Restored draft');
    await main.evaluate(() => qa.emit('pip-capture'));
    await reopened.locator('img[src^="data:image/"]').first().waitFor();
    // Simulate losing the owner without a clean shutdown or a reset event.
    await main.goto('about:blank');
    await composer(reopened).waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(await reopened.locator('img[src^="data:image/"]').count(), 0);
    assert.doesNotMatch(await reopened.locator('body').innerText(), /Restored draft|Screenshot\.png/);
    // A fresh synthetic profile must not inherit the prior preview or draft,
    // even when both workspaces start with the same default conversation ID.
    await main.addInitScript(() => {
      const snapshot = JSON.parse(localStorage.workspace);
      snapshot.data.preferences.googleAccount = {
        id: 'synthetic-second-profile',
        email: 'qa@example.invalid',
      };
      snapshot.data.preferences.pipProfile = { name: 'Nova', icon: 'pip', custom: [] };
      localStorage.workspace = JSON.stringify(snapshot);
    });
    await main.goto(origin + '/index.html');
    await reopened.getByText('Nova', { exact: true }).waitFor();
    await composer(reopened).waitFor();
    assert.equal(await composer(reopened).inputValue(), '');
    assert.equal(await reopened.locator('img[src^="data:image/"]').count(), 0);
    await composer(reopened).fill('New owner');
    await main.waitForFunction(() => qa.view?.draft === 'New owner');
    assert.equal(await calls(main), 0);
  });
});
