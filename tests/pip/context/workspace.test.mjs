import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountPip,send,waitForPip} from './mount.mjs';
import {defined,originalR7} from '../../../.studyflow-preview/src/assistant/intelligence/practice/textbook.mjs';

const makeSeed=passage=>({
  subjects:[{id:'chem',name:'Chemistry',code:'CHEM',chapters:[{id:'ch',title:'Rates',topics:[{id:'topic',title:'Rates'}]}],units:[],color:'#050505'},
    {id:'phys',name:'Physics',code:'PHYS',chapters:[],units:[],color:'#363636'}],
  tasks:['chem','phys'].map((subjectId,i)=>({subjectId,id:'t'+i,title:'Revision',dueDate:'2027-01-0'+(i+1),priority:'medium',status:'todo',subtasks:[],estimatedMinutes:20})),
  notes:[{id:'lab',title:'Rates textbook',subjectId:'chem',tags:[],updatedAt:'r7',content:'',
    pdf:{pages:[{text:'EXCLUDED'},{text:''},{text:'Introduction'},{text:passage,printedLabel:'3'}]}}],
  preferences:{name:'Synthetic',pipMemoryEnabled:true,pipPrivacy:{confirmBeforeSend:true}},
  decks:[{id:'deck',title:'Chem cards',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}],
  sessions:[],goals:[],flashcards:[],exams:[],quizzes:[],
  focusHistory:[{id:'existing',subjectId:'chem',taskTitle:'Earlier practice',completedAt:'2026-10-03T12:00:00Z',durationMinutes:60}],
});

