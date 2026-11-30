const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');

const fixtureBase = 'http://127.0.0.1:4173/tests/pip/bound-task-fixture.html';
const chatEndpoint = '**/api/study-assistant/chat';
const statusEndpoint = '**/api/study-assistant/status';

// 2026-11-30 00:15 Asia/Colombo (UTC+05:30) -> 2026-11-29T18:45:00.000Z
const FIXED_NOW_ISO = '2026-11-29T18:45:00.000Z';

const BOUND_TASK_UNAVAILABLE_REPLY =
  'That task is no longer available in your current workspace context. Run /due or /tasks to select an available task.';
const BOUND_TASK_UNAVAILABLE_NOTICE =
  'That task is no longer available in your current workspace context. Run /due or /tasks to select an available task.';

const SINHALA_NEWTON_ANSWER = 'නිව්ටන්ගේ නියම පැහැදිලි කිරීම — SINHALA_NEWTON_ANSWER_BODY';
const ENGLISH_NEWTON_ANSWER = 'Newton laws restatement in English — ENGLISH_NEWTON_ANSWER_BODY';

const FORBIDDEN_SENTINELS = [
  'EARLIER_HISTORY_SENTINEL_99X',
  'PREF_SENTINEL_42',
  'SAME_SUBJECT_DECOY_77',
  'CMATHS_DECOY_A',
  'CMATHS_DECOY_B',
  'CHAPTER_SENTINEL_12',
  'NOTE_SENTINEL_88',
  'Kinematics overdue drill',
];

function eventResponse(events) {
  return {
    contentType: 'application/x-ndjson',
    body: events.map((event) => JSON.stringify(event)).join('\n') + '\n',
  };
}

function assertNoSentinels(payload, sentinels, label) {
  const serialized = JSON.stringify(payload);
  for (const sentinel of sentinels) {
    assert.ok(
      !serialized.includes(sentinel),
      `${label}: forbidden sentinel "${sentinel}" leaked in serialized request`,
    );
  }
}

async function pinColomboMidnightClock(page) {
  await page.addInitScript((fixedIso) => {
    const fixedMs = Date.parse(fixedIso);
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) {
          super(fixedMs);
        } else {
          super(...args);
        }
      }
      static now() {
        return fixedMs;
      }
      static parse(str) {
        return RealDate.parse(str);
      }
      static UTC(...args) {
        return RealDate.UTC(...args);
      }
    }
    FixedDate.prototype = RealDate.prototype;
    Object.defineProperty(window, 'Date', {
      value: FixedDate,
      writable: true,
      configurable: true,
    });
  }, FIXED_NOW_ISO);
}

async function setupMockRoutes(page, options = {}) {
  const intentRequests = [];
  const chatRequests = [];
  let deferredIntent = null;

  await page.route(statusEndpoint, (route) =>
    route.fulfill({ json: { geminiConfigured: true } }),
  );
  await page.route(chatEndpoint, async (route) => {
    const req = route.request().postDataJSON();
    if (
      req.prompt?.startsWith('Write a crisp 3 to 6 word title') ||
      req.prompt?.startsWith('Generate 2 or 3 concise')
    ) {
      return route.fulfill(
        eventResponse([
          { type: 'text', text: req.prompt.startsWith('Generate 2 or 3') ? '[]' : 'Physics study' },
          { type: 'done' },
        ]),
      );
    }

    if (req.studyGeneration === 'turn_intent') {
      intentRequests.push(req);
      if (deferredIntent) {
        const currentDeferred = deferredIntent;
        deferredIntent = null;
        currentDeferred.notifyReceived(req);
        await currentDeferred.gate;
      }
      const prompt = String(req.prompt || '').trim();
      const lower = prompt.toLowerCase();
      const allowPrior = String(req.clientContext || '').includes('priorReference');
      let priorReference = 'none';
      if (allowPrior) {
        if (lower === 'teach me that' || lower.includes('ඒක කියලා දෙන්න')) {
          priorReference = 'prior_item_tutor';
        } else if (lower === 'say it in english') {
          priorReference = 'language_restatement';
        }
      }
      const payload = {
        routingText: prompt,
        explicitWrite: false,
        detailed: false,
        reminder: 'none',
        ...(allowPrior ? { priorReference } : {}),
      };
      return route.fulfill(
        eventResponse([{ type: 'text', text: JSON.stringify(payload) }, { type: 'done' }]),
      );
    }

    chatRequests.push(req);
    const prompt = String(req.prompt || '').trim();
    let replyText = `Generic reply ${chatRequests.length}`;
    if (prompt.toLowerCase() === 'teach me that' || prompt.includes('ඒක කියලා දෙන්න')) {
      replyText = SINHALA_NEWTON_ANSWER;
    } else if (prompt.toLowerCase() === 'say it in english') {
      replyText = ENGLISH_NEWTON_ANSWER;
    } else if (options.replyFor) {
      replyText = options.replyFor(req, chatRequests.length);
    }
    return route.fulfill(eventResponse([{ type: 'text', text: replyText }, { type: 'done' }]));
  });

  return {
    intentRequests,
    chatRequests,
    holdNextIntent() {
      let release;
      let notifyReceived;
      const received = new Promise((resolve) => {
        notifyReceived = resolve;
      });
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      deferredIntent = { gate, notifyReceived };
      return { received, release };
    },
  };
}

