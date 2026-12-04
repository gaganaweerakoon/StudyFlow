const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.COMPANION_FOCUS_ORIGIN||'http://127.0.0.1:4913';
const noteRed=process.env.COMPANION_FOCUS_NOTE_BASELINE==='1';
const red=process.env.COMPANION_FOCUS_BASELINE==='1';
const now=Date.parse('2028-03-01T12:00:00Z');
const companionKey='studyflow.assistant.companion.v1.synthetic-companion-focus-card';
const workspaceKey='qa-companion-focus-workspace';
const originalTitle='Original Maths timer', taskTitle='Exact Physics task';
const label='Start 10 min';
const subject=(id,name)=>({id,name,code:name,units:[],chapters:[],color:'#3b82f6'});
const idle={
  mode:'Countdown',phase:'focus',secondsLeft:1800,totalSeconds:1800,elapsedSeconds:0,running:false,
  subjectId:'qa-maths',taskTitle:originalTitle,cycleCount:0,miniVisible:false,completionModalOpen:false,
  lastCompletedMinutes:0,calendarSessionId:null,manualDurationOverride:true,
};
const pressed={...idle,running:true,startedAtMs:now-80000,elapsedSeconds:80,secondsLeft:1720};
const busy={
  running:pressed,
  paused:{...idle,running:false,startedAtMs:now}, // zero elapsed still owns the run
  break:{...pressed,phase:'break',totalSeconds:300,secondsLeft:220,breakDurationMin:5,
    pausedFocus:{mode:'Countdown',subjectId:'qa-maths',taskTitle:originalTitle,secondsLeft:1700,totalSeconds:1800,elapsedSeconds:100}},
  rating:{...pressed,running:false,completionModalOpen:true,lastCompletedMinutes:80/60},
};
const task=(id,subjectId)=>({id,subjectId,title:taskTitle,status:'todo',priority:'normal',dueDate:'2028-03-01',
  dueLabel:'Today',description:'Synthetic local task.',subtasks:[],estimatedMinutes:20});
const note=(id,title)=>({id,title,subjectId:'qa-physics',folderId:'fld-all',updatedAt:'2028-03-01',
  pinned:false,content:'Synthetic local Markdown.',tags:[],linkedResources:[],attachments:[],pdfHighlights:[]});
