// PIP_DRIVER points to a test-only Playwright installation outside the app.
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: pause } = require('node:timers/promises');

async function until(read, predicate, label) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const result = await read();
    if (predicate(result)) return result;
    await pause(250);
  }
  throw Error('Timed out waiting for ' + label);
}

async function main() {
  const native = Boolean(process.env.PIP_NATIVE_DB);
  const browser = native ? await chromium.connectOverCDP('http://127.0.0.1:9222') :
    await chromium.launch({executablePath:process.env.PIP_CHROMIUM, args:['--no-sandbox']});
  try {
    const page = native ? browser.contexts()[0].pages()[0] : await browser.newPage();
    page.setDefaultTimeout(120000);
    const simulatorPrompt = 'Show a mass simulator';
    const simulator = {
      title: 'Mass simulator',
      controls: [{ id:'m', type:'stepper', label:'Mass', default:2, min:0, max:20, step:1 }],
      readouts: [{ label:'Double mass', expr:'2*m' }],
      visual: { type:'svg', template:'<svg viewBox="0 0 100 80"><style>.disc {fill: #168aad}</style><circle class="disc" cx="50" cy="40" r="{{m + 4}}"/></svg>' },
    };
    const notePrompt = 'Save a Sinhala note from the attached PDF in Chemistry Unit 1. Explain oxidation and reduction in Sinhala.';
    const futureTurnPrompt = 'Follow-up question AFTER_SAVED_NOTE_SENTINEL';
    const futureTurnReply = 'Follow-up answer AFTER_SAVED_NOTE_REPLY';
    const afterCancelReply = 'Acknowledged after cancellation';
    const explanationPrompt = 'ඔක්සිකරණ අංකය කියන්නේ මොකක්ද?';
    const explanation = 'ඔක්සිකරණ අංකය යනු පරමාණුවකට පවරන ආරෝපණ අගයකි.';
    const saveReplyPrompt = 'මේ explanation එක “PIP QA – Sinhala” කියලා Chemistry එකේ note එකක් විදිහට save කරන්න. Tag it under the correct chapter.';
    const chapterReply = 'Chemistry Chemical Calculations';
    const graphPrompt = 'Show an interactive velocity–time graph for an object speeding up from 0 to 8 m/s in 4 seconds. Let me adjust the final speed and show the displacement.';
    const invalidGraphPrompt = 'Show a graph that the test provider cannot generate.';
    const badGraph = '<svg></svg><input type="range"><script>window.pipScriptRan = true;</script>';
    const velocityGraph = {
      title:'Velocity–time graph',
      controls:[{id:'v',type:'slider',label:'Final speed',min:0,max:12,step:1,default:8,unit:'m/s'}],
      readouts:[{label:'Displacement',expr:'2*v',unit:'m'}],
      visual:{type:'plot',xLabel:'Time',yLabel:'Velocity',xMin:0,xMax:4,yMin:0,yMax:12,
        curves:[{label:'Velocity',expr:'v*x/4'}],marker:{xExpr:'4',yExpr:'v'}},
    };
    let graphRepairs = 0;
    const contextOffPrompt = 'What is oxidation?';
    let contextOffCalls = 0;
    let starterRequests = 0;
    const starterTitle = 'Analyze my week and priorities';
    const starterPrompt = 'Analyze my workload, upcoming exams, and due tasks, and give me a focused study plan.';
    let starterPromptCalls = 0;
    let attempts = 0;
    let chatCalls = 0;
    let intentCalls = 0;
    let regenerateAttempts = 0;
    if (!native) {
      await page.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4173'
        ? route.fallback() : route.abort('blockedbyclient'));
      await page.route('**/api/study-assistant/status', route => route.fulfill({json:{geminiConfigured:true}}));
      await page.route('**/api/study-assistant/chat', route => {
        const req = route.request().postDataJSON();
        chatCalls++;
        if (req.prompt.startsWith('Generate 2 or 3 concise, single-line starter action buttons')) {
          starterRequests++;
          return route.fulfill({contentType:'application/x-ndjson',body:[
            {type:'text',text:JSON.stringify([{title:starterTitle,prompt:starterPrompt,kind:'chat'}])},
            {type:'done'},
          ].map(e=>JSON.stringify(e)).join('\n')+'\n'});
        }
        if (req.prompt === starterPrompt) starterPromptCalls++;
        if (req.prompt === contextOffPrompt) {
          contextOffCalls++;
          assert.equal(req.studyGeneration, undefined);
          assert.deepEqual(req.allowedTools, []);
          assert.equal(req.context, '');
        }
        let events = [{type:'text',text:'Redox review'}];
        if (req.studyGeneration === 'turn_intent') {
          intentCalls++;
          const tool = req.prompt.startsWith('Schedule a Chemistry event') ? 'create_event'
            : req.prompt.startsWith('Save a Sinhala note') || req.prompt === saveReplyPrompt ? 'create_note' : undefined;
          events = [{type:'text',text:JSON.stringify({
            routingText: req.prompt === saveReplyPrompt ? 'Save this explanation to a note in Chemistry under the correct chapter' : req.prompt,
            explicitWrite:Boolean(tool), tool, detailed:false, reminder:'none',
            ...(req.prompt === saveReplyPrompt ? {savePreviousReply:{title:'PIP QA – Sinhala'}} : {}),
            ...(req.prompt === chapterReply ? {noteClarification:'destination'} : {}),
            ...(req.prompt === 'Never mind' ? {noteClarification:'cancel'} : {}),
          })}];
          return route.fulfill({contentType:'application/x-ndjson',
            body:[...events,{type:'done'}].map(e=>JSON.stringify(e)).join('\n')+'\n'});
        }
        if (req.prompt === graphPrompt || req.prompt === invalidGraphPrompt) {
          const repairing = req.clientContext?.includes('Regenerate the requested interactive explanation');
          if (repairing) {
            graphRepairs++;
            assert.deepEqual(req.allowedTools, []);
            assert.equal(req.workspaceActions, false);
          }
          events = [{type:'text',text:repairing && req.prompt === graphPrompt
            ? '```pip-interactive\n' + JSON.stringify(velocityGraph) + '\n```' : badGraph}];
        }
        if (req.prompt === 'Okay') events = [{type:'text',text:afterCancelReply}];
        if (req.prompt === explanationPrompt) events = [{type:'text',text:explanation}];
        if (req.prompt === futureTurnPrompt) events = [{type:'text',text:futureTurnReply}];
        assert.ok(!req.prompt.startsWith(saveReplyPrompt), 'Saving the exact earlier reply should not ask Gemini to rewrite it');
        if (req.prompt === simulatorPrompt) {
          events = [{type:'text',text:'```pip-interactive\n' + JSON.stringify(simulator) + '\n```'}];
        }
        if (req.prompt === notePrompt && !req.workspaceActions) {
          assert.deepEqual(req.allowedTools, []);
          assert.equal(req.workspaceActions, false);
          assert.ok(req.documents?.[0]?.pdfBase64?.startsWith('JVBER'));
          if (++regenerateAttempts <= 2) {
            return route.fulfill({status:502,json:{message:`Temporary regenerate outage #${regenerateAttempts}`}});
          }
          events = [
            {type:'action',action:'create_note',arguments:{title:'Duplicate fake note',content:'Should never save',subjectId:'chem'}},
            {type:'action',action:'create_event',arguments:{title:'Forced fake event',date:'2027-01-12',startHour:10,durationHours:1}},
            {type:'text',text:'Redox review\n\n' + '```pip-edit\n' +
              JSON.stringify({action:'create_event',title:'Untrusted text action',date:'2027-01-11',startHour:9,durationHours:1}) + '\n```'},
          ];
        }
        if (req.allowedTools?.includes('create_event')) events = [{type:'action',action:'create_event',arguments:{title:'Sample lesson',date:'2027-01-10',startHour:9,durationHours:1,subjectId:'chem'}}];
        if (req.prompt === notePrompt && req.workspaceActions) {
          assert.deepEqual(req.allowedTools,['create_note']);
          if (++attempts === 1) return route.fulfill({status:502,json:{message:'Test provider outage'}});
          assert.ok(req.documents[0].pdfBase64.startsWith('JVBER'));
          events = [{type:'action',action:'create_event',arguments:{title:'Wrong event',date:'2027-01-11',startHour:12,durationHours:1}},
            {type:'action',action:'create_note',arguments:{title:'රෙඩොක්ස්',content:'ඔක්සිකරණයේදී ඉලෙක්ට්‍රෝන ඉවත් වේ.',subjectId:'wrong'}}];
        }
        return route.fulfill({contentType:'application/x-ndjson',body:[...events,{type:'done'}].map(e=>JSON.stringify(e)).join('\n')+'\n'});
      });
      await page.goto('http://127.0.0.1:4173/tests/pip/');
    }
    function read() {
      if (!native) return page.evaluate(() => JSON.parse(localStorage.getItem('disposable') ?? 'null'));
      const db = new DatabaseSync(process.env.PIP_NATIVE_DB,{readOnly:true});
      try { return JSON.parse(db.prepare("SELECT data FROM documents WHERE name='workspace'").get()?.data ?? 'null'); }
      finally { db.close(); }
    }
    const box = page.getByRole('textbox',{name:'Message Pip'});
    await page.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    await box.fill('Schedule a Chemistry event named Sample lesson on January 10 2027 at 09:00 for one hour.');
    await box.press('Enter');
    const approve = page.getByRole('button',{name:'Approve Selected (1)',exact:true});
    await approve.waitFor();
    assert.equal((await read())?.sessions?.length ?? 0, 0);
    if (!native) {
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
      await approve.waitFor({state:'detached'});
      assert.equal((await read())?.sessions?.length ?? 0, 0);
      await box.fill('Schedule a Chemistry event named Sample lesson on January 10 2027 at 09:00 for one hour.');
      await box.press('Enter');
      await approve.waitFor();
      await page.evaluate(() => sessionStorage.setItem('failSave','yes'));
      await approve.click();
      const retry = page.getByRole('button',{name:'Retry saving',exact:true});
      await retry.waitFor();
      assert.equal((await read())?.sessions?.length ?? 0, 0);
      assert.equal(await page.getByRole('button',{name:'Open event'}).count(),0);
      assert.equal(await page.getByText(/Scheduled “Sample lesson”/).count(),0);
      await page.evaluate(() => sessionStorage.removeItem('failSave'));
      await retry.click();
    } else await approve.click();
    await page.getByRole('button',{name:'Open event',exact:true}).waitFor();
    const scheduled = await until(read, s=>s?.sessions?.length === 1,'durable event');
    assert.deepEqual(['title','date','startHour','durationHours','subjectId'].map(k=>scheduled.sessions[0][k]),
      ['Sample lesson','2027-01-10',9,1,'chem']);
    await page.locator('input[type=file]').setInputFiles(path.join(__dirname,'redox.pdf'));
    await page.getByText('redox.pdf',{exact:true}).first().waitFor({state:'attached'});
    await box.fill(notePrompt);
    await box.press('Enter');
    if (!native) {
      await page.evaluate(() => sessionStorage.setItem('failSave', 'yes'));
      await page.getByRole('button',{name:'Retry',exact:true}).click();
      const retrySave = page.getByRole('button',{name:'Retry saving',exact:true});
      await retrySave.waitFor();
      assert.equal((await read()).notes.length, 0);
      assert.equal(await page.getByRole('button',{name:'Open note',exact:true}).count(), 0);
      await page.evaluate(() => sessionStorage.removeItem('failSave'));
      await retrySave.click();
    }
    const saved = await until(read,s=>s?.notes?.length === 1,'durable note');
    assert.deepEqual(saved.sessions,scheduled.sessions);
    const note = saved.notes[0];
    assert.equal(note.subjectId,'chem');
    assert.deepEqual(note.syllabusLinks.unitIds,['redox']);
    assert.match(note.content,/[\u0D80-\u0DFF]/u);
    await page.getByRole('button',{name:'Open note',exact:true}).click();
    assert.equal(await page.locator('output').getAttribute('data-note'), note.id);
    const beforeRegen = await read();
    if (!native) {
      assert.equal(attempts, 2);
      await page.getByText('Back to Pip').click();
      // Add a later conversation turn with a sentinel before regenerating the earlier saved PDF reply.
      await box.fill(futureTurnPrompt);
      await box.press('Enter');
      await page.getByText(futureTurnReply,{exact:true}).waitFor();

      const savedNoteArticle = page.locator('article').filter({has: page.getByRole('button',{name:'Open note',exact:true})}).first();
      const intentBeforeRegen = intentCalls;
      const firstRegenRequest = page.waitForRequest(r => {
        if (!r.url().endsWith('/chat')) return false;
        const payload = r.postDataJSON();
        return payload?.prompt === notePrompt && !payload.studyGeneration;
      });
      await savedNoteArticle.getByRole('button',{name:'Regenerate reply'}).click();
      const firstReplay = (await firstRegenRequest).postDataJSON();
      assert.deepEqual(firstReplay.allowedTools, []);
      assert.equal(firstReplay.workspaceActions, false);
      assert.deepEqual(firstReplay.history, [], 'A04 replay must not send unrelated history');
      assert.equal(JSON.stringify(firstReplay.history).includes('AFTER_SAVED_NOTE'), false);
      assert.ok(firstReplay.documents[0].pdfBase64.startsWith('JVBER'));
      assert.match(firstReplay.clientContext ?? '', /Follow any explicit response-language request/);
      assert.equal(intentCalls, intentBeforeRegen);

      // First Retry hits a second mocked 502 and must preserve the isolated request.
      const retryRegen1 = page.getByRole('button',{name:'Retry',exact:true});
      await retryRegen1.waitFor();
      assert.equal(await page.getByRole('button',{name:'Open note',exact:true}).count(), 1);
      assert.deepEqual(await read(), beforeRegen);

      const secondRegenRequest = page.waitForRequest(r => {
        if (!r.url().endsWith('/chat')) return false;
        const payload = r.postDataJSON();
        return payload?.prompt === notePrompt && !payload.studyGeneration;
      });
      await retryRegen1.click();
      const secondReplay = (await secondRegenRequest).postDataJSON();
      assert.deepEqual(secondReplay.allowedTools, []);
      assert.equal(secondReplay.workspaceActions, false);
      assert.deepEqual(secondReplay.history, firstReplay.history);
      assert.equal(JSON.stringify(secondReplay.history).includes('AFTER_SAVED_NOTE'), false);
      assert.deepEqual(secondReplay.documents, firstReplay.documents);
      assert.equal(secondReplay.context, firstReplay.context);
      assert.equal(secondReplay.clientContext, firstReplay.clientContext);
      assert.equal(intentCalls, intentBeforeRegen);

      // Second Retry ignores fake writes while preserving the verified receipt and state.
      const retryRegen2 = page.getByRole('button',{name:'Retry',exact:true});
      await retryRegen2.waitFor();
      assert.equal(await page.getByRole('button',{name:'Open note',exact:true}).count(), 1);
      assert.deepEqual(await read(), beforeRegen);

      const thirdRegenRequest = page.waitForRequest(r => {
        if (!r.url().endsWith('/chat')) return false;
        const payload = r.postDataJSON();
        return payload?.prompt === notePrompt && !payload.studyGeneration;
      });
      await retryRegen2.click();
      const replay = (await thirdRegenRequest).postDataJSON();
      assert.deepEqual(replay.allowedTools, []);
      assert.equal(replay.workspaceActions, false);
      assert.deepEqual(replay.history, firstReplay.history);
      assert.equal(JSON.stringify(replay.history).includes('AFTER_SAVED_NOTE'), false);
      assert.deepEqual(replay.documents, firstReplay.documents);
      assert.equal(replay.context, firstReplay.context);
      assert.equal(replay.clientContext, firstReplay.clientContext);
      assert.equal(intentCalls, intentBeforeRegen);

      await savedNoteArticle.getByText('Redox review',{exact:true}).waitFor();
      await page.getByText(futureTurnReply,{exact:true}).waitFor();
      assert.equal(await page.getByText('Untrusted text action').count(), 0);
      assert.deepEqual(await read(), beforeRegen);
      await savedNoteArticle.getByRole('button',{name:'Open note',exact:true}).click();
      assert.equal(await page.locator('output').getAttribute('data-note'), note.id);
      await page.getByText('Back to Pip').click();
    }
    await page.reload();
    const reopened = await read();
    assert.deepEqual(reopened, beforeRegen);
    assert.deepEqual(reopened.sessions, scheduled.sessions);
    if (!native) {
      if (!await page.getByLabel('Chat history',{exact:true}).isVisible()) {
        await page.getByRole('button',{name:'Toggle chat history',exact:true}).click();
      }
      await page.getByRole('button',{name:/Schedule a Chemistry event/}).first().click();
      const savedNoteArticleReloaded = page.locator('article').filter({has: page.getByRole('button',{name:'Open note',exact:true})}).first();
      const callsBeforeReloadRegen = chatCalls;
      const intentBeforeReloadRegen = intentCalls;
      await savedNoteArticleReloaded.getByRole('button',{name:'Regenerate reply'}).click();
      await page.getByText('Reattach the exact original PDF file(s) in the same order to continue this note request.',{exact:true}).waitFor();
      assert.equal(chatCalls, callsBeforeReloadRegen);
      assert.equal(intentCalls, intentBeforeReloadRegen);
      assert.deepEqual(await read(), beforeRegen);
      await savedNoteArticleReloaded.getByRole('button',{name:'Open note',exact:true}).click();
      assert.equal(await page.locator('output').getAttribute('data-note'), note.id);
      await page.getByText('Back to Pip').click();
      await box.fill('Save a Sinhala note');
      await box.press('Enter');
      await page.getByText('Which subject should I save the note in?', {exact:true}).waitFor();
      assert.deepEqual((await read()).sessions, scheduled.sessions);
      assert.equal((await read()).notes.length, 1);

      await box.fill('Never mind');
      await box.press('Enter');
      await page.getByText('Note request cancelled.', {exact:true}).waitFor();
      await box.fill('Okay');
      await box.press('Enter');
      // Wait for this turn, not an existing Redox message from earlier in the chat.
      await page.getByText(afterCancelReply, {exact:true}).waitFor();

      await box.fill(explanationPrompt);
      await box.press('Enter');
      await page.getByText(explanation,{exact:true}).last().waitFor();
      await page.getByRole('button',{name:'Regenerate reply'}).last().waitFor();
      await box.fill(saveReplyPrompt);
      await box.press('Enter');
      await page.getByText('Which chapter in Chemistry should hold this note?',{exact:true}).waitFor();
      await page.evaluate(() => sessionStorage.setItem('failSave', 'yes'));
      await box.fill(chapterReply);
      await box.press('Enter');
      await approve.waitFor();
      assert.equal((await read()).notes.length, 1);
      await approve.click();
      const retryChapterSave = page.getByRole('button',{name:'Retry saving',exact:true});
      await retryChapterSave.waitFor();
      assert.equal((await read()).notes.length, 1);
      assert.equal(await page.getByRole('button',{name:'Open note',exact:true}).count(), 1);
      await page.evaluate(() => sessionStorage.removeItem('failSave'));
      await retryChapterSave.click();
      const chapterSaved = await until(read,s=>s?.notes?.length === 2,'durable chapter note');
      const chapterNote = chapterSaved.notes.find(n=>n.title === 'PIP QA – Sinhala');
      assert.deepEqual(chapterNote.syllabusLinks.chapterIds,['calculations']);
      assert.equal(chapterNote.content, explanation);
      assert.deepEqual(chapterSaved.sessions,scheduled.sessions);
      await page.getByRole('button',{name:'Open note',exact:true}).last().click();
      assert.equal(await page.locator('output').getAttribute('data-note'),chapterNote.id);
      await page.getByText('Back to Pip').click();

      await box.fill(simulatorPrompt);
      await box.press('Enter');
      const widget = page.getByRole('region', { name:'Mass simulator' });
      const stepper = widget.getByRole('spinbutton', { name:'Mass' });
      await stepper.press('Shift+ArrowUp');
      await widget.locator('circle[r="16"][fill="#168aad"]').waitFor();
      await box.fill('A draft that re-renders the chat');
      assert.equal(await stepper.inputValue(), '12');
      await stepper.press('ArrowDown');
      await widget.locator('circle[r="15"]').waitFor();
      assert.equal(await stepper.evaluate(input => input === document.activeElement), true);
      await box.fill(graphPrompt);
      await box.press('Enter');
      const velocityWidget = page.getByRole('region',{name:'Velocity–time graph'});
      await velocityWidget.waitFor({timeout:15000});
      const displacement = velocityWidget.getByText('Displacement',{exact:true}).locator('..');
      const readout = displacement.locator('div').last();
      assert.match(await readout.textContent(), /^16\s*m$/);
      const plot = velocityWidget.getByRole('img',{name:'Velocity vs Time interactive graph'});
      const priorPlot = await plot.innerHTML();
      await velocityWidget.getByRole('slider',{name:'Final speed'}).fill('10');
      await until(() => readout.textContent(), text => /^20\s*m$/.test(text), 'updated displacement');
      assert.notEqual(await plot.innerHTML(), priorPlot);
      assert.equal(await page.evaluate(() => window.pipScriptRan), undefined);
      await velocityWidget.getByRole('button',{name:'Open in side Visual Window'}).click();
      const sideWindow = page.getByRole('complementary',{name:'Visual window'});
      const sideSlider = sideWindow.getByRole('slider',{name:'Final speed'});
      assert.equal(await sideSlider.inputValue(), '10');
      await sideSlider.fill('9');
      await sideWindow.getByRole('button',{name:'Close visual window'}).click();
      assert.equal(await velocityWidget.getByRole('slider',{name:'Final speed'}).inputValue(), '9');

      await box.fill(invalidGraphPrompt);
      await box.press('Enter');
      await page.getByText('I couldn’t generate a working interactive diagram. Use Regenerate reply to try again.',{exact:true}).waitFor();
      assert.equal(graphRepairs, 2);
      assert.equal(await page.evaluate(() => window.pipScriptRan), undefined);

      await page.getByRole('button', { name: 'Chat options', exact: true }).click();
      await page.getByRole('button', { name: 'Workspace access', exact: true }).click();
      await page.keyboard.press('Escape');
      await box.fill(contextOffPrompt);
      await box.press('Enter');
      await until(() => contextOffCalls, count => count === 1, 'context-off reply request');
      await page.getByText('Redox review', {exact:true}).last().waitFor();
      assert.equal(contextOffCalls, 1);
      const previousStarterRequests = starterRequests;
      await page.getByRole('button',{name:'New chat',exact:true}).click();
      await page.getByRole('button',{name:/Study a document/}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Refresh',exact:true}).count(), 0);
      assert.equal(starterRequests, previousStarterRequests);
      await page.getByRole('button', { name: 'Chat options', exact: true }).click();
      await page.getByRole('button', { name: 'Workspace access', exact: true }).click();
      await page.keyboard.press('Escape');
      const starter = page.getByRole('button',{name:"Plan my week",exact:true});
      await starter.waitFor();
      assert.equal(previousStarterRequests, 0);
      assert.equal(starterRequests, 0, 'Starters must be local');
      const workspaceBeforeStarter = await read();
      await starter.click();
      assert.equal(await box.inputValue(), starterPrompt);
      assert.equal(starterPromptCalls, 0);
      assert.deepEqual(await read(), workspaceBeforeStarter);
      console.log('PASS: the interactive stepper keeps its value through chat renders and supports keyboard controls.');
    }
    console.log('PASS: single Sinhala note, verified subject/unit and exact-item link, unchanged calendar after reopen.');
    if (!native) await require('./scopeAcceptance.cjs').runReadCommandAcceptance(browser);
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e.stack ?? e.message);process.exitCode=1;});
