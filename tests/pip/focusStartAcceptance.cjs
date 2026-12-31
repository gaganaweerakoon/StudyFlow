// Run on loopback-only Vite with Chromium. No user data or external endpoints.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PIP_FOCUS_ORIGIN || 'http://127.0.0.1:4552';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const PHYS = 'qa-physics', MATHS = 'qa-maths';
const TITLE = 'Synthetic Physics practice';
const NOW = Date.parse('2026-12-04T07:00:00Z');
const idle = {
  mode:'Countdown', phase:'focus', secondsLeft:1800,totalSeconds:1800,elapsedSeconds:0,running:false,
  subjectId:PHYS,taskTitle:'Earlier synthetic draft',cycleCount:0,miniVisible:false,
  completionModalOpen:false,lastCompletedMinutes:0,manualDurationOverride:true,
};
const seed = timer => ({
  theme:'light', density:'comfortable', dashboardWidgets:[],
  subjects:[
    {id:PHYS,name:'Physics',code:'PHY',color:'#2599eb',units:[],chapters:[]},
    {id:MATHS,name:'Maths',code:'MAT',color:'#994455',units:[],chapters:[]},
  ],
  tasks:[],notes:[],goals:[],folders:[],quizzes:[],flashcards:[],decks:[],exams:[],
  sessions:[{id:'qa-overlap-event',title:'An unrelated calendar block',date:'2026-12-04',
    subjectId:MATHS,startHour:6,durationHours:3,status:'upcoming',blockType:'study'}],focusHistory:[],challenges:[],notifications:[],xpPoints:0,
  focusClock:{at:NOW,timer}, preferences:{pomodoroFocusMin:32},
});
const ndjson = events => ({contentType:'application/x-ndjson',
  body:[...events,{type:'done'}].map(e=>JSON.stringify(e)).join('\n')+'\n'});
const proposal = overrides => ({type:'action',action:'start_focus_session',
  arguments:{taskTitle:TITLE,subjectId:PHYS,mode:'Countdown',minutes:25,...overrides}});
const prompt = 'Start a 25-minute Countdown focus timer for "Synthetic Physics practice"';

async function fixture(browser, timer=idle) {
  const context = await browser.newContext({timezoneId:'UTC',viewport:{width:1100,height:920},serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.install({time:new Date(NOW)});
  await page.addInitScript(value=>{if(!localStorage.getItem('qa-focus-start'))
    localStorage.setItem('qa-focus-start',JSON.stringify(value));},seed(timer));
  let response=[proposal()];
  let hold;
  const requests=[];
  const faults=[];
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.fallback():route.abort());
  await page.route('**/api/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
    if(p!=='/api/study-assistant/chat'){faults.push(p);return route.abort();}
    const req=route.request().postDataJSON();
    if(req.studyGeneration==='turn_intent')return route.fulfill(ndjson([{type:'text',text:JSON.stringify({
      routingText:req.prompt,explicitWrite:true,tool:'start_focus_session',detailed:false,reminder:'none',
    })}]));
    if(req.prompt.startsWith('Write a crisp 3 to 6 word title') || req.prompt.startsWith('Generate 2 or 3 concise'))
      return route.fulfill(ndjson([{type:'text',text:'[]'}]));
    requests.push(req);
    const result=response;
    if(hold){hold.reached.resolve();await hold.release.promise;}
    return route.fulfill(ndjson([{type:'text',text:'Unverified provider claim: timer started.'},...result]));
  });
  await page.goto(origin+'/tests/pip/focus-start-fixture.html');
  const box=page.getByRole('textbox',{name:'Message Pip'});
  await page.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
  await box.waitFor();
  const replies=page.getByLabel('Pip',{exact:true});
  let replyIndex=0;
  const last=()=>replies.nth(replyIndex);
  const start=async(text=prompt)=>{
    replyIndex=await replies.count();
    await box.fill(text);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
  };
  const state=async()=>JSON.parse(await page.getByTestId('focus-state').textContent());
  return {context,page,last,start,state,faults,requests,setResponse:next=>{response=next;},
    hold:()=>hold={reached:Promise.withResolvers(),release:Promise.withResolvers()}};
}

const refusal = /No Focus timer was started/;
const visibleRefusal = async f => {
  await f.last().waitFor();
  const result=f.last().getByText(refusal).first();
  for(let i=0;i<6 && !await result.isVisible();i++) {
    await f.page.clock.runFor(200);
    await result.waitFor({timeout:350}).catch(()=>{});
  }
  await result.waitFor();
  assert.equal(await f.last().getByRole('button',{name:'Open Focus Timer',exact:true}).count(),0);
  assert.doesNotMatch(await f.last().innerText(),/Unverified provider claim|Saved/i);
};