async function sendPrompt(page, text) {
  const editor = page.getByRole('textbox', { name: 'Message Pip' });
  await editor.fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
}

async function verifyFullPipReloadAndRegenerate(browser) {
  const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page);
    const mock = await setupMockRoutes(page);
    await page.goto(`${fixtureBase}?session=full-flow`);

    const initialWorkspace = await page.getByTestId('workspace-state').textContent();

    // Seed unrelated earlier history containing sentinel text.
    await sendPrompt(page, 'EARLIER_HISTORY_SENTINEL_99X quick greeting');
    await page.getByText('Generic reply 1', { exact: true }).waitFor({ state: 'attached' });

    // Turn 1: /due @Physics today under Asia/Colombo 2026-11-30 00:15.
    await sendPrompt(page, '/due @Physics today');
    const taskLink = page.getByRole('link', { name: 'Newton’s laws problem set', exact: true });
    await taskLink.waitFor({ state: 'attached' });
    assert.equal(
      await taskLink.getAttribute('href'),
      '#tasks?item=task-phys-newton&subject=sub-physics&scope=due-today',
    );
    const dueBubbleText = await page.getByLabel('Pip', { exact: true }).last().textContent();
    assert.ok(!dueBubbleText.includes('CMATHS_DECOY_A'), 'Maths decoy leaked into /due @Physics today');
    assert.ok(!dueBubbleText.includes('CMATHS_DECOY_B'), 'Maths decoy B leaked into /due @Physics today');
    assert.ok(!dueBubbleText.includes('SAME_SUBJECT_DECOY_77'), 'Tomorrow decoy leaked into /due @Physics today');
    assert.ok(!dueBubbleText.includes('Kinematics overdue drill'), 'Overdue task leaked into /due @Physics today');

    // Click task link and verify Tasks destination selection, then return to full Pip.
    await taskLink.evaluate((link) => link.click());
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('[data-testid=command-destination]').textContent).route === 'tasks',
    );
    const dest = JSON.parse(await page.getByTestId('command-destination').textContent());
    assert.equal(dest.task.taskId, 'task-phys-newton');
    assert.equal(dest.task.subjectId, 'sub-physics');
    assert.equal(dest.task.scope, 'due-today');
    await page.getByRole('button', { name: 'Open full Pip', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    // Turn 2: "Teach me that"
    const intentsBeforeTurn2 = mock.intentRequests.length;
    const chatsBeforeTurn2 = mock.chatRequests.length;
    await sendPrompt(page, 'Teach me that');
    await page.getByText(SINHALA_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });

    assert.equal(mock.intentRequests.length, intentsBeforeTurn2 + 1, 'Expected 1 turn_intent call for Turn 2');
    assert.equal(mock.chatRequests.length, chatsBeforeTurn2 + 1, 'Expected 1 chat call for Turn 2');
    assertNoSentinels(mock.intentRequests.at(-1), FORBIDDEN_SENTINELS, 'Turn 2 turn_intent');

    const turn2Req = mock.chatRequests.at(-1);
    assert.deepEqual(turn2Req.history, [], 'Turn 2 must not include conversation history');
    assert.deepEqual(turn2Req.allowedTools, [], 'Turn 2 must disable all tools');
    assert.equal(turn2Req.workspaceActions, false, 'Turn 2 must disable workspaceActions');
    assert.equal(turn2Req.image, undefined);
    assert.equal(turn2Req.documents, undefined);
    const turn2Context = JSON.parse(turn2Req.context);
    assert.deepEqual(Object.keys(turn2Context), ['selectedTask']);
    assert.equal(turn2Context.selectedTask.title, 'Newton’s laws problem set');
    assert.equal(turn2Context.selectedTask.subject, 'භෞතික විද්‍යාව');
    assert.equal(turn2Context.selectedTask.dueDate, '2026-11-30');
    assert.equal(turn2Context.selectedTask.verifiedChapter, null);
    assert.match(turn2Req.clientContext, /භෞතික විද්‍යාව/);
    assert.match(turn2Req.clientContext, /No syllabus chapter or source document is linked/);
    assert.match(turn2Req.clientContext, /do not invent a chapter or unit number/);
    assert.match(turn2Req.clientContext, /do not cite \[S1\] or claim a source token or file/);
    assert.match(turn2Req.clientContext, /do not ask or offer to save workspace changes/);
    assert.ok(!turn2Req.clientContext.includes('Focused syllabus scope'), 'Turn 2 must omit stale focused syllabus scope');
    assertNoSentinels(turn2Req, FORBIDDEN_SENTINELS, 'Turn 2 chat');

    // Reload the app, then open the same stored conversation by its stable fixture title.
    const historyToggle = page.getByRole('button', { name: 'Toggle chat history', exact: true });
    const historyThreads = page.locator('.pip-history-list button.pip-history-thread');
    if (!(await historyThreads.count())) await historyToggle.click();
    const activeThread = historyThreads.and(page.locator('[aria-current="true"]'));
    await activeThread.waitFor({ state: 'attached' });
    const persistedTitle = await activeThread.getAttribute('title');
    assert.ok(persistedTitle);
    await page.waitForFunction(
      (answer) => localStorage.getItem('studyflow.assistant.conversations.v1.bound-task-full-flow')?.includes(answer),
      SINHALA_NEWTON_ANSWER,
    );
    await page.reload();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });
    if (!(await historyThreads.count())) await historyToggle.click();
    await historyThreads.and(page.locator('button[title=' + JSON.stringify(persistedTitle) + ']')).click();
    await page.getByText(SINHALA_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });

    // Turn 3 (after reload): "Say it in English"
    const intentsBeforeTurn3 = mock.intentRequests.length;
    const chatsBeforeTurn3 = mock.chatRequests.length;
    await sendPrompt(page, 'Say it in English');
    await page.getByText(ENGLISH_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });

    assert.equal(mock.intentRequests.length, intentsBeforeTurn3 + 1, 'Expected 1 turn_intent call for Turn 3');
    assert.equal(mock.chatRequests.length, chatsBeforeTurn3 + 1, 'Expected 1 chat call for Turn 3');
    assertNoSentinels(mock.intentRequests.at(-1), FORBIDDEN_SENTINELS, 'Turn 3 turn_intent');

    const turn3Req = mock.chatRequests.at(-1);
    assert.deepEqual(turn3Req.history, [], 'Turn 3 must not send whole conversation history');
    assert.deepEqual(turn3Req.allowedTools, [], 'Turn 3 must disable all tools');
    assert.equal(turn3Req.workspaceActions, false, 'Turn 3 must disable workspaceActions');
    const turn3Context = JSON.parse(turn3Req.context);
    assert.deepEqual(Object.keys(turn3Context).sort(), ['previousExplanation', 'selectedTask']);
    assert.equal(turn3Context.selectedTask.title, 'Newton’s laws problem set');
    assert.equal(turn3Context.selectedTask.verifiedChapter, null);
    assert.equal(turn3Context.previousExplanation, SINHALA_NEWTON_ANSWER);
    assert.match(turn3Req.clientContext, /Follow any explicit response-language request in the current user message first/i);
    assert.match(turn3Req.clientContext, /භෞතික විද්‍යාව/);
    assert.match(turn3Req.clientContext, /language-only restatement of the preceding explanation/i);
    assertNoSentinels(
      turn3Req,
      [...FORBIDDEN_SENTINELS, '/due @Physics today'],
      'Turn 3 chat',
    );

    // Valid Regenerate on Turn 3: 0 turn_intent calls, identical isolated payload.
    const intentsBeforeRegen = mock.intentRequests.length;
    const chatsBeforeRegen = mock.chatRequests.length;
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/study-assistant/chat') &&
          res.request().postDataJSON()?.prompt === 'Say it in English',
      ),
      page.getByRole('button', { name: 'Regenerate reply' }).last().click(),
    ]);
    assert.equal(mock.intentRequests.length, intentsBeforeRegen, 'Valid Regenerate must skip turn_intent');
    assert.equal(mock.chatRequests.length, chatsBeforeRegen + 1, 'Valid Regenerate should make 1 chat call');
    const regenReq = mock.chatRequests.at(-1);
    assert.deepEqual(regenReq.history, []);
    assert.deepEqual(regenReq.allowedTools, []);
    assert.equal(regenReq.workspaceActions, false);
    assert.equal(JSON.parse(regenReq.context).previousExplanation, SINHALA_NEWTON_ANSWER);
    assertNoSentinels(regenReq, [...FORBIDDEN_SENTINELS, '/due @Physics today'], 'Valid Regenerate');

    // Confirm zero workspace mutations across the entire tutoring + restatement + regenerate flow.
    const finalWorkspace = await page.getByTestId('workspace-state').textContent();
    assert.equal(finalWorkspace, initialWorkspace, 'Bound task tutoring must not mutate workspace state');

    console.log('Verified Full Pip /due -> Teach me that -> reload -> Say it in English -> Regenerate.');
  } finally {
    await page.close();
  }
}

