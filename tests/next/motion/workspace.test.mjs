// Run after build:offline. PIP_DRIVER and PIP_CHROMIUM are documented in verification.md.
// PIP_CAPTURES is an optional local output directory. PIP_AXE points to axe.min.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { mountPip } from '../../pip/context/mount.mjs';

const { PIP_DRIVER, PIP_CHROMIUM, PIP_CAPTURES, PIP_AXE } = process.env;
const seed = {
  subjects: [
    { id: 'chem', name: 'Chemistry', code: 'CHEM', chapters: [], units: [], color: '#5050cc' },
  ],
  preferences: { name: 'Rei', pipPrivacy: { confirmBeforeSend: true } },
  notes: [],
  tasks: [],
  goals: [],
  sessions: [],
  decks: [],
  flashcards: [],
  focusHistory: [],
  exams: [],
  quizzes: [],
};
const text = [
  '## A falling object',
  'Starting from rest, the **distance** after $t$ seconds is',
  '$$',
  's = \\frac{1}{2}gt^2',
  '$$',
  '',
  '| Time (s) | Distance (m) |',
  '| --- | --- |',
  '| 1 | 4.9 |',
  '| 2 | 19.6 |',
  '',
  '```python',
  'def distance(time):',
  '    return 0.5 * 9.8 * time ** 2  # initial velocity is zero',
  '```',
].join('\n');