async function checkOrdinaryModes(browser) {
  for (const config of [
    {mode:'Countdown',minutes:25,seconds:1500,words:'Start a 25-minute Countdown focus timer for "Synthetic Physics practice" @Physics'},
    {mode:'Custom',minutes:15,seconds:900,words:'Start a Custom focus session for 15 minutes for "Synthetic Physics practice"'},
    {mode:'Stopwatch',minutes:undefined,seconds:0,words:'Start a Stopwatch for "Synthetic Physics practice"'},
    {mode:'Pomodoro',minutes:undefined,seconds:1920,words:'Start a Pomodoro for "Synthetic Physics practice"'},
    {mode:'Stopwatch',minutes:undefined,seconds:0,words:'Start a Stopwatch @Physics',defaultTitle:true},
  ]) {
    const f=await fixture(browser);
    try {
      f.setResponse([proposal({mode:config.mode,minutes:config.minutes,taskTitle:config.defaultTitle ? 'Unasked model label' : TITLE})]);
      const localTitle=config.defaultTitle ? 'Focused Study Session' : TITLE;
      const before=await f.state();
      await f.start(config.words);
      const link=f.last().getByRole('button',{name:'Open Focus Timer',exact:true});
      await link.waitFor().catch(async err=>{
        console.error('Expected mode:',config.mode,'Rendered:',await f.last().allTextContents(),f.requests.map(r=>r.allowedTools),await f.state());
        throw err;
      });
      const snapshot=await f.state();
      assert.equal(snapshot.timer.mode, config.mode, config.mode);
      assert.equal(snapshot.timer.secondsLeft, config.mode==='Stopwatch' ? 0 : config.seconds-snapshot.timer.elapsedSeconds);
      assert.equal(snapshot.timer.totalSeconds, config.seconds || 60);
      assert.equal(snapshot.timer.running,true);
      assert.equal(snapshot.timer.subjectId,PHYS);
      assert.equal(snapshot.timer.taskTitle,localTitle);
      assert.equal(snapshot.timer.calendarSessionId,null);
      assert.deepEqual(snapshot.sessions,before.sessions);
      assert.deepEqual(snapshot.history,before.history);
      assert.equal(snapshot.pomodoroMin,32);
      assert.deepEqual(f.requests.map(r=>r.allowedTools),[['start_focus_session']]);
      assert.deepEqual(f.faults,[]);
      await f.page.clock.fastForward(350);
      const duration = config.seconds ? ' (' + (config.seconds / 60) + ' min)' : '';
      const receipt='Started ' + config.mode + duration + ' for “' + localTitle + '”.';
      await f.last().getByText(receipt,{exact:true}).first().waitFor().catch(async err=>{
        console.error('Receipt expected:',receipt,'Rendered:',await f.last().allTextContents());throw err;
      });
      assert.doesNotMatch(await f.last().innerText(),/Saved|Unverified provider claim/i);
      await link.click();
      await f.page.getByText('Focus active',{exact:true}).waitFor();
      await f.page.clock.fastForward(4300);
      const tick=await f.state();
      const elapsed=tick.timer.elapsedSeconds;
      assert.ok(elapsed>=4 && elapsed-snapshot.timer.elapsedSeconds>=4);
      assert.equal(tick.timer.secondsLeft,config.mode==='Stopwatch'?0:config.seconds-elapsed);
      assert.equal(tick.route,'focus');
    } finally {await f.context.close();}
  }
  console.log('Mounted positive: exact Countdown/Custom, Stopwatch count-up, configured Pomodoro, real Focus link and ticking.');
}