async function verifyFloatingPipSurface(browser) {
  const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page);
    const mock = await setupMockRoutes(page);
    await page.goto(`${fixtureBase}?session=floating-flow&surface=floating`);

    await page.getByTestId('tasks-surface').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Open Pip chat', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message Pip' }).waitFor({ state: 'visible' });

    await sendPrompt(page, '/due @Physics today');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });

    await sendPrompt(page, 'Teach me that');
    await page.getByText(SINHALA_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });
    const t2 = mock.chatRequests.at(-1);
    assert.deepEqual(t2.history, []);
    assert.deepEqual(t2.allowedTools, []);
    assert.equal(JSON.parse(t2.context).selectedTask.verifiedChapter, null);
    assertNoSentinels(t2, FORBIDDEN_SENTINELS, 'Floating Pip Turn 2');

    await sendPrompt(page, 'Say it in English');
    await page.getByText(ENGLISH_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });
    const t3 = mock.chatRequests.at(-1);
    assert.deepEqual(t3.history, []);
    assert.deepEqual(t3.allowedTools, []);
    assert.equal(JSON.parse(t3.context).previousExplanation, SINHALA_NEWTON_ANSWER);
    assertNoSentinels(t3, [...FORBIDDEN_SENTINELS, '/due @Physics today'], 'Floating Pip Turn 3');

    console.log('Verified Floating Pip bound-task tutoring and English restatement parity.');
  } finally {
    await page.close();
  }
}

