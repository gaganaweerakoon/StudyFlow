// Isolated A01 / issue #49 language-general browser mock acceptance suite.
// NOTE: Mocked turn_intent verifies routing, zero-new-data payloads, local validation gates,
// persistence/reopen, offline chip behavior, and fail-closed safety — NOT real universal LLM quality.
// PIP_DRIVER points to a test-only Playwright installation outside the app.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');

const BASE_URL = process.env.PIP_SCOPE_URL || 'http://127.0.0.1:4173/tests/pip/scope-fixture.html';

async function until(read, predicate, label) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const result = await read();
    if (predicate(result)) return result;
    await pause(200);
  }
  throw Error('Timed out waiting for ' + label);
}

async function setContextPopover(page, open) {
  const trigger = page.getByRole('button', { name: 'Context and privacy controls' });
  await trigger.waitFor();
  if ((await trigger.getAttribute('aria-expanded')) !== String(open)) await trigger.click();
}

async function sendAndWaitTurn(page, box, text) {
  const before = await page.locator('article').count();
  await box.fill(text);
  await box.press('Enter');
  await until(
    () => page.locator('article').count(),
    (count) => count === before + 2,
    `turn articles for "${text}"`,
  );
  await setContextPopover(page, true);
  return page.locator('article').last();
}

