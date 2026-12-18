// Optional production bundle smoke test. Playwright is a runner dependency only.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { preview } = require('vite');

async function smoke(browser, origin, configured) {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  const page = await context.newPage();
  const errors = [], outbound = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/')) return route.continue();
    outbound.push(url);
    return route.fulfill({ status: 200, body: 'Synthetic recording' });
  });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2032-03-01T03:30:00Z'));
  await page.addInitScript(hasKey => {
    const date = '2032-03-01';
    const subjectId = 's';
    const session = { subjectId, status: 'upcoming', date, durationHours: 1, blockType: 'study', dayIndex: 0 };
    const workspace = {
      subjects: [{ id: subjectId, name: 'Astronomy', code: 'AST', chapters: [], color: '#4444aa', icon: 'sigma' }],
      sessions: [
        { ...session, id: 'a', title: 'Live class', startHour: 9 },
        { ...session, id: 'b', title: 'Recording', startHour: 10, linkedTaskId: 't' },
        { ...session, id: 'c', title: 'Review', startHour: 12 },
      ],
      tasks: [{ id: 't', subjectId, title: 'Moon phases', status: 'todo', subtasks: [], dueDate: date, dueLabel: 'Today', priority: 'medium', estimatedMinutes: 60,
        description: 'Chapter: Orbits\nResource: https://example.test/recording' }],
      focusHistory: [], goals: [], notes: [], preferences: {},
    };
    const history = { conversations: [{ id: 'kept', title: 'Saved', messages: [
      { role: 'user', id: 'first', text: 'Retained chat' },
    ] }] };
    window.isTauri = true;
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1,
      async invoke(command, args) {
        window.calls.push([command, args?.document]);
        if (command === 'offline_copy') return 'test.sqlite';
        if (command === 'open_note_link') {
          window.openedRecording = args.url;
          if (!hasKey) throw Error('Simulated browser failure');
          return;
        }
        if (command === 'load_snapshot') {
          const data = { workspace, assistant_history: history, assistant_usage: { records: [] } };
          return { revision: 1, data: structuredClone(data[args.document]) };
        }
        if (command === 'assistant_saved_providers') return hasKey ? ['gemini'] : [];
        if (command === 'save_snapshot') return args.revision + 1;
        if (command.startsWith('plugin:event|')) return 1;
        throw Error('Unexpected IPC ' + command);
      },
    };
  }, configured);
  try {
    await page.goto(origin);
    await page.getByText('AI Assistant', { exact: true }).first().click();
    const panel = page.getByRole('region', { name: 'Today in Pip' });
    const button = name => page.getByRole('button', { name, exact: true });
    const ask = async (text, companion = false) => {
      const input = page.getByLabel(companion ? 'Message Pip Companion' : 'Message Pip', { exact: true });
      await input.fill(text);
      if (companion) await input.press('Enter');
      else await button('Send message').click();
      await panel.waitFor();
      assert.equal(await input.inputValue(), '');
    };
    await button('Today').click();
    assert.match(await panel.innerText(), /Live now\s+09:00–10:00\s+Astronomy/);
    assert.match(await panel.innerText(), /Recording link unavailable/);
    await button('Close Today').click();
    await ask('What should I study now?');
    assert.match(await panel.innerText(), /Live class/);
    await ask('What’s next?');
    assert.match(await panel.innerText(), /Next\s+10:00–11:00/);
    assert.match(await panel.innerText(), /Moon phases/);
    await ask("What's left today?");
    assert.match(await panel.innerText(), /Review/);
    assert.deepEqual(outbound, []);
    const recording = panel.getByRole('link', { name: /Open recording/ });
    await recording.press('Enter');
    assert.equal(await page.evaluate(() => window.openedRecording), 'https://example.test/recording');
    assert.equal(context.pages().length, 1);
    if (!configured) await panel.getByRole('alert').waitFor();
    // Constrain the panel like the floating drawer without switching to mobile navigation.
    await panel.evaluate(el => { el.style.width = '330px'; });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    await panel.evaluate(el => { el.style.removeProperty('width'); });
    assert.deepEqual(outbound, []);
    await page.getByRole('tab', { name: 'Companion' }).click();
    await button('Close Today').click();
    await ask('What’s next?', true);
    assert.match(await panel.innerText(), /Next\s+10:00–11:00/);
    await page.getByRole('tab', { name: 'Study Chats' }).click();
    await button('Workspace').click();
    await ask('What should I study now?');
    assert.match(await panel.innerText(), /enable Workspace/);
    await button('Workspace').click();
    const moveClock = async instant => {
      await page.clock.setFixedTime(new Date(instant));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    };
    await moveClock('2032-03-01T04:30:00Z');
    await panel.getByText('10:00–11:00', { exact: true }).waitFor();
    await moveClock('2032-03-01T16:00:00Z');
    await panel.getByText(/Free time/).waitFor();
    assert.match(await panel.innerText(), /No more sessions/);
    await ask("What's left today?");
    assert.match(await panel.innerText(), /Moon phases/);
    await moveClock('2032-03-01T18:30:00Z');
    await panel.getByText(/Open day/).waitFor();
    assert.match(await panel.innerText(), /Sleep/);
    await page.getByText('Saved', { exact: true }).first().click();
    await page.getByText('Retained chat', { exact: true }).first().waitFor();
    const calls = await page.evaluate(() => window.calls);
    assert.ok(calls.some(([name]) => name === 'assistant_saved_providers'));
    assert.ok(!calls.some(([name]) => name === 'assistant_chat'));
    assert.deepEqual(outbound, []);
    assert.deepEqual(errors, []);
    console.log('PASS prepared Pip · ' + (configured ? 'simulated saved provider' : 'no key'));
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(0, 900));
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    try {
      for (const configured of [false, true]) {
        await smoke(browser, 'http://127.0.0.1:' + server.httpServer.address().port, configured);
      }
    } finally { await browser.close(); }
  } finally { await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