async function verifyInvalidationCase(browser, name, controlLabel, expectWorkspaceOffPath = false) {
  const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page);
    const mock = await setupMockRoutes(page);
    await page.goto(`${fixtureBase}?session=inv-${name}`);

    await sendPrompt(page, '/due @Physics today');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });
    await sendPrompt(page, 'Teach me that');
    await page.getByText(SINHALA_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });

    // Per-draft channel dismissals are intentionally cleared by Pip for an empty draft.
    // Keep the intended user follow-up drafted and verify the requested exclusion really applied.
    if (name.startsWith('dismiss-')) {
      await page.getByRole('textbox', { name: 'Message Pip' }).fill('Say it in English');
    }
    await page.getByRole('button', { name: controlLabel, exact: true }).click();
    if (name.startsWith('dismiss-')) {
      await page.waitForFunction((id) =>
        JSON.parse(document.querySelector('[data-testid=assistant-meta]').textContent).dismissed.includes(id),
        name.slice('dismiss-'.length));
    }

    // (1) Regenerate on old Turn 2 MUST fail closed locally with 0 provider calls.
    const intentsBeforeRegen = mock.intentRequests.length;
    const chatsBeforeRegen = mock.chatRequests.length;
    await page.getByRole('button', { name: 'Regenerate reply' }).last().click();
    await page.locator('.pip-notice').filter({ hasText: BOUND_TASK_UNAVAILABLE_NOTICE }).waitFor({ state: 'attached' });
    assert.equal(mock.intentRequests.length, intentsBeforeRegen, `${name}: invalidated Regenerate must make 0 turn_intent calls`);
    assert.equal(mock.chatRequests.length, chatsBeforeRegen, `${name}: invalidated Regenerate must make 0 chat calls`);

    // (2) Normal follow-up "Say it in English" after invalidation.
    const chatsBeforeFollowUp = mock.chatRequests.length;
    await sendPrompt(page, 'Say it in English');
    if (expectWorkspaceOffPath) {
      await page.getByText(ENGLISH_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });
      assert.equal(mock.chatRequests.length, chatsBeforeFollowUp + 1);
      const offReq = mock.chatRequests.at(-1);
      assert.equal(offReq.context, '', 'workspace-off path must send empty context');
      assert.deepEqual(offReq.history, [], 'workspace-off path must send empty history');
      assert.deepEqual(offReq.allowedTools, []);
      assert.ok(!offReq.clientContext.includes('භෞතික විද්‍යාව'), 'workspace-off path must not include Physics subject');
      assert.ok(!offReq.clientContext.includes('Focused syllabus scope'), 'workspace-off path must not include focused scope');
      assertNoSentinels(
        offReq,
        [...FORBIDDEN_SENTINELS, 'Newton’s laws problem set', SINHALA_NEWTON_ANSWER],
        'workspace-off follow-up',
      );
    } else {
      await page.locator('article').getByText(BOUND_TASK_UNAVAILABLE_REPLY, { exact: true }).waitFor({ state: 'attached' });
      assert.equal(
        mock.chatRequests.length,
        chatsBeforeFollowUp,
        `${name}: invalidated follow-up must return local unavailable reply with 0 chat calls`,
      );
    }
  } finally {
    await page.close();
  }
}