for (const [passage, request, keep, minutes] of [
  [defined,'Draft two cards and a 25-minute practice review',1,25],
  [originalR7,'Make two cards and find a 30-minute slot after my lesson.',0,30],
]) test(`A01–05 / X03 composer to cited practice, card ${keep+1}, ${minutes} minutes, restart, verified undo`,{
  skip:!process.env.PIP_DRIVER||!process.env.PIP_CHROMIUM,
},async()=>{
  const seed=makeSeed(passage);
  const {chromium}=await import(process.env.PIP_DRIVER+'/index.mjs');
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  const page=await browser.newPage({timezoneId:'Asia/Colombo',viewport:{width:900,height:850}});
  const errors=[];
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,600));});
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.stack);});
  page.setDefaultTimeout(9000);
  const panel=page.locator('dialog.pip-workspace[open]');
  const batch=page.locator('dialog.pip-review[open]:not(.pip-workspace)');
  const btn=(el,name)=>el.getByRole('button',{name,exact:true});
  const done=()=>btn(panel,'Done').click();
  const open=()=>btn(page,'Context').first().click();
  const clickText=async s=>panel.getByText(s,{exact:true}).first().click();
  const answer=async re=>panel.locator('.pip-local-answer').filter({hasText:re}).waitFor();
  const apply=async()=>{
    await btn(batch,'Apply selected').click();
    await answer(/Verified from saved records/);
    await done();
  };
  const select=async()=>panel.getByLabel('Current subject').selectOption('chem');
  try {
    await mountPip(page,seed,{extraImports:"import {WorkspaceContext} from './assistant/intelligence/memory/WorkspaceContext';",extraUi:'<WorkspaceContext/>'});
    const now = Date.now();
    await page.clock.setFixedTime(new Date('2026-12-31T18:29:59Z'));
    await send(page,'When is Chemistry Revision due?');
    await answer(/2027-01-01.*tomorrow/i);
    await done();
    await page.clock.setFixedTime(new Date('2026-12-31T18:30:00Z'));
    await send(page,'When is it due?');
    await answer(/2027-01-01.*today/i);
    await done();
    await page.clock.setFixedTime(new Date(now));
    await send(page,'When is Revision due?');
    await answer(/Chemistry.*2027-01-01/);
    await answer(/Physics.*2027-01-02/);
    await done();
    await send(page,'Physics');
    await answer(/2027-01-02/);
    await done();
    await send(page,'When is it due?');
    await answer(/2027-01-02/);
    await done();
    await send(page,'Move task "Revision" to 2027-01-09');
    await answer(/Physics/);
    await done();
    await send(page,'Chemistry');
    assert.match(await batch.innerText(),/2027-01-09/);
    await btn(batch,'Cancel').click();
    assert.deepEqual(await page.evaluate(()=>app.tasks.map(t=>t.dueDate)),['2027-01-01','2027-01-02']);
    await open();
    await select();
    await clickText('Subject preferences and resume points');
    await panel.getByLabel('Saved language').selectOption('si');
    await btn(panel,'Review language').click();
    await btn(batch,'Cancel').click();
    assert.equal(await page.evaluate(()=>window.app.preferences.pipScopedMemory),undefined);
    await open();
    await clickText('Subject preferences and resume points');
    await panel.getByLabel('Saved language').selectOption('si');
    await btn(panel,'Review language').click();
    await apply();

    async function preview(prompt,language) {
      await send(page,prompt);
      await page.waitForFunction(()=>!assistant.busy);
      const body=await page.evaluate(()=>requests.at(-1).context);
      if (language) assert.match(body,language);
      else assert.doesNotMatch(body,/Sinhala/);
      assert.doesNotMatch(body,/PRIVATE_CUE/);
      await page.evaluate(()=>{requests.length=0;});
    }
    await preview('Describe the reaction mechanism',/Sinhala/);
    await preview('Reply in English about concentration',/English/);
    await open();
    await panel.getByLabel('Current subject').selectOption('phys');
    await done();
    await preview('Describe the experiment');
    await open();
    await select();
    await panel.getByLabel('Language for this chat').selectOption('singlish');
    await panel.getByLabel('Card destination').selectOption('topic');
    await clickText('Review and pin pages');
    await panel.getByLabel('Open a source').selectOption('lab');
    await panel.getByRole('checkbox',{name:/printed 3/}).check();
    await done();
    await preview('Describe the reaction mechanism',/Singlish/);
    await send(page,'Quote the 2 cards on this page');
    await answer(/printed 3.*231/);
    assert.ok((await panel.locator('.pip-local-answer').innerText()).includes(passage));
    await done();
    if (passage===originalR7) {
      for (const prompt of ['Is 0.15 the rate?','ප්‍රතික්‍රියා ශීඝ්‍රතාව 0.15 ද?','Rate eka 0.15 neda?']) {
        await send(page,prompt);
        await answer(/Study Tools/);
        assert.doesNotMatch(await panel.locator('.pip-local-answer').innerText(),/0\.075|Score/);
        await done();
      }
    }
    await send(page,'Give me a hint');
    await answer(/coefficient/);
    await done();
    await send(page,'Show the worked solution');
    await answer(/0\.075/);
    await done();
    await open();
    await clickText('Available review window');
    const date=new Date(Date.now()+172800000).toISOString().slice(0,10);
    await panel.getByLabel('Review date').fill(date);
    await panel.getByLabel('Available from').fill('09:00');
    await panel.getByLabel('Available until').fill('11:00');
    await btn(panel,'Use this window').click();
    await done();
    await send(page,request);
    await batch.waitFor();
    await page.evaluate(()=>assistant.evidence.change({...assistant.evidence.review,pins:[]}));
    await batch.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[app.flashcards.length,app.savedSessions.length]),[0,0]);
    await clickText('Review and pin pages');
    await panel.getByRole('checkbox',{name:/printed 3/}).check();
    await done();
    await send(page,request);
    await batch.getByRole('checkbox').nth(1-keep).uncheck();
    assert.equal(await batch.getByRole('checkbox').count(),3);
    await apply();
    const snapshot=()=>page.evaluate(()=>({
      cards:app.flashcards.length,blocks:app.savedSessions.length,focus:app.focusHistory,
      minutes:app.savedSessions[0]?.durationHours*60,tasks:app.tasks.length,
      receipts:Object.keys(disk.workspace.data.pipWriteReceipts??{}).length,
      items:Object.values(disk.workspace.data.pipWriteReceipts??{}).map(r=>r.batch.items.length).sort(),
      requests:requests.length,
    }));
    const saved=await snapshot();
    assert.deepEqual([saved.cards,saved.blocks,saved.receipts,saved.requests],[1,1,2,0]);
    assert.deepEqual(saved.items,[1,2]);
    assert.equal(saved.minutes,minutes);
    assert.equal(saved.tasks,seed.tasks.length);
    assert.equal(await page.evaluate(()=>app.flashcards[0].front),
      ['Which reaction and volume condition are given?','How does [A] change during the measurement?'][keep]);
    assert.equal(saved.focus[0].durationMinutes,60);
    await page.evaluate(()=>window.host.flush());
    await page.reload();
    await waitForPip(page);
    assert.deepEqual(await snapshot(),saved);
    await open();
    await select();
    await clickText('Subject preferences and resume points');
    await panel.getByText('Sinhala',{exact:true}).filter({visible:true}).first().waitFor();
    await btn(panel,'Check last save').click();
    await answer(/Verified from saved records/);
    // Capture the review's validation ticks, as if a callback was already
    // queued when the receipt replaced the review. Keep normal timers running.
    await page.evaluate(()=>{
      const schedule=window.setInterval;
      window.queuedChecks=[];
      window.setInterval=(fn,ms,...args)=>{
        if(ms===500) window.queuedChecks.push(()=>fn(...args));
        return schedule.call(window,fn,ms,...args);
      };
      window.restoreSchedule=()=>{window.setInterval=schedule};
    });
    await panel.getByRole('button',{name:/Review undo/}).click();
    await batch.waitFor();
    await page.waitForFunction(()=>window.queuedChecks.length>=2);
    await page.evaluate(()=>window.restoreSchedule());
    await btn(batch,'Apply selected').click();
    await answer(/Verified from saved records/);
    const durable=()=>page.evaluate(async()=>{
      const data=(window.storageRequest ? await window.storageRequest({document:'workspace'}) : disk.workspace).data;
      return [data.flashcards.length,data.sessions.length,Object.keys(data.pipWriteReceipts).length];
    });
    assert.deepEqual(await durable(),[1,0,3]);
    await page.evaluate(async()=>{
      for(const check of window.queuedChecks) check();
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    });
    assert.deepEqual(await durable(),[1,0,3]);
    assert.match(await panel.locator('.pip-local-answer').innerText(),/Verified from saved records/);
    await done();
    const undone=await snapshot();
    assert.deepEqual([undone.cards,undone.blocks,undone.receipts,undone.requests],[1,0,3,0]);
    assert.deepEqual(undone.focus,saved.focus);
    await send(page,'/context');
    await clickText('Review and pin pages');
    await panel.getByLabel('Open a source').selectOption('lab');
    await panel.getByRole('checkbox',{name:/printed 3/}).check();
    await clickText('Subject preferences and resume points');
    await panel.getByLabel('Resume cue').fill('PRIVATE_CUE');
    await panel.getByLabel('Expires locally').fill('2028-01-01T09:00');
    await btn(panel,'Review resume point · page 4').click();
    assert.match(await batch.innerText(),/revision r7.*expires/);
    await apply();
    await page.evaluate(()=>window.host.flush());
    await page.reload();
    await waitForPip(page);
    await open();
    await select();
    await clickText('Subject preferences and resume points');
    await btn(panel,'Resume').click();
    const evidence=page.getByRole('dialog',{name:'Review evidence'});
    await btn(evidence,'Close review').click();
    await preview('Describe the reaction mechanism',/Sinhala/);
    await open();
    await panel.getByLabel('Current subject').selectOption('phys');
    await done();
    assert.deepEqual(await page.evaluate(()=>assistant.evidence.review.pins),[]);
    await preview('Describe the experiment');
    await open();
    await select();
    await clickText('Subject preferences and resume points');
    assert.doesNotMatch(await panel.innerText(),/PRIVATE_CUE/);
    await btn(panel,'Forget checkpoint').click();
    assert.doesNotMatch(await batch.innerText(),/PRIVATE_CUE/);
    await apply();
    assert.deepEqual(await page.evaluate(()=>app.preferences.pipScopedMemory.entries.map(e=>e.rule.kind)),['language']);
    assert.deepEqual(errors,[]);
  } catch(error) {
    console.error(await page.evaluate(()=>[document.querySelector('dialog[open]')?.innerText,window.assistant?.notice,window.requests?.length]));
    throw error;
  } finally {await browser.close();}
});