test('Pip workspace and detached layout', { skip: !PIP_DRIVER || !PIP_CHROMIUM }, async (t) => {
  const { chromium } = await import(PIP_DRIVER + '/index.mjs');
  const browser = await chromium.launch({ executablePath: PIP_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    });
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await mountPip(page, seed, {
    extraImports:
      "import {pipState} from './assistant/AssistantChat'; import {ExecutionActivity} from './components/ui/pip/Conversation'; import {steps} from './components/ui/pip/Conversation.fixture';",
    startup: 'window.pipState = pipState;',
    extraUi:
      '<div id="secondary"><AssistantChat detached /></div><div id="events"><ExecutionActivity steps={steps}/></div>',
  });
  const labels = await page.evaluate(() => {
    const ready = { available: true, online: true };
    return [
      window.pipState(ready, false),
      ...[
        {},
        { keyStorage: 'loading' },
        { online: false },
        { geminiHealth: 'failed' },
        { geminiHealth: 'responded' },
      ].map((state) => window.pipState({ ...ready, ...state }, true)),
    ];
  });
  assert.doesNotMatch(labels.flat().join(' '), /Gemini|API key/i);
  const css = readdirSync('dist/assets').find((file) => /^main-.*css$/.test(file));
  await page.addStyleTag({ content: readFileSync(join('dist/assets', css), 'utf8') });
  await page.addStyleTag({
    content: `
    #root, #secondary {height:100dvh}
    #root > :not(#secondary, .flow-workspace), body:not(.secondary) #secondary, body.secondary #root > .flow-workspace {display:none}
    body.events #root > #events {display:block}
  `,
  });
  if (PIP_AXE) await page.addScriptTag({ path: PIP_AXE });
  const surface = page.locator('.flow-workspace:visible');
  const button = (name) => surface.getByRole('button', { name, exact: true });
  const input = surface.getByRole('textbox', { name: 'Message Pip' });
  const capture = async (name) => {
    if (!PIP_CAPTURES) return;
    mkdirSync(PIP_CAPTURES, { recursive: true });
    await page.screenshot({ path: join(PIP_CAPTURES, name + '.png') });
  };
  async function layout(width, theme, detached) {
    await page.setViewportSize({ width, height: width < 500 ? 700 : 820 });
    await page.evaluate(
      ({ theme, detached }) => {
        document.body.classList.toggle('secondary', detached);
        document.documentElement.dataset.theme = theme;
        document.documentElement.classList.toggle(
          'dark',
          ['dark', 'midnight', 'ocean', 'forest', 'espresso', 'plum'].includes(theme),
        );
        return new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      },
      { theme, detached },
    );
    await input.waitFor();
    const overflow = await surface.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          '.pip-chat-content,.pip-input,.pip-input-bar,.pip-messages,.pip-row,.pip-markdown,.flow-top',
        ),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
    );
    assert.deepEqual(overflow, [], width + ' ' + theme + ' ' + JSON.stringify(overflow));
    const rect = await button('Send message').boundingBox();
    assert.ok(
      rect &&
        rect.x >= 0 &&
        rect.x + rect.width <= width &&
        rect.y + rect.height <= page.viewportSize().height,
      JSON.stringify(rect),
    );
  }
  const scan = async () => {
    if (!PIP_AXE) return;
    const defects = await surface.evaluate(async (el) =>
      (
        await window.axe.run(el, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    );
    assert.deepEqual(defects, []);
  };
  const matrix = async (name) => {
    for (const width of [360, 600, 1366]) {
      for (const theme of [
        'light',
        'dark',
        'midnight',
        'ocean',
        'forest',
        'warm',
        'mist',
        'plum',
        'espresso',
      ]) {
        await layout(width, theme, width < 1000);
        if (['light', 'dark', 'forest'].includes(theme))
          await capture(name + '-' + width + '-' + theme);
        await scan();
      }
    }
  };
  await t.test('full and detached across all themes', () => matrix('welcome'));
  await t.test('minimum detached window keeps Send within reach while composing', async () => {
    await layout(340, 'light', true);
    await page.setViewportSize({ width: 340, height: 390 });
    const checkSend = async (name) => {
      const send = button('Send message');
      await send.waitFor();
      const reachable = await send.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.bottom <= innerHeight &&
          box.right <= innerWidth &&
          el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        );
      });
      assert.ok(reachable, name);
      await capture(name);
      await scan();
    };
    await input.fill('Physics\n'.repeat(11));
    await checkSend('minimum-multiline');
    await surface.locator('input[type=file]').setInputFiles({
      name: 'motion.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Inertia and motion'),
    });
    await button('Preview motion.txt').waitFor();
    await checkSend('minimum-attached');
    await input.fill('');
    await checkSend('minimum-document');
    await button('Remove motion.txt').press('Enter');
  });
  await layout(360, 'dark', true);
  await button('Chat options').press('Enter');
  const menu = page.getByRole('dialog', { name: 'Chat options' });
  await menu.waitFor();
  assert.equal(await menu.getByText('AI settings').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(
    await surface.getByRole('button', { name: 'Open Pip in a separate window' }).count(),
    0,
  );
  await input.fill('Line one');
  const height = (await input.boundingBox()).height;
  await input.press('Shift+Enter');
  await input.press('Shift+Enter');
  assert.ok((await input.boundingBox()).height > height);
  await input.fill('');
  await button('Browse commands').press('Enter');
  await surface.getByRole('listbox').waitFor();
  await input.press('ArrowDown');
  await input.press('Escape');
  await surface.getByRole('listbox').waitFor({ state: 'hidden' });
  await page.evaluate((text) => {
    window.provider = ({ events, request }) => {
      events.onmessage({
        type: 'text',
        text:
          request.studyGeneration === 'turn_intent'
            ? JSON.stringify({
                routingText: request.prompt,
                explicitWrite: false,
                detailed: false,
                reminder: 'none',
              })
            : text,
      });
      events.onmessage({ type: 'done' });
    };
  }, text);
  await button('Chat options').press('Enter');
  await page.getByRole('button', { name: 'Workspace access' }).press('Enter');
  await page.keyboard.press('Escape');
  await input.fill('Explain free fall with a worked example.');
  await input.press('Enter');
  await page
    .getByRole('dialog', { name: 'What Pip will send' })
    .getByRole('button', { name: /^Send (online|to Gemini)$/ })
    .click();
  await button('Copy code').waitFor();
  await surface.locator('.katex-display').first().waitFor();
  await button('Copy formula').press('Enter');
  assert.match(await page.evaluate(() => window.copied), /frac/);
  await button('Copy code').press('Enter');
  assert.match(await page.evaluate(() => window.copied), /^def distance/);
  await surface.getByRole('table').waitFor();
  await button('Show line numbers').press('Enter');
  assert.equal(await surface.locator('.flow-line-numbers').innerText(), '1\n2');
  await button('Wrap lines').press('Enter');
  assert.equal(await surface.locator('.flow-line-numbers').count(), 0);
  assert.equal(await button('Wrap lines').getAttribute('aria-pressed'), 'true');
  await t.test('rich reply across all themes', () => matrix('reply'));
  await layout(1366, 'light', false);
  await button('Edit message').press('Enter');
  await surface.getByLabel('Edit your message').press('Escape');
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Edit message',
  );
  await button('Toggle chat history').press('Enter');
  const search = surface.getByRole('searchbox');
  await search.fill('no such thread');
  await surface.getByText('No matching conversations').waitFor();
  await search.press('Escape');
  await search.fill('free fall');
  await surface.locator('.pip-history-thread').first().waitFor();
  await surface
    .getByRole('button', { name: /^Actions for/ })
    .first()
    .press('Enter');
  await page.getByRole('button', { name: 'Rename', exact: true }).press('Enter');
  await surface.getByLabel('Rename conversation').fill('Physics revision');
  await surface.getByLabel('Rename conversation').press('Enter');
  await search.fill('');
  await surface.locator('.pip-history-thread').getByText('Physics revision').waitFor();
  await capture('history');
  await search.press('Escape');
  await button('New chat').press('Enter');
  await surface.locator('input[type=file]').setInputFiles({
    name: 'lesson.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Inertia and motion'),
  });
  await button('Preview lesson.txt').press('Enter');
  const preview = page.getByRole('dialog', { name: 'Text preview' });
  await preview.getByText('Inertia and motion', { exact: false }).waitFor();
  await preview.press('Escape');
  await button('Remove lesson.txt').press('Enter');
  await t.test('failed send retains the file, one deliberate retry and stop', async () => {
    await layout(360, 'dark', true);
    const review = page.getByRole('dialog', { name: 'What Pip will send' });
    const approve = () => review.getByRole('button', { name: /^Send (online|to Gemini)$/ }).click();
    await surface.locator('input[type=file]').setInputFiles({
      name: 'lesson.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Inertia and motion'),
    });
    await button('Preview lesson.txt').waitFor();
    await page.evaluate(() => {
      window.provider = ({ events }) =>
        events.onmessage({ type: 'error', status: 401, message: 'Synthetic rejection' });
    });
    const before = await page.evaluate(() => window.requests.length);
    await input.fill('Summarize this document');
    await input.press('Enter');
    await approve();
    await button('Retry').waitFor();
    await capture('failed');
    assert.equal(await page.evaluate(() => window.requests.length), before + 1);
    assert.equal(
      await page.evaluate(() => window.assistant.failedAttempts[0].attachments.length),
      1,
    );
    await page.evaluate(() => {
      window.provider = ({ events }) => {
        events.onmessage({ type: 'text', text: 'A short lesson about motion.' });
        events.onmessage({ type: 'done' });
      };
    });
    await button('Retry').press('Enter');
    await approve();
    await surface.getByText('A short lesson about motion.').waitFor();
    assert.equal(await page.evaluate(() => window.requests.length), before + 2);
    assert.equal(await surface.locator('.pip-row-user').count(), 1);
    assert.equal(await button('Retry').count(), 0);
    await scan();
    if (await page.evaluate(() => typeof window.assistant.sentAttachment === 'function')) {
      await surface.locator('.pip-turn-activity summary').first().press('Enter');
      await surface.getByText('Prepared attachments', { exact: true }).first().waitFor();
      await capture('activity');
      await button('Open lesson.txt').press('Enter');
      const file = page.getByRole('dialog', { name: /Attachment · lesson.txt/ });
      await file.getByText(/Inertia and motion/).waitFor();
      await page.evaluate(() => window.assistant.updatePipPrivacy({ files: false }));
      await file.getByText(/File access is off/).waitFor();
      assert.equal(await file.locator('pre,a').count(), 0);
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => {
      window.provider = () =>
        new Promise((resolve) => {
          window.endReply = resolve;
        });
    });
    await input.fill('Explain one more detail');
    await input.press('Enter');
    await approve();
    await page.waitForFunction(() => !!window.endReply);
    await surface.locator('form.pip-composer').evaluate((form) => {
      window.stopSubmits = 0;
      form.addEventListener('submit', () => window.stopSubmits++);
    });
    await button('Stop reply').press('Enter');
    assert.equal(await page.evaluate(() => window.stopSubmits), 0);
    await page.evaluate(() => window.endReply());
    await button('Send message').waitFor();
    assert.equal(await review.count(), 0);
    assert.equal(await page.evaluate(() => window.requests.length), before + 3);
  });
  await page.evaluate(() => document.body.classList.add('events'));
  const activity = page.locator('#events details');
  await activity.locator('summary').press('Enter');
  assert.equal(await activity.locator('li').count(), 2);
  assert.equal(
    await activity
      .locator('li[data-state="running"] svg')
      .evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  assert.deepEqual(errors, []);
});