async function verifyDeferredClassifierRace(browser) {
  const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page);
    const mock = await setupMockRoutes(page);
    await page.goto(`${fixtureBase}?session=race-epoch`);

    await sendPrompt(page, '/due @Physics today');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });

    const chatsBefore = mock.chatRequests.length;
    const held = mock.holdNextIntent();
    await sendPrompt(page, 'Teach me that');
    await held.received;
    // Toggle workspace context while turn_intent is still in flight -> increments scopeEpoch.
    await page.getByRole('button', { name: 'Toggle workspace context', exact: true }).click();
    held.release();
    await page.waitForTimeout(250);
    assert.equal(mock.chatRequests.length, chatsBefore, 'Deferred classifier race with epoch change must commit 0 chat calls');
    console.log('Verified deferred classifier post-await epoch invalidation race.');
  } finally {
    await page.close();
  }

  const page2 = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page2.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page2);
    const mock2 = await setupMockRoutes(page2);
    await page2.goto(`${fixtureBase}?session=race-delete`);

    await sendPrompt(page2, '/due @Physics today');
    await page2.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });

    const chatsBefore = mock2.chatRequests.length;
    const held = mock2.holdNextIntent();
    await sendPrompt(page2, 'Teach me that');
    await held.received;
    // Delete the target task while turn_intent is still in flight -> live ref revalidation must catch it.
    await page2.getByRole('button', { name: 'Delete Newton task', exact: true }).click();
    held.release();
    await page2.locator('article').getByText(BOUND_TASK_UNAVAILABLE_REPLY, { exact: true }).waitFor({ state: 'attached' });
    assert.equal(mock2.chatRequests.length, chatsBefore, 'Deferred classifier race with live task delete must make 0 chat calls');
    console.log('Verified deferred classifier post-await live task deletion race.');
  } finally {
    await page2.close();
  }
}