// Focused real composer/workspace fixture for #51; also run by the existing web acceptance job.
async function runReadCommandAcceptance(browser, fixtureURL = BASE_URL) {
  const origin = new URL(fixtureURL).origin;
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const context = await browser.newContext({ timezoneId:'UTC', serviceWorkers:'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const network=[];
  try {
    await page.route(/^https?:\/\/(?!127[.]0[.]0[.]1:)/, route=>route.abort());
    await page.route('**/api/study-assistant/**',route=>{
      const request=route.request();
      if (new URL(request.url()).pathname==='/api/study-assistant/status')
        return route.fulfill({json:{geminiConfigured:true}});
      network.push({url:request.url(),body:request.postData()});
      return route.abort();
    });
    await page.clock.setFixedTime(new Date('2028-02-29T10:00:00Z'));
    await page.goto(fixtureURL);
    await page.getByRole('combobox', { name: 'Select chat model' }).waitFor();
    const box=page.getByRole('textbox',{name:'Message Pip'});
    const send=page.getByRole('button',{name:'Send message',exact:true});
    const articles=page.locator('article');
    const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('scope_disposable')??'null'));
    const seed=await until(snapshot,data=>Boolean(data?.subjects?.length===3&&data?.tasks?.length===3&&data?.sessions?.length===2),'fully seeded local workspace');
    const command=async input=>{
      const count=await articles.count();
      await box.fill(input);
      await send.click();
      await until(()=>articles.count(),actual=>actual===count+2,input);
      assert.equal(await box.inputValue(),'');
      return articles.last().innerText();
    };
    const blocked=async(input,notice)=>{
      const before=await articles.allTextContents();
      await box.fill(input);
      await send.click();
      const displayed=page.locator('.pip-notice').filter({hasText:notice});
      await displayed.waitFor();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await box.inputValue(),input);
      assert.deepEqual(await articles.allTextContents(),before);
      assert.doesNotMatch(await displayed.innerText(),/Maths Integration|Physics Mechanics|Physics Kinematics|Integration Formula Sheet|Kinematics Equations/u);
      assert.equal(network.length,0);
    };

    const dateNotice = /Use a real date in YYYY-MM-DD format, today, or tomorrow[.]/u;
    for(const input of ['/agenda 2026-02-31','/agenda 2026-14-01','/agenda 1900-02-29','/agenda 2028 02 29','/agenda 2028-02-29 please'])
      await blocked(input,dateNotice);
    for(const input of ['/agenda 2028-02-29','/agenda today']) {
      const reply=await command(input);
      assert.match(reply,/Tuesday, Feb 29, 2028/u);
      assert.match(reply,/Maths Integration Drill/u);
      assert.match(reply,/Physics Mechanics Lab/u);
    }
    assert.match(await command('/agenda tomorrow'),/Wednesday, Mar 1, 2028/u);

    const childNotice=/supports subject filters only, not units or chapters[.] Choose only a subject from the @ picker/u;
    for(const name of ['agenda','due','tasks']) {
      await blocked('/'+name+' @{sub-cmaths} @{unit-calc}',childNotice);
      await blocked('/'+name+' @{sub-cmaths} @{unit-calc} @{ch-int}',childNotice);
    }
    for(const selection of ['@{sub-cmaths} @{unit-calc}','@{sub-cmaths} @{unit-calc} @{ch-int}']) {
      await command('/syllabus '+selection);
      for(const name of ['agenda','due','tasks']) await blocked('/'+name,childNotice);
    }
    // An explicit subject-only retry overrides the previous narrow selection.
    await command('/syllabus @{sub-cmaths} @{unit-calc} @{ch-int}');
    const phys=await command('/agenda @Physics today');
    assert.match(phys,/Physics Mechanics Lab[\s\S]*Physics Kinematics Set/u);
    assert.doesNotMatch(phys,/Maths Integration/u);
    const inherited=await command('/due');
    assert.match(inherited,/Physics Kinematics Set/u);
    assert.doesNotMatch(inherited,/Maths Integration/u);

    // Clear an actual remembered *child* selection, not just a subject.
    await command('/syllabus @{sub-cmaths} @{unit-calc} @{ch-int}');
    await setContextPopover(page,true);
    await page.getByRole('button',{name:'Clear conversation scope',exact:true}).click();
    const cleared=await command('/agenda');
    assert.match(cleared,/Maths Integration Drill/u);
    assert.match(cleared,/Physics Mechanics Lab/u);
    assert.equal(network.length,0,'deterministic reads, corrections and scope changes must not call a provider');
    assert.deepEqual(await snapshot(),seed,'reads and rejected attempts leave the disposable workspace unchanged');
    console.log('PASS: Pip #51 strict Gregorian dates, explicit/remembered subject-only guard, clear and zero provider/workspace writes.');
  } finally {await context.close();}
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PIP_CHROMIUM,
    args: ['--no-sandbox'],
  });

  try {
    await runReadCommandAcceptance(browser);
    const page = await browser.newPage();
    page.setDefaultTimeout(60000);
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());

    const notePrompt =
      'Save a Sinhala note from the attached PDF in Chemistry Unit 1. Explain oxidation and reduction in Sinhala.';
    const tutorPrompt = 'Give me a quick study tip for today.';
    const skipTurnPrompt = 'Quick general study tip without subject filter.';
    const mismatchPrompt = 'I am not asking about Physics anymore';
    const negatedPrompt = "Don't clear the subject context";
    const quotedPrompt = "He said 'clear the subject context'";
    const tutorialPrompt = 'How do I clear the subject context?';
    const hypotheticalPrompt = 'If I clear the subject context, what happens?';
    const destructivePrompt = 'Clear all my notes';
    const mixedPrompt = 'Clear the subject context and explain matrices';

    const unseenEnglishClear = 'Stop focusing on this subject';
    const unseenSinhalaDrop = 'මම දැන් සංයුක්ත ගණිතය ගැන අහන්නේ නෑ';
    const unseenThirdLangDrop = 'Ya no pregunto sobre matemáticas combinadas';
    const unseenMixedDrop = 'com maths filter eka ain karanna';

    let geminiConfigured = true;
    let failNextIntent = false;
    let chatCalls = 0;
    let intentCalls = 0;
    let saveAttempts = 0;
    let regenerateAttempts = 0;
    const outboundTutorRequests = [];

    await page.route('**/api/study-assistant/status', (route) =>
      route.fulfill({ json: { geminiConfigured } }),
    );
    await page.route('**/api/study-assistant/chat', (route) => {
      const req = route.request().postDataJSON();
      chatCalls++;

      if (req.prompt.startsWith('Generate 2 or 3 concise, single-line starter action buttons')) {
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [
            { type: 'text', text: '[]' },
            { type: 'done' },
          ]
            .map((e) => JSON.stringify(e))
            .join('\n') + '\n',
        });
      }

      if (req.studyGeneration === 'turn_intent') {
        intentCalls++;
        // Assert turn_intent NEVER receives extra history, workspace context, tools, or attachments
        assert.deepEqual(req.history, []);
        assert.equal(req.context, '');
        assert.deepEqual(req.allowedTools, []);
        assert.equal(req.workspaceActions, false);
        assert.equal(req.documents, undefined);

        if (failNextIntent) {
          failNextIntent = false;
          return route.fulfill({ status: 502, json: { message: 'Temporary intent outage' } });
        }

        const p = req.prompt;
        const tool = p.startsWith('Save a Sinhala note') ? 'create_note' : undefined;
        let classification = {
          routingText: p,
          explicitWrite: Boolean(tool),
          tool,
          detailed: false,
          reminder: 'none',
        };

        if (p === 'I am not asking about com maths anymore') {
          // Deliberately include bare echo workspaceRead.followUp to verify standalone opt-out takes priority!
          classification = {
            ...classification,
            workspaceRead: { command: 'agenda', followUp: true },
            scopeIntent: { action: 'drop_subject', subject: 'com maths' },
          };
        } else if (p === 'Clear the subject context' || p === unseenEnglishClear) {
          classification = { ...classification, scopeIntent: { action: 'clear_all' } };
        } else if (p === unseenSinhalaDrop) {
          classification = {
            ...classification,
            scopeIntent: { action: 'drop_subject', subject: 'සංයුක්ත ගණිතය' },
          };
        } else if (p === unseenThirdLangDrop) {
          classification = {
            ...classification,
            scopeIntent: {
              action: 'drop_subject',
              subject: 'matemáticas combinadas',
              subjectEnglish: 'Combined Mathematics',
            },
          };
        } else if (p === unseenMixedDrop) {
          classification = {
            ...classification,
            scopeIntent: { action: 'drop_subject', subject: 'com maths' },
          };
        } else if (p === mismatchPrompt) {
          classification = {
            ...classification,
            scopeIntent: { action: 'drop_subject', subject: 'Physics' },
          };
        } else if (p === mixedPrompt) {
          // Competing detailed explanation must fail closed and strip scopeIntent
          classification = {
            ...classification,
            detailed: true,
            scopeIntent: { action: 'clear_all' },
          };
        } else if (p === quotedPrompt || p === tutorialPrompt) {
          // Even if a misbehaving classifier returned scopeIntent, local structural gate rejects quotes & questions
          classification = {
            ...classification,
            scopeIntent: { action: 'clear_all' },
          };
        }

        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [
            { type: 'text', text: JSON.stringify(classification) },
            { type: 'done' },
          ]
            .map((e) => JSON.stringify(e))
            .join('\n') + '\n',
        });
      }

      if (req.prompt === notePrompt && req.workspaceActions) {
        saveAttempts++;
        assert.deepEqual(req.allowedTools, ['create_note']);
        assert.ok(req.documents?.[0]?.pdfBase64?.startsWith('JVBER'));
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [
            {
              type: 'action',
              action: 'create_note',
              arguments: {
                title: 'රෙඩොක්ස්',
                content: 'ඔක්සිකරණයේදී ඉලෙක්ට්‍රෝන ඉවත් වේ.',
                subjectId: 'chem',
              },
            },
            { type: 'done' },
          ]
            .map((e) => JSON.stringify(e))
            .join('\n') + '\n',
        });
      }

      if (req.prompt === notePrompt && !req.workspaceActions) {
        assert.deepEqual(req.allowedTools, []);
        assert.equal(req.workspaceActions, false);
        assert.ok(req.documents?.[0]?.pdfBase64?.startsWith('JVBER'));
        if (++regenerateAttempts === 1) {
          return route.fulfill({ status: 502, json: { message: 'Temporary regenerate outage' } });
        }
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [
            { type: 'text', text: 'Regenerated redox summary' },
            { type: 'done' },
          ]
            .map((e) => JSON.stringify(e))
            .join('\n') + '\n',
        });
      }

      outboundTutorRequests.push(req);
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [
          { type: 'text', text: `Tutor reply for: ${req.prompt}` },
          { type: 'done' },
        ]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n',
      });
    });

    const readWorkspace = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('scope_disposable') ?? 'null'));

    await page.goto(BASE_URL);
    await page.getByRole('combobox', { name: 'Select chat model' }).waitFor();
    const box = page.getByRole('textbox', { name: 'Message Pip' });

    await until(readWorkspace, (s) => Boolean(s?.subjects?.length === 3), 'seeded workspace');
    const initialWorkspace = await readWorkspace();

    // =========================================================================
    // REGRESSION 1 — Original Issue #49 (/tasks -> bare /agenda -> opt-out -> reload/reopen -> Physics)
    // =========================================================================
    await sendAndWaitTurn(page, box, '/tasks @සංයුක්ත ගණිතය');
    const mathsOnlyAgenda = await sendAndWaitTurn(page, box, '/agenda');
    const mathsOnlyText = await mathsOnlyAgenda.innerText();
    assert.match(mathsOnlyText, /Maths Integration Drill/);
    assert.match(mathsOnlyText, /Maths Integration Sheet/);
    assert.doesNotMatch(mathsOnlyText, /Physics Mechanics Lab/);
    assert.doesNotMatch(mathsOnlyText, /Physics Kinematics Set/);

    // Exact issue #49 wording: uses 1 existing read-only turn_intent (winning over bare echo followUp),
    // 0 tutor/write calls, and 0 workspace mutations.
    const intentsBeforeOptOut = intentCalls;
    const tutorsBeforeOptOut = outboundTutorRequests.length;
    const optOutReply = await sendAndWaitTurn(page, box, 'I am not asking about com maths anymore');
    assert.match(await optOutReply.innerText(), /Conversation scope cleared/i);
    assert.equal(intentCalls, intentsBeforeOptOut + 1);
    assert.equal(outboundTutorRequests.length, tutorsBeforeOptOut);
    assert.deepEqual(await readWorkspace(), initialWorkspace);

    // Post-clear bare /agenda shows BOTH distinct seeded Maths and Physics sessions AND deadlines
    const clearedAgenda = await sendAndWaitTurn(page, box, '/agenda');
    const clearedAgendaText = await clearedAgenda.innerText();
    assert.match(clearedAgendaText, /Maths Integration Drill/);
    assert.match(clearedAgendaText, /Physics Mechanics Lab/);
    assert.match(clearedAgendaText, /Maths Integration Sheet/);
    assert.match(clearedAgendaText, /Physics Kinematics Set/);

    // Reload AND explicitly reopen the same chat from sidebar history
    await page.reload();
    await page.getByRole('combobox', { name: 'Select chat model' }).waitFor();
    const historyList = page.locator('.pip-history-list button.pip-history-thread');
    if ((await historyList.count()) === 0) {
      await page.getByRole('button', { name: 'Toggle chat history', exact: true }).click();
    }
    await until(() => historyList.count(), (n) => n >= 2, 'reloaded chat history list');
    await historyList.nth(1).click();
    await page.getByText('I am not asking about com maths anymore', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);

    const postReloadAgenda = await sendAndWaitTurn(page, box, '/agenda');
    const postReloadAgendaText = await postReloadAgenda.innerText();
    assert.match(postReloadAgendaText, /Maths Integration Drill/);
    assert.match(postReloadAgendaText, /Physics Mechanics Lab/);
    assert.match(postReloadAgendaText, /Maths Integration Sheet/);
    assert.match(postReloadAgendaText, /Physics Kinematics Set/);

    // Explicit Physics switch using English alias -> resolves unique Sinhala-only භෞතික විද්‍යාව by stable ID
    await sendAndWaitTurn(page, box, '/tasks @Physics');
    const physOnlyAgenda = await sendAndWaitTurn(page, box, '/agenda');
    const physOnlyText = await physOnlyAgenda.innerText();
    assert.match(physOnlyText, /Physics Mechanics Lab/);
    assert.match(physOnlyText, /Physics Kinematics Set/);
    assert.doesNotMatch(physOnlyText, /Maths Integration Drill/);
    assert.doesNotMatch(physOnlyText, /Maths Integration Sheet/);
    assert.deepEqual(await readWorkspace(), initialWorkspace);

    // =========================================================================
    // REGRESSION 2 — Language-general scopeIntent routing, safety gates, offline chip,
    //                unseen multilingual/mixed variants, ambiguity, cross-chat & CP2 Retry isolation
    // =========================================================================

    // Start Chat B (stays scoped to Combined Maths so we can assert cross-chat isolation later)
    await page.getByLabel('New chat', { exact: true }).click();
    await sendAndWaitTurn(page, box, '/tasks @සංයුක්ත ගණිතය');
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();

    // Start Chat C for the full A01 + Retry snapshot sequence
    await page.getByLabel('New chat', { exact: true }).click();

    // Step A: Create an earlier saved PDF note in Chat C so we can verify its Retry snapshot later
    await page.locator('input[type=file]').setInputFiles(path.join(__dirname, 'redox.pdf'));
    await page.getByText('redox.pdf', { exact: true }).first().waitFor();
    await box.fill(notePrompt);
    await box.press('Enter');
    await until(() => saveAttempts, (n) => n === 1, 'saved PDF note');
    await page.getByRole('button', { name: 'Open note', exact: true }).waitFor();
    const workspaceWithNote = await readWorkspace();
    assert.equal(workspaceWithNote.notes.length, initialWorkspace.notes.length + 1);
    const savedNoteId = workspaceWithNote.notes.find((n) => n.title === 'රෙඩොක්ස්').id;

    // Step B: Scope Chat C to Combined Maths with a child filter (/due overdue)
    await sendAndWaitTurn(page, box, '/due @සංයුක්ත ගණිතය overdue');
    await page.getByRole('button', { name: 'Skip conversation scope for this message' }).waitFor();
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();

    // Step C: Mismatch, negated, quoted, tutorial, hypothetical, destructive, mixed, and unavailable turn_intent must NOT clear or mutate
    for (const nonMutating of [
      mismatchPrompt,
      negatedPrompt,
      quotedPrompt,
      tutorialPrompt,
      hypotheticalPrompt,
      destructivePrompt,
      mixedPrompt,
    ]) {
      await sendAndWaitTurn(page, box, nonMutating);
      await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    }
    failNextIntent = true;
    await box.fill('Clear the subject context');
    await box.press('Enter');
    await page.getByText(/Pip could not interpret this request/i).waitFor();
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    await box.fill('');
    assert.deepEqual(await readWorkspace(), workspaceWithNote);

    // Step D: Transient Skip once -> 1 unscoped turn -> Combined Maths automatically returns next turn
    await page.getByRole('button', { name: 'Skip conversation scope for this message' }).click();
    await page.getByText('Scope skipped for this message', { exact: true }).waitFor();
    const beforeSkipReqCount = outboundTutorRequests.length;
    await sendAndWaitTurn(page, box, skipTurnPrompt);
    assert.equal(outboundTutorRequests.length, beforeSkipReqCount + 1);
    assert.doesNotMatch(outboundTutorRequests.at(-1).clientContext ?? '', /Focused syllabus scope:/);
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();

    // Step E: Offline / unconfigured Clear chip preserves draft & attachment with ZERO provider calls, ZERO autosend, ZERO mutation
    geminiConfigured = false;
    await page.context().setOffline(true);
    await page.locator('input[type=file]').setInputFiles(path.join(__dirname, 'redox.pdf'));
    await page.getByText('redox.pdf', { exact: true }).first().waitFor();
    await box.fill('Draft preserved across offline chip clear');
    const callsBeforeChipClear = chatCalls;
    const articlesBeforeChipClear = await page.locator('article').count();
    await page.getByRole('button', { name: 'Clear conversation scope' }).click();
    assert.equal(await box.inputValue(), 'Draft preserved across offline chip clear');
    await page.getByText('redox.pdf', { exact: true }).first().waitFor();
    assert.equal(chatCalls, callsBeforeChipClear);
    assert.equal(await page.locator('article').count(), articlesBeforeChipClear);
    assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);
    assert.deepEqual(await readWorkspace(), workspaceWithNote);
    await box.fill('');
    await page.getByRole('button', { name: /Remove redox\.pdf/i }).click();
    geminiConfigured = true;
    await page.context().setOffline(false);

    // Step F: Switch to Physics after Clear, then verify older saved-note Retry snapshot is completely independent (0 turn_intent calls!)
    await sendAndWaitTurn(page, box, '/tasks @Physics');
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();

    await setContextPopover(page, false);
    const intentsBeforeRetry = intentCalls;
    const savedNoteArticle = page
      .locator('article')
      .filter({ has: page.getByRole('button', { name: 'Open note', exact: true }) })
      .first();
    const firstRegenReq = page.waitForRequest((r) => {
      if (!r.url().endsWith('/chat')) return false;
      const payload = r.postDataJSON();
      return payload?.prompt === notePrompt && !payload.studyGeneration;
    });
    await savedNoteArticle.getByRole('button', { name: 'Regenerate reply' }).click();
    const firstReplay = (await firstRegenReq).postDataJSON();
    assert.deepEqual(firstReplay.allowedTools, []);
    assert.equal(firstReplay.workspaceActions, false);
    assert.equal(firstReplay.history.length, 0);
    assert.ok(firstReplay.documents?.[0]?.pdfBase64?.startsWith('JVBER'));

    const retryBtn = page.getByRole('button', { name: 'Retry', exact: true });
    await retryBtn.waitFor();
    const secondRegenReq = page.waitForRequest((r) => {
      if (!r.url().endsWith('/chat')) return false;
      const payload = r.postDataJSON();
      return payload?.prompt === notePrompt && !payload.studyGeneration;
    });
    await retryBtn.click();
    const secondReplay = (await secondRegenReq).postDataJSON();
    assert.deepEqual(secondReplay.history, firstReplay.history);
    assert.deepEqual(secondReplay.documents, firstReplay.documents);
    assert.equal(intentCalls, intentsBeforeRetry);
    await savedNoteArticle.getByText('Regenerated redox summary', { exact: true }).waitFor();
    await savedNoteArticle.getByRole('button', { name: 'Open note', exact: true }).click();
    assert.equal(await page.locator('output').getAttribute('data-note'), savedNoteId);
    await page.getByText('Back to Pip').click();
    assert.deepEqual(await readWorkspace(), workspaceWithNote);

    // Step G: Exact tutor repro ("Clear the subject context") + reload persistence + unscoped /due, /progress, tutor
    await sendAndWaitTurn(page, box, '/tasks @සංයුක්ත ගණිතය');
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    const intentsBeforeExactClear = intentCalls;
    const tutorsBeforeExactClear = outboundTutorRequests.length;
    const exactClearReply = await sendAndWaitTurn(page, box, 'Clear the subject context');
    assert.match(await exactClearReply.innerText(), /Conversation scope cleared/i);
    assert.equal(intentCalls, intentsBeforeExactClear + 1);
    assert.equal(outboundTutorRequests.length, tutorsBeforeExactClear);
    assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);

    const chatCTitle = await page.locator('.pip-history-thread[aria-current="true"]').getAttribute('title');
    assert.ok(chatCTitle, 'capture the active Chat C title before reloading');
    // Reload and explicitly reopen Chat C to verify persisted Clear survives
    await page.reload();
    await page.getByRole('combobox', { name: 'Select chat model' }).waitFor();
    if ((await historyList.count()) === 0) {
      await page.getByRole('button', { name: 'Toggle chat history', exact: true }).click();
    }
    await historyList.and(page.locator('button[title=' + JSON.stringify(chatCTitle) + ']')).click();
    await setContextPopover(page, true);
    await page.getByText('Clear the subject context', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);

    // Post-clear /due, /progress (ProgressCard), and tutor are all unscoped with zero stale filters
    const postClearDue = await sendAndWaitTurn(page, box, '/due');
    const postClearDueText = await postClearDue.innerText();
    assert.match(postClearDueText, /Maths Integration Sheet/);
    assert.match(postClearDueText, /Physics Kinematics Set/);

    const postClearProgress = await sendAndWaitTurn(page, box, '/progress');
    assert.equal(await postClearProgress.getByLabel('Progress subject').inputValue(), '');

    const beforeTutorCount = outboundTutorRequests.length;
    await sendAndWaitTurn(page, box, tutorPrompt);
    assert.equal(outboundTutorRequests.length, beforeTutorCount + 1);
    assert.doesNotMatch(outboundTutorRequests.at(-1).clientContext ?? '', /Focused syllabus scope:/);

    // Step H: Unseen multilingual & mixed variants (English, Sinhala, Spanish third language, Singlish mixed)
    for (const variant of [
      unseenEnglishClear,
      unseenSinhalaDrop,
      unseenThirdLangDrop,
      unseenMixedDrop,
    ]) {
      await sendAndWaitTurn(page, box, '/tasks @සංයුක්ත ගණිතය');
      await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
      const tutorsBeforeVariant = outboundTutorRequests.length;
      const variantReply = await sendAndWaitTurn(page, box, variant);
      assert.match(await variantReply.innerText(), /Conversation scope cleared/i);
      assert.equal(outboundTutorRequests.length, tutorsBeforeVariant);
      assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);
    }

    // Step I: Explicit Physics switch via English alias + archive Physics -> immutable Clear boundary prevents resurrecting Combined Maths
    await sendAndWaitTurn(page, box, '/due @Physics');
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    await page.evaluate(() => window.__scopeFixture?.setPhysicsArchived(true));
    assert.equal(await page.getByRole('button', { name: 'Clear conversation scope' }).count(), 0);
    await page.evaluate(() => window.__scopeFixture?.setPhysicsArchived(false));
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();

    // Step J: Ambiguous subject (duplicate Physics) fails closed on BOTH inline @Physics and drop_subject (asks once, 0 tutor/write calls)
    await page.evaluate(() => window.__scopeFixture?.setDuplicatePhysics(true));
    const tutorsBeforeAmbiguous = outboundTutorRequests.length;
    const callsBeforeInlineAmbiguous = chatCalls;
    await box.fill('Check @Physics deadlines');
    await page.getByText(/Pick subject for @Physics/i).waitFor();
    await box.press('Enter');
    await page.getByText(/Multiple subjects match/i).waitFor();
    assert.equal(chatCalls, callsBeforeInlineAmbiguous);
    await box.fill('');

    const intentsBeforeSpokenAmbiguous = intentCalls;
    await box.fill(mismatchPrompt);
    await box.press('Enter');
    await until(() => intentCalls, (count) => count === intentsBeforeSpokenAmbiguous + 1, 'one ambiguous spoken classification');
    await page.getByText(/Multiple subjects match/i).waitFor();
    assert.equal(outboundTutorRequests.length, tutorsBeforeAmbiguous);
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    await box.fill('');
    await page.evaluate(() => window.__scopeFixture?.setDuplicatePhysics(false));

    // Step K: Other conversation (Chat B) remains unaffected (still Combined Maths only)
    if ((await historyList.count()) === 0) {
      await page.getByRole('button', { name: 'Toggle chat history', exact: true }).click();
    }
    await historyList.filter({ has: page.getByText('1 turn', { exact: true }) }).first().click();
    await setContextPopover(page, true);
    await page.getByRole('button', { name: 'Clear conversation scope' }).waitFor();
    const chatBAgenda = await sendAndWaitTurn(page, box, '/agenda');
    const chatBAgendaText = await chatBAgenda.innerText();
    assert.match(chatBAgendaText, /Maths Integration Drill/);
    assert.match(chatBAgendaText, /Maths Integration Sheet/);
    assert.doesNotMatch(chatBAgendaText, /Physics Mechanics Lab/);
    assert.doesNotMatch(chatBAgendaText, /Physics Kinematics Set/);
    // The archive/restore test fixture writes reserialize the same focus timer with a later timestamp.
    // Compare all durable state including the timer itself, excluding only this clock stamp.
    const actual = await readWorkspace();
    assert.ok(actual.focusClock.at >= workspaceWithNote.focusClock.at);
    assert.deepEqual({ ...actual, focusClock: { ...actual.focusClock, at: workspaceWithNote.focusClock.at } }, workspaceWithNote);

    console.log('PASS: A01 / issue #49 language-general routing, gates, offline chip, ambiguity, cross-chat & CP2 Retry isolation succeeded.');
  } finally {
    await browser.close();
  }
}

if (require.main === module) main().catch((e) => {
  console.error(e.stack ?? e.message);
  process.exitCode = 1;
});
module.exports = {runReadCommandAcceptance};
