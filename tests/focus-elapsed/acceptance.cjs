// Actual FocusTimerView + QuickModals + real IndexedDB. Optional real PC receiver
// gets synthetic loopback-style IPC values only; no installed app or Android.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.FOCUS_ELAPSED_ORIGIN||'http://127.0.0.1:4617';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const begin=new Date('2028-02-29T10:00:00Z');
const baseline=process.env.FOCUS_ELAPSED_BASELINE==='1';
const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const dialog=p=>p.getByRole('dialog',{name:'Focus Session Summary'});
const read=async p=>JSON.parse(await p.getByTestId('focus-elapsed-state').textContent());
const complete=p=>btn(p,'Complete session and rate focus').click();
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('studyflow-browser-workspaces');
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result;
    const stored=db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-focus-elapsed');
    stored.onerror=()=>reject(stored.error);
    stored.onsuccess=()=>{ db.close();resolve(stored.result?.data); };
  };
}));
async function until(get,test,label){
  for(let i=0;i<60;i++){
    const value=await get();
    if(value&&test(value))return value;
    await new Promise(r=>setTimeout(r,75));
  }
  assert.fail('Timed out: '+label);
}
async function launch(dir,scenario,time=begin){
  const context=await chromium.launchPersistentContext(dir,{viewport:{width:1330,height:990},timezoneId:'UTC',
    reducedMotion:'reduce',serviceWorkers:'block',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
    return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(12000);
  await p.clock.install({time:new Date(time.getTime()-1000)});
  await p.clock.pauseAt(time);
  if(scenario==='pc')await p.addInitScript(()=>{
    window.isTauri=true;
    const queue=[];
    const receipts=[];
    window.fixturePcCommand=action=>queue.push({action});
    window.fixturePcReceived=()=>receipts.slice();
    window.__TAURI_INTERNALS__={invoke:async(command,data)=>{
      if(command!=='local_companion')throw Error('Nonfixture IPC');
      if(data.action==='publish')return null;
      if(data.action==='focus_commands'){
        const commands=queue.splice(0);
        receipts.push(...commands);
        return commands;
      }
      throw Error('Nonfixture companion action');
    }};
  });
  await p.goto(origin+'/tests/focus-elapsed/fixture.html?scenario='+scenario);
  await p.getByTestId('focus-elapsed-state').waitFor({state:'attached'});
  await disk(p);
  return {p,context};
}
async function run(p,seconds,name='Start Focus'){
  await btn(p,name).click();
  await until(()=>read(p),x=>x.timer.running,'clock starts');
  await p.clock.runFor(seconds*1000);
  await until(()=>read(p),x=>x.timer.elapsedSeconds===seconds,'measured clock '+seconds+'s');
}
async function log(p,seconds,duplicate=false){
  const minutes=Math.floor(seconds/60);
  const remainder=seconds%60;
  const label=[minutes?minutes+'m':'',remainder?remainder+'s':''].filter(Boolean).join(' ');
  await dialog(p).getByText(new RegExp('^'+label+' focused on')).waitFor();
  await btn(dialog(p),'Rate focus 4 out of 5').click();
  const save=btn(dialog(p),'Save & Start Break');
  if(duplicate){
    // Observe the actual ordinary storage writer independently of React.
    const pending=await until(()=>disk(p),d=>d.focusClock.timer.completionModalOpen,'old review persisted');
    await p.evaluate(()=>window.fixtureFocusWriter.arm());
    await save.evaluate(e=>{ e.click(); e.click(); });
    await dialog(p).waitFor({state:'hidden'});
    const values=await until(()=>p.evaluate(()=>window.fixtureFocusWriter.writes()),
      rows=>rows.some(row=>!row.pending),'first consumed writer snapshot offered');
    const consumed=values.filter(row=>!row.pending);
    assert.equal(consumed[0].phase,'break');
    assert.equal(consumed[0].history.length,pending.focusHistory.length+1,'never offer a torn consumed/history snapshot');
    assert.equal(consumed[0].xp,pending.xpPoints+60,'never offer a torn consumed/XP snapshot');
    assert.equal(consumed[0].history[0].durationMinutes,seconds/60);
    assert.equal(consumed.length,1,'no second snapshot before the first complete write resolves');
    let stored=await disk(p);
    assert.equal(stored.focusClock.timer.completionModalOpen,true);
    assert.deepEqual(stored.focusHistory,pending.focusHistory);
    assert.equal(stored.xpPoints,pending.xpPoints);
    await p.evaluate(()=>window.fixtureFocusWriter.failHeld());
    await p.getByRole('alert').getByText(/Fixture first completion write failed/).waitFor();
    stored=await disk(p);
    assert.equal(stored.focusClock.timer.completionModalOpen,true);
    assert.deepEqual(stored.focusHistory,pending.focusHistory);
    assert.equal(stored.xpPoints,pending.xpPoints);
    await btn(p,'Retry save').click();
    const retried=await until(()=>p.evaluate(()=>window.fixtureFocusWriter.writes()),
      rows=>rows.filter(row=>!row.pending).length===2,'same atomic snapshot offered on retry');
    assert.deepEqual(retried.filter(row=>!row.pending)[1],consumed[0]);
  } else await save.click();
  await dialog(p).waitFor({state:'hidden'});
  await p.clock.runFor(4000);
  return until(()=>disk(p),d=>d.focusHistory.length===2,'one durable measured receipt');
}
async function expectNoLog(p,before,expectedPhase){
  await p.clock.runFor(2000);
  assert.equal(await dialog(p).count(),0);
  const after=await disk(p);
  assert.deepEqual(after.focusHistory,before.focusHistory);
  assert.equal(after.xpPoints,before.xpPoints);
  assert.equal((await read(p)).timer.phase,expectedPhase);
}
async function scenario(root,name,body){
  const dir=await fs.mkdtemp(path.join(root,name+'-'));
  let fixture=await launch(dir,name);
  try{
    await body(fixture.p,async()=>{
      const ms=await fixture.p.evaluate(()=>Date.now());
      await fixture.context.close();
      fixture=await launch(dir,name,new Date(ms));
      return fixture.p;
    });
  } finally {await fixture.context.close();}
}
function verifyRow(after,before,expected){
  const [entry,legacy]=after.focusHistory;
  assert.equal(after.focusHistory.length,2);
  assert.deepEqual(legacy,before.focusHistory[0]);
  assert.equal(after.xpPoints,before.xpPoints+60);
  assert.equal(entry.durationMinutes,expected.seconds/60);
  assert.equal(entry.mode,expected.mode);
  assert.equal(entry.subjectId,'fixture-physics');
  assert.equal(entry.calendarSessionId,expected.calendar??null);
  assert.equal(entry.source,'pc');
  assert.equal(entry.qualityRating,4);
  assert.deepEqual(after.sessions,before.sessions);
  return entry;
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-focus-elapsed-'));
  try{
    await scenario(root,'stopwatch',async(p,reopen)=>{
      const before=await disk(p);
      if(!baseline){
        await complete(p);
        await p.getByText('No measured focus time to log yet.',{exact:true}).waitFor();
        await expectNoLog(p,before,'focus');
      }
      await run(p,10);
      await complete(p);
      if(baseline){
        await dialog(p).getByText(/^25 minutes logged on/).waitFor();
        await btn(dialog(p),'Save & Start Break').click();
        await p.clock.runFor(4000);
        const old=await until(()=>disk(p),d=>d.focusHistory.length===2,'old short timer receipt');
        assert.equal(old.focusHistory[0].durationMinutes,25);
        console.log('RED: actual 10-second Stopwatch displays and persists 25 minutes');
        return;
      }
      // The global Focus shortcut must not restart a session being rated.
      await p.evaluate(()=>document.activeElement?.blur());
      await p.keyboard.press('Space');
      await p.clock.runFor(1000);
      await dialog(p).waitFor();
      assert.equal((await read(p)).timer.elapsedSeconds,10);
      assert.equal((await read(p)).timer.running,false);
      const after=await log(p,10,true);
      verifyRow(after,before,{seconds:10,mode:'Stopwatch'});
      p=await reopen();
      assert.deepEqual((await disk(p)).focusHistory,after.focusHistory);
      await p.getByRole('tab',{name:/^Recent/}).click();
      const row=p.getByText('Fixture Stopwatch',{exact:true}).last().locator('..');
      await row.getByText('10s',{exact:true}).waitFor();
    });
    if(baseline){
      await scenario(root,'timed',async p=>{
        await complete(p);
        await dialog(p).getByText(/^25 minutes logged on/).waitFor();
        await btn(dialog(p),'Save & Start Break').click();
        await p.clock.runFor(4000);
        const zero=await until(()=>disk(p),d=>d.focusHistory.length===2,'old zero timer receipt');
        assert.equal(zero.focusHistory[0].durationMinutes,25);
        console.log('RED: fresh untouched 25-minute configured timer can create a 25-minute log and XP');
      });
      return;
    }
    await scenario(root,'timed',async(p,reopen)=>{
      const before=await disk(p);
      assert.equal((await read(p)).timer.totalSeconds,1500);
      await run(p,10);
      await btn(p,'Pause').click();
      await p.clock.fastForward(120000);
      assert.equal((await read(p)).timer.elapsedSeconds,10);
      await btn(p,'Resume').click();
      await p.clock.runFor(5000);
      await until(()=>read(p),s=>s.timer.elapsedSeconds===15,'five more measured seconds');
      await btn(p,'Take a break without ending session').click();
      await btn(p,'Start Break').click();
      await p.clock.fastForward(10000);
      assert.equal((await read(p)).timer.pausedFocus.elapsedSeconds,15);
      await complete(p);
      const after=await log(p,15);
      verifyRow(after,before,{seconds:15,mode:'Countdown'});
      p=await reopen();
      assert.deepEqual((await disk(p)).focusHistory,after.focusHistory);
    });
    await scenario(root,'timed',async(p)=>{
      const before=await disk(p);
      await btn(p,'Start Focus').click();
      await until(()=>read(p),x=>x.timer.running,'configured 25-minute session starts');
      await p.clock.fastForward(1500000);
      await until(()=>read(p),x=>x.timer.elapsedSeconds===1500,'full configured 25 minutes actually elapsed');
      await complete(p);
      const after=await log(p,1500);
      verifyRow(after,before,{seconds:1500,mode:'Countdown'});
    });
    await scenario(root,'scheduled',async(p,reopen)=>{
      const before=await disk(p);
      await run(p,70,/^Start Focus/);
      assert.equal((await read(p)).timer.secondsLeft,0);
      await complete(p);
      const after=await log(p,70);
      const row=verifyRow(after,before,{seconds:70,mode:'Custom',calendar:'fixture-scheduled'});
      assert.equal(row.taskTitle,'Exact scheduled synthetic session');
      assert.equal(row.startedAtMs,begin.valueOf());
      p=await reopen();
      assert.deepEqual((await disk(p)).focusHistory,after.focusHistory);
    });
    await scenario(root,'phantom',async(p,reopen)=>{
      const before=await disk(p);
      assert.equal(await dialog(p).count(),0);
      await complete(p);
      await expectNoLog(p,before,'focus');
      p=await reopen();await expectNoLog(p,before,'focus');
    });
    await scenario(root,'pending-valid',async p=>{
      const before=await disk(p);
      assert.equal((await read(p)).timer.elapsedSeconds,10);
      const after=await log(p,10);
      verifyRow(after,before,{seconds:10,mode:'Pomodoro'});
    });
    await scenario(root,'break-idle',async p=>{
      const before=await disk(p);
      assert.equal((await read(p)).timer.elapsedSeconds,17);
      await complete(p);
      await expectNoLog(p,before,'break');
    });
    await scenario(root,'pc',async p=>{
      const before=await disk(p);
      await p.evaluate(()=>window.fixturePcCommand('complete'));
      await p.clock.runFor(1500);
      await until(()=>p.evaluate(()=>window.fixturePcReceived()),x=>x.length===1,'idle PC Complete consumed');
      await expectNoLog(p,before,'focus');
      await run(p,10);
      // Pause first so the next native drain's wait cannot add measured seconds.
      await btn(p,'Pause').click();
      await p.evaluate(()=>window.fixturePcCommand('complete'));
      await p.clock.runFor(1500);
      await until(()=>p.evaluate(()=>window.fixturePcReceived()),x=>x.length===2,'active PC Complete consumed');
      const after=await log(p,10);
      verifyRow(after,before,{seconds:10,mode:'Pomodoro'});
    });
    for (const order of ['race-earlier-reset','race-gap','race-later-reset']) {
      await scenario(root,order,async(p,reopen)=>{
        const before=await disk(p);
        await dialog(p).waitFor();
        await p.evaluate(()=>window.fixtureFocusWriter.arm(false));
        await btn(p,'Fixture mixed-lane rating').evaluate(element=>element.click());
        await p.clock.runFor(4000);
        const after=await until(()=>disk(p),d=>!d.focusClock.timer.completionModalOpen &&
          d.focusClock.timer.phase==='focus' && d.focusClock.timer.elapsedSeconds===0,'ordered reset persisted');
        const offered=await p.evaluate(()=>window.fixtureFocusWriter.writes());
        assert.ok(offered.length>0);
        if(order==='race-later-reset'){
          verifyRow(after,before,{seconds:10,mode:'Pomodoro'});
          assert.ok(offered.filter(row=>!row.pending).every(row=>row.history.length===2 && row.xp===64));
        } else {
          assert.deepEqual(after.focusHistory,before.focusHistory);
          assert.equal(after.xpPoints,before.xpPoints);
          assert.ok(offered.every(row=>row.history.length===1 && row.xp===4),
            'earlier queued timer intent means no transient measured log or XP');
          assert.equal(await p.getByText('Focus session logged (+60 XP)',{exact:true}).count(),0);
        }
        p=await reopen();
        assert.deepEqual((await disk(p)).focusHistory,after.focusHistory);
        assert.equal((await disk(p)).xpPoints,after.xpPoints);
      });
    }
    console.log('PASS: measured short/full, pause/break, overtime, PC receiver, atomic retry, mixed lanes, and cold IndexedDB');
  } finally {await fs.rm(root,{force:true,recursive:true,maxRetries:5,retryDelay:150});}
})().catch(error=>{console.error(error);process.exitCode=1;});