async function verifyMultiLinkMixedAndTemporaryFailClosed(browser) {
  const page = await browser.newPage({ timezoneId: 'UTC', viewport: { width: 1120, height: 900 } });
  page.setDefaultTimeout(12_000);
  try {
    await pinColomboMidnightClock(page);
    const mock = await setupMockRoutes(page);
    await page.goto(`${fixtureBase}?session=fail-closed`);

    // Multi-link /due @Physics this week returns Newton (Nov 30) + Optics (Dec 1) -> must NOT bind.
    await sendPrompt(page, '/due @Physics this week');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });
    await page.getByRole('link', { name: 'Geometric optics SAME_SUBJECT_DECOY_77', exact: true }).waitFor({ state: 'attached' });

    const intentsBeforeMulti = mock.intentRequests.length;
    await sendPrompt(page, 'Teach me that');
    await page.getByText(/Generic reply|SINHALA_NEWTON_ANSWER_BODY/).last().waitFor({ state: 'attached' });
    assert.equal(mock.intentRequests.length, intentsBeforeMulti + 1);
    assert.ok(
      !String(mock.intentRequests.at(-1).clientContext || '').includes('priorReference'),
      'Multi-link /due result must not opt into priorReference classification',
    );
    assert.ok(
      !mock.chatRequests.at(-1).context.includes('"selectedTask"'),
      'Multi-link /due result must not create bound selectedTask payload',
    );

    // Mixed explicit question after single-link /due must not bind.
    await sendPrompt(page, '/due @Physics today');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).last().waitFor({ state: 'attached' });
    await sendPrompt(page, 'Explain photosynthesis instead');
    await page.getByText(/Generic reply/).last().waitFor({ state: 'attached' });
    assert.ok(
      !mock.chatRequests.at(-1).context.includes('"selectedTask"'),
      'Mixed explicit question must not bind the prior task',
    );

    // Temporary chat must not opt into priorReference binding.
    await page.getByRole('button', { name: 'Start temporary chat', exact: true }).click();
    await sendPrompt(page, '/due @Physics today');
    await page.getByRole('link', { name: 'Newton’s laws problem set', exact: true }).waitFor({ state: 'attached' });
    const beforeTemporaryPrompt = mock.chatRequests.length;
    await sendPrompt(page, 'Teach me that');
    await page.getByText(SINHALA_NEWTON_ANSWER, { exact: true }).waitFor({ state: 'attached' });
    assert.equal(mock.chatRequests.length, beforeTemporaryPrompt + 1);
    assert.ok(
      !String(mock.intentRequests.at(-1).clientContext || '').includes('priorReference'),
      'Temporary chat must not opt into priorReference binding',
    );
    assert.ok(!mock.chatRequests.at(-1).context.includes('"selectedTask"'));

    console.log('Verified multi-link, mixed explicit question, and temporary chat fail-closed behavior.');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PIP_CHROMIUM,
    args: ['--no-sandbox'],
  });
  try {
    await verifyFullPipReloadAndRegenerate(browser);
    await verifyFloatingPipSurface(browser);
    await verifyInvalidationCase(browser, 'delete', 'Delete Newton task');
    await verifyInvalidationCase(browser, 'move', 'Move Newton task to Maths');
    await verifyInvalidationCase(browser, 'archive', 'Archive Physics subject');
    await verifyInvalidationCase(browser, 'rename', 'Rename Physics subject');
    await verifyInvalidationCase(browser, 'code-change', 'Change Physics code');
    await verifyInvalidationCase(browser, 'dismiss-tasks', 'Dismiss tasks channel');
    await verifyInvalidationCase(browser, 'dismiss-syllabus', 'Dismiss syllabus channel');
    await verifyInvalidationCase(browser, 'workspace-off', 'Toggle workspace context', true);
    console.log('Verified all 8 invalidation cases for both Regenerate and follow-up.');
    await verifyDeferredClassifierRace(browser);
    await verifyMultiLinkMixedAndTemporaryFailClosed(browser);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