const linkedNoteTitle='Exact linked Physics note';
const workspace=timer=>({
  theme:'light',density:'comfortable',dashboardWidgets:[],subjects:[
    subject('qa-maths','Maths'),subject('qa-physics','Physics'),
  ],tasks:[task('qa-task','qa-physics'),task('qa-decoy','qa-maths')],
  notes:[note('qa-decoy-note','Unrelated first note'),note('qa-linked-note',linkedNoteTitle)],goals:[],folders:[],quizzes:[],flashcards:[],decks:[],exams:[],sessions:[],focusHistory:[],challenges:[],notifications:[],
  xpPoints:0,focusClock:{at:now,timer},preferences:{pomodoroFocusMin:25,pomodoroBreakMin:5,reducedMotion:true},
});
const pending={id:'qa-suggestion',kind:'focus',label,minutes:10,subjectId:'qa-physics',taskId:'qa-task',taskTitle};
const state=p=>p.getByTestId('companion-focus-state').textContent().then(JSON.parse);
const disk=p=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),workspaceKey);
const saved=p=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),companionKey);
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const card=p=>p.locator('[data-companion-message-id="qa-pending"]');
const refused=p=>p.getByText(/No Focus timer was started|Finish or log your current Focus|This Focus suggestion is no longer available/u).first();
async function until(read,match,label){
  for(let i=0;i<130;i++){
    const value=await read();if(match(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Expected '+label);
}
async function mount(browser,timer,suggestion,test){
  const profile=await browser.newContext({timezoneId:'UTC',locale:'en-US',viewport:{width:1440,height:1050},serviceWorkers:'block'});
  const requests=[];
  await profile.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:false}});
    if(url.pathname.startsWith('/api/')){requests.push(url.pathname);return route.abort();}
    return route.fallback();
  });
  const p=await profile.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(new Date(now));
  await p.addInitScript(({snapshot,suggestion,workspaceKey,companionKey,now})=>{
    if(!localStorage.getItem(workspaceKey))localStorage.setItem(workspaceKey,JSON.stringify(snapshot));
    if(!localStorage.getItem(companionKey))localStorage.setItem(companionKey,JSON.stringify({
      messages:[{id:'qa-pending',role:'assistant',kind:'outreach_suggestion',state:'complete',
        text:'Synthetic suggestion.',createdAt:now,timeLabel:'12:00',date:'2028-03-01',read:true,suggestion}],
      lastReadAt:now,updatedAt:now,
    }));
    const writes = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value){
      if(this===localStorage && (key===workspaceKey || key===companionKey)){
        const record=JSON.parse(value);
        writes.push(key===workspaceKey ? {timer:record.focusClock?.timer} :
          {accepted:record.messages.some(message=>message.suggestion?.accepted)});
      }
      return setItem.call(this,key,value);
    };
    window.__fixtureCompanionFocusWrites=()=>writes.slice();
  },{snapshot:workspace(timer),suggestion,workspaceKey,companionKey,now});
  await p.goto(origin+'/tests/pip/companion-focus-fixture.html');
  await p.getByRole('tab',{name:'Companion',exact:true}).click();
  await card(p).waitFor();
  await until(()=>disk(p),s=>Boolean(s?.focusClock),'local hydrated timer');
  try{await test(p);assert.deepEqual(requests,[],'Companion Focus click is local only');}
  finally{await profile.close();}
}
async function unchanged(p,expected,stored){
  await refused(p).waitFor();
  assert.deepEqual(await state(p),expected);
  assert.deepEqual(await disk(p),stored);
  assert.equal((await saved(p)).messages[0].suggestion.accepted??false,false);
  assert.equal(await card(p).getByText('Started',{exact:true}).count(),0);
}
async function reroute(p){
  await btn(p,'Open Companion fixture').click();
  if(!await card(p).count())await p.getByRole('tab',{name:'Companion',exact:true}).click();
}
async function checkLinkedNote(br){
  const focusWarmup={id:'qa-note-warmup',kind:'focus',label,taskTitle:'Review Physics',
    minutes:10,subjectId:'qa-physics',noteId:'qa-linked-note'};
  await mount(br,idle,focusWarmup,async p=>{
    const before=await state(p);
    await btn(card(p),'Open note').click();
    const opened=await until(()=>state(p),value=>value.route==='notes','actual Notes route');
    assert.equal(await p.getByRole('textbox',{name:'Note title',exact:true}).inputValue(),linkedNoteTitle);
    assert.deepEqual(opened.timer,before.timer);
    await reroute(p);
    if(noteRed){
      await card(p).getByText('Started',{exact:true}).waitFor();
      assert.equal(await btn(card(p),label).count(),0);
      await until(()=>saved(p),thread=>thread.messages[0].suggestion.accepted===true,'old false Started was persisted');
      console.log('RED secondary Open note navigates and persists false Started, without changing the timer.');
      return;
    }
    assert.equal(await card(p).getByText('Started',{exact:true}).count(),0);
    assert.equal((await saved(p)).messages[0].suggestion.accepted??false,false);
    const offered=await p.evaluate(()=>window.__fixtureCompanionFocusWrites());
    assert.ok(offered.every(write=>write.accepted!==true && !write.timer?.running),'Open note never offers a false acceptance or timer write');
    await btn(card(p),label).click();
    const started=await until(()=>state(p),value=>value.route==='focus'&&value.acceptance,'warmup remains startable');
    assert.equal(started.timer.taskTitle,focusWarmup.taskTitle);
  });
  if(noteRed)return;
  await mount(br,idle,{...focusWarmup,noteId:'qa-missing-note'},async p=>{
    const before=await state(p);
    await btn(card(p),'Open note').click();
    await p.getByText('The linked note is no longer available.',{exact:true}).waitFor();
    assert.deepEqual(await state(p),before);
    assert.equal(await card(p).getByText('Started',{exact:true}).count(),0);
    await btn(card(p),label).waitFor();
  });
  await mount(br,idle,{id:'qa-direct-note',kind:'note',label:'Read note',noteId:'qa-linked-note'},async p=>{
    const before=await state(p);
    await btn(card(p),'Read note').click();
    const opened=await until(()=>state(p),value=>value.route==='notes'&&value.acceptance,'ordinary note action still accepted');
    assert.deepEqual(opened.timer,before.timer);
    assert.equal(await p.getByRole('textbox',{name:'Note title',exact:true}).inputValue(),linkedNoteTitle);
  });
  console.log('PASS exact secondary note opens without Started or a timer, missing note does not retarget, ordinary note card unchanged.');
}
async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({args:['--no-sandbox']});
  try {
    await checkLinkedNote(br);
    if(noteRed) return;
    if(red){
      for(const [kind,timer] of Object.entries(busy)){
        await mount(br,timer,pending,async p=>{
          const before=await state(p);
          assert.equal(before.timer.taskTitle,originalTitle);
          await btn(card(p),label).click();
          const after=await until(()=>state(p),value=>value.route==='focus'&&value.acceptance,'old route and acceptance');
          assert.notDeepEqual(after.timer,before.timer);
          assert.equal(after.timer.taskTitle,taskTitle);
          console.log('RED '+kind+': unfinished timer was changed and the inbox card was falsely accepted.');
        });
      }
      await mount(br,idle,pending,async p=>{
        await btn(p,'Complete exact task fixture').click();
        await until(()=>state(p),value=>value.tasks.some(row=>row.id==='qa-task'&&row.status==='done'),'user completed exact task');
        await btn(card(p),label).click();
        const after=await until(()=>state(p),value=>value.route==='focus'&&value.acceptance,'old completed task accepted');
        assert.equal(after.timer.running,true);
        console.log('RED done task: old card accepted and started a timer for completed work.');
      });
      return;
    }

    for(const [name,timer] of Object.entries(busy)){
      await mount(br,timer,pending,async p=>{
        const before=await state(p),stored=await disk(p);
        await btn(card(p),label).click();
        await unchanged(p,before,stored);
      });
      console.log('PASS '+name+': exact clock, original identity, route and card keep their prior state.');
    }
    for(const [control,done] of [
      ['Complete exact task fixture',s=>s.tasks.find(row=>row.id==='qa-task').status==='done'],
      ['Remove exact task fixture',s=>!s.tasks.some(row=>row.id==='qa-task')],
      ['Rename exact task fixture',s=>s.tasks.find(row=>row.id==='qa-task').title!==taskTitle],
      ['Move exact task fixture',s=>s.tasks.find(row=>row.id==='qa-task').subjectId!=='qa-physics'],
      ['Archive exact subject fixture',s=>s.subjects.find(row=>row.id==='qa-physics').archived===true],
    ]){
      await mount(br,idle,pending,async p=>{
        await btn(p,control).click();
        const before=await until(()=>state(p),done,'actual task or subject mutation');
        const stored=await until(()=>disk(p),done,'prior committed task or subject mutation');
        assert.ok(before.tasks.some(row=>row.id==='qa-decoy'&&row.title===taskTitle),'same-name wrong-subject task remains');
        await btn(card(p),label).click();
        await unchanged(p,before,stored);
      });
    }
    console.log('PASS done, deleted, renamed, moved or archived target never starts or rebinds to same-title decoy.');

    await mount(br,idle,pending,async p=>{
      await btn(p,'Queue original timer then click Companion card').click();
      const after=await until(()=>state(p),row=>row.timer.running,'prior queued ordinary timer appeared');
      assert.equal(after.timer.taskTitle,originalTitle);
      assert.equal(after.timer.subjectId,'qa-maths');
      assert.equal(after.route,'assistant');
      assert.equal(after.acceptance,false);
      await refused(p).waitFor();
      console.log('PASS earlier queued ordinary timer wins the same event; no false acceptance/navigation.');
    });

    await mount(br,idle,pending,async p=>{
      const before=await state(p);
      const writeCount=await p.evaluate(()=>window.__fixtureCompanionFocusWrites().length);
      await btn(p,'Queue exact Task completion then click Companion card').click();
      const completed=await until(()=>state(p),s=>s.tasks.some(task=>task.id==='qa-task'&&task.status==='done'),'queued ordinary exact task completion');
      await refused(p).waitFor();
      assert.deepEqual(completed.timer,before.timer);
      assert.deepEqual((await state(p)).timer,before.timer);
      assert.equal(completed.route,'assistant');
      assert.equal(completed.acceptance,false);
      assert.equal((await saved(p)).messages[0].suggestion.accepted??false,false);
      assert.equal(await card(p).getByText('Started',{exact:true}).count(),0);
      await until(()=>disk(p),data=>data.tasks.some(task=>task.id==='qa-task'&&task.status==='done'),'ordinary completion persisted');
      const offered=await p.evaluate(from=>window.__fixtureCompanionFocusWrites().slice(from),writeCount);
      assert.ok(offered.some(row=>row.timer));
      for(const row of offered) {
        if(row.timer)assert.deepEqual(row.timer,before.timer,'no transient replacement was offered to workspace storage');
        assert.notEqual(row.accepted,true,'no transient Started was offered to Inbox storage');
      }
      console.log('PASS earlier queued exact task completion commits; stale Companion CTA never offers a changed timer or Started to storage.');
    });

    await mount(br,idle,pending,async p=>{
      const before=await state(p);
      await btn(p,'Queue Later then click old Companion card').click();
      await refused(p).waitFor();
      await until(()=>saved(p),thread=>thread.messages[0].suggestion.dismissed===true,'ordinary dismissal persisted');
      assert.deepEqual(await state(p),before);
      assert.equal(await card(p).getByText('Started',{exact:true}).count(),0);
      assert.equal(await btn(card(p),label).count(),0);
      console.log('PASS an earlier queued Later dismisses the card, so its old click never starts Focus.');
    });

    await mount(br,idle,pending,async p=>{
      const before=await state(p);
      await btn(card(p),label).evaluate(element=>{element.click();element.click();});
      const after=await until(()=>state(p),value=>value.route==='focus'&&value.acceptance,'exact accepted idle start');
      assert.equal(after.timer.startedAtMs,now);
      assert.equal(after.timer.subjectId,'qa-physics');
      assert.equal(after.timer.taskTitle,taskTitle);
      assert.equal(after.timer.mode,'Custom');
      assert.equal(after.timer.totalSeconds,600);
      assert.equal(after.timer.secondsLeft,600);
      assert.equal(after.timer.calendarSessionId,null);
      assert.deepEqual(after.tasks,before.tasks);
      assert.deepEqual(after.history,before.history);
      await until(()=>saved(p),thread=>thread.messages.filter(row=>row.suggestion?.accepted).length===1,'one exact accepted message saved');
      await reroute(p);
      await card(p).getByText('Started',{exact:true}).waitFor();
      assert.equal(await btn(card(p),label).count(),0);
      await btn(p,'Reset timer fixture').click();
      await until(()=>state(p),value=>!value.timer.running,'normal explicit timer reset');
      await p.reload();
      await p.getByRole('tab',{name:'Companion',exact:true}).click();
      await card(p).getByText('Started',{exact:true}).waitFor();
      assert.equal((await state(p)).timer.running,false,'accepted card does not replay on cold reload');
      console.log('PASS one exact idle start adopts 10m task, then card records one Started and does not replay after reset/cold reopen.');
    });
    for(const subjectId of ['qa-physics',undefined]){
      await mount(br,idle,{id:'qa-warmup',label,kind:'focus',taskTitle:'Generic warm-up',minutes:15,subjectId},async p=>{
        await btn(card(p),label).click();
        const after=await until(()=>state(p),value=>value.route==='focus'&&value.acceptance,'generic start adopted');
        assert.equal(after.timer.taskTitle,'Generic warm-up');
        assert.equal(after.timer.totalSeconds,900);
        assert.equal(after.timer.subjectId,subjectId??'');
      });
    }
    console.log('PASS valid scoped/unscoped generic warmups; no first-subject fallback.');
  }finally{await br.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