async function checkRefusals(browser) {
  const f=await fixture(browser);
  try {
    const before=await f.state();
    for(const words of [
      'Configure a Countdown focus timer for Synthetic Physics practice without starting it',
      'How do I start a Stopwatch?',
      'Start a Stopwatch for 25 minutes',
      'Start a Stopwatch for half an hour',
      'Start a Stopwatch for Synthetic Physics practice tomorrow',
      'Start a Countdown for Synthetic Physics practice at 6 pm',
      'Start a Stopwatch for Synthetic Physics practice in 10m',
      'Start a Stopwatch for Synthetic Physics practice in the morning',
      'Start a Stopwatch for Synthetic Physics practice — no',
      'Start a Stopwatch for "Synthetic Physics practice" afterwards',
      'Start a 25-minute Pomodoro for "Synthetic Physics practice"',
      'Start a Countdown or Stopwatch',
      'Start a Countdown for Synthetic Physics practice but do not start now',
    ]) {
      f.setResponse([proposal()]);
      const n=f.requests.length;
      await f.start(words);
      await visibleRefusal(f);
      assert.equal(f.requests.length,n,words);
      assert.deepEqual(await f.state(),before,words);
    }
    for (const actions of [
      [proposal({mode:'Custom'})], [proposal({minutes:24})], [proposal({subjectId:MATHS})],
      [proposal({taskTitle:'A different task'})], [proposal({autoStart:false})], [proposal({minutes:'25'})],
      [proposal(),proposal()], [],
      [{type:'action',action:'create_task',arguments:{title:'Unexpected action'}},proposal()],
    ]) {
      f.setResponse(actions);
      await f.start(actions[0]?.arguments?.subjectId===MATHS ?
        'Start a 25-minute Countdown focus timer for "Synthetic Physics practice" @Physics' : prompt);
      await visibleRefusal(f);
      assert.deepEqual(await f.state(),before);
    }
    assert.deepEqual(f.faults,[]);
    assert.ok(f.requests.every(r=>r.workspaceActions && r.allowedTools.length===1 && r.allowedTools[0]==='start_focus_session'));
  } finally {await f.context.close();}
  console.log('Mounted negative: configuration, ambiguity, invalid duration, model mismatch, malformed/missing/multiple actions leave idle state untouched.');
}

async function checkInitiallyBusy(browser) {
  for (const phase of [
    {startedAtMs:NOW,calendarSessionId:'qa-overlap-event'},
    {completionModalOpen:true},
    {running:true,startedAtMs:NOW},
    {phase:'break'},
    {mobileRunId:'synthetic-phone-clock',startedAtMs:NOW},
  ]) {
    const f=await fixture(browser,{...idle,...phase});
    try {
      const before=await f.state();
      await f.start();
      await visibleRefusal(f);
      assert.equal(f.requests.length,0);
      const after=await f.state();
      // A running clock may continue ticking, but is never replaced or retargeted.
      if (phase.running) {
        assert.ok(after.timer.elapsedSeconds>=before.timer.elapsedSeconds);
        after.timer.elapsedSeconds=before.timer.elapsedSeconds;
        after.timer.secondsLeft=before.timer.secondsLeft;
      }
      assert.deepEqual(after,before);
    } finally {await f.context.close();}
  }
  console.log('Mounted busy: zero-elapsed paused calendar, pending rating, running, break and phone-owned unchanged.');
}

async function checkDelayed(browser) {
  for(const race of ['start','start-reset','workspace-off-on']) {
    const f=await fixture(browser);
    const hold=f.hold();
    try {
      await f.start();
      await hold.reached.promise;
      if(race==='workspace-off-on'){
        const toggle=f.page.getByRole('button',{name:'Toggle synthetic Workspace',exact:true});
        await toggle.click();
        await toggle.click();
      }else {
        await f.page.getByRole('button',{name:'Start local Focus while awaiting Pip',exact:true}).click();
        if (race==='start-reset') await f.page.getByRole('button',{name:'Reset local Focus while awaiting Pip',exact:true}).click();
      }
      const before=await f.state();
      hold.release.resolve();
      await visibleRefusal(f);
      const after=await f.state();
      if (before.timer.running) {
        assert.ok(after.timer.elapsedSeconds>=before.timer.elapsedSeconds);
        after.timer.elapsedSeconds=before.timer.elapsedSeconds;
        after.timer.secondsLeft=before.timer.secondsLeft;
      }
      assert.deepEqual(after,before);
      assert.equal(f.requests.length,1);
    } finally {hold.release.resolve();await f.context.close();}
  }
  const f=await fixture(browser);
  try {
    await f.page.getByRole('button',{name:'Queue local timer before testing Pip admission',exact:true}).click();
    assert.equal(await f.page.evaluate(()=>localStorage.getItem('qa-same-task-admission')),'false');
    await f.page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid=focus-state]').textContent).timer.running);
    assert.equal((await f.state()).timer.taskTitle,idle.taskTitle);
    assert.equal(f.requests.length,0);
  } finally {await f.context.close();}
  console.log('Mounted stale: held proposal cannot replace another start, start/reset, Workspace off/on, or a queued lower-priority local timer.');
}

async function main() {
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try {
    await checkOrdinaryModes(browser);
    await checkRefusals(browser);
    await checkInitiallyBusy(browser);
    await checkDelayed(browser);
  } finally {await browser.close();}
}
if(require.main===module) main().catch(err=>{console.error(err);process.exitCode=1;});