// The desktop host mounts through a React portal. A second instance in the
// main document alone cannot detect focus or event handlers bound to the opener.
test(
  'detached menus and focus stay in the document that owns the chat',
  {
    skip: !PIP_DRIVER || !PIP_CHROMIUM,
  },
  async (t) => {
    const { chromium } = await import(PIP_DRIVER + '/index.mjs');
    const browser = await chromium.launch({ executablePath: PIP_CHROMIUM });
    t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' });
    const errors = [];
    page.context().on('weberror', (event) => errors.push(event.error().message));
    const popup = page.waitForEvent('popup', { timeout: 15000 });
    await mountPip(page, seed, {
      extraImports: "import {createPortal} from 'react-dom';",
      startup:
        "const child = window.open('about:blank'); const root = child.document.createElement('main'); child.document.body.appendChild(root);",
      extraUi: '{createPortal(<AssistantChat detached />, root)}',
    });
    const pip = await popup;
    pip.setDefaultTimeout(10000);
    await pip.setViewportSize({ width: 340, height: 390 });
    const css = readdirSync('dist/assets').find((file) => /^main-.*css$/.test(file));
    await pip.addStyleTag({ content: readFileSync(join('dist/assets', css), 'utf8') });
    await pip.addStyleTag({
      content: 'main { height: calc(100dvh - 32px); } .pip-composer { overflow-y:auto; }',
    });
    const button = (name) => pip.getByRole('button', { name, exact: true });
    const input = pip.getByRole('textbox', { name: 'Message Pip' });
    await input.fill('/');
    const option = pip.getByRole('option').first();
    await option.waitFor();
    assert.ok(
      await option.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        );
      }),
      'first command is visible and hit-testable',
    );
    await button('Chat options').press('Enter');
    await pip.getByRole('dialog', { name: 'Chat options' }).waitFor();
    await option.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('dialog', { name: 'Chat options' }).count(), 0);
    await pip.waitForFunction(
      () => document.activeElement.getAttribute('aria-label') === 'Workspace access',
    );
    await pip.keyboard.press('Escape');
    await pip.waitForFunction(
      () => document.activeElement.getAttribute('aria-label') === 'Chat options',
    );
    await button('Context and privacy controls').click();
    await pip.getByRole('checkbox', { name: 'Attached files' }).waitFor();
    await pip.keyboard.press('Escape');
    await input.fill('/agenda');
    await input.press('Enter');
    await button('Edit message').press('Enter');
    await pip.getByLabel('Edit your message').press('Escape');
    await pip.waitForFunction(
      () => document.activeElement.getAttribute('aria-label') === 'Edit message',
    );
    await button('Toggle chat history').press('Enter');
    await pip
      .getByRole('button', { name: /^Actions for/ })
      .first()
      .press('Enter');
    await button('Rename').press('Enter');
    await pip.getByLabel('Rename conversation').waitFor();
    assert.deepEqual(errors, []);
  },
);
