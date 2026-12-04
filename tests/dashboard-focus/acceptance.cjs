const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.DASHBOARD_FOCUS_ORIGIN||'http://127.0.0.1:4935';
const red=process.env.DASHBOARD_FOCUS_BASELINE==='1';
const now=new Date('2028-02-29T10:00:05Z');
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const state=p=>p.getByTestId('focus-fixture-state').textContent().then(JSON.parse);
const schedule=p=>p.locator('section').filter({has:p.getByRole('heading',{name:"Today's Study Schedule",exact:true})});
const physics=p=>button(schedule(p).getByText(/PHY · 105 min/u).locator('../..').locator('..'),'Focus');
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('studyflow-browser-workspaces',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result,tx=db.transaction('account-workspaces','readonly');
    const row=tx.objectStore('account-workspaces').get('synthetic-dashboard-focus-browser');
    tx.oncomplete=()=>{db.close();resolve(row.result);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function until(read,check,label){
  for(let i=0;i<130;i++){
    const value=await read();if(check(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Expected '+label);
}
async function fresh(br,fn,scenario='',freeze=false){
  const profile=await br.newContext({timezoneId:'UTC',locale:'en-US',viewport:{width:1440,height:1050},serviceWorkers:'block'});
  const calls=[];
  await profile.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.startsWith('/api/')){
      calls.push(url.pathname);
      if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:false}});
      return route.abort();
    }
    return route.fallback();
  });
  const p=await profile.newPage();
  p.setDefaultTimeout(10000);
  if(freeze){
    await p.clock.install({time:new Date(now.getTime()-1000)});
    await p.clock.pauseAt(now);
  }else await p.clock.setFixedTime(now);
  await p.goto(origin+'/tests/dashboard-focus/fixture.html?case='+encodeURIComponent(scenario));
  await p.getByTestId('focus-fixture-state').waitFor({state:'attached'});
  if((await state(p)).route!=='dashboard')await button(p,'Fixture dashboard').click({force:true});
  await physics(p).waitFor();
  try{await fn(p);assert.ok(calls.every(path=>path==='/api/study-assistant/status'),'no outbound model/write call');}
  finally{await profile.close();}
}
async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({args:['--no-sandbox']});
  try{
    if(red){
      await fresh(br,async p=>{
        await physics(p).click();
        const wrong=await until(()=>state(p),s=>s.route==='focus'&&s.timer.running,'old navigation and timer');
        assert.equal(wrong.timer.calendarSessionId,'maths-event');
        assert.equal(wrong.timer.subjectId,'synthetic-maths');
        await button(p,'Fixture dashboard').click();
        await physics(p).click();
        const paused=await until(()=>state(p),s=>s.route==='focus'&&!s.timer.running,'unrelated timer paused');
        assert.equal(paused.timer.calendarSessionId,'maths-event');
        console.log('RED clicked active Physics row starts same-title Maths, then pauses that unrelated timer.');
      });
      return;
    }
    await fresh(br,async p=>{
      const before=await state(p);
      const protectedRow=schedule(p).getByText('Protected sleep row',{exact:true}).locator('../../..');
      assert.equal(await button(protectedRow,'Focus').count(),0);
      assert.equal(await button(schedule(p).getByText('Later study block',{exact:true}).locator('../../..'),'Focus').count(),0);
      assert.equal(await schedule(p).getByText('Noncounting row',{exact:true}).count(),0);
      await physics(p).click();
      const adopted=await until(()=>state(p),s=>s.route==='focus'&&s.timer.running,'chosen active Physics row starts');
      assert.deepEqual([adopted.timer.calendarSessionId,adopted.timer.subjectId,adopted.timer.startedAtMs,
        adopted.timer.totalSeconds,adopted.timer.secondsLeft],['physics-event','synthetic-physics',now.getTime(),4495,4495]);
      for(const key of ['tasks','goals','calendar','history'])assert.deepEqual(adopted[key],before[key]);
      const saved=await until(()=>disk(p),row=>row?.data.focusClock?.timer.calendarSessionId==='physics-event','exact stored timer');
      assert.deepEqual(JSON.parse(JSON.stringify(saved.data.focusClock.timer)),adopted.timer);
      console.log('PASS matching titles retain clicked Physics identity and 4495s, not auto-current Maths; upcoming/protected not actionable.');
    });
    for(const scenario of ['running','paused','break','rating']){
      await fresh(br,async p=>{
        const before=await state(p),saved=await disk(p);
        assert.equal(before.timer.calendarSessionId,'maths-event');
        assert.deepEqual([before.timer.running,before.timer.phase,before.timer.elapsedSeconds,before.timer.completionModalOpen],({
          running:[true,'focus',20,false],paused:[false,'focus',0,false],
          break:[true,'break',20,false],rating:[false,'focus',20,true],
        })[scenario]);
        // A modal can cover the old button during rating; execute that exact DOM callback too.
        if(scenario==='rating')await physics(p).evaluate(el=>el.click());else await physics(p).click();
        const after=await until(()=>state(p),s=>s.toasts.some(toast=>/Finish, dismiss or reset the current focus session/u.test(toast.text)),'busy guidance');
        assert.deepEqual(after.timer,before.timer);
        assert.equal(after.route,'dashboard');
        assert.deepEqual(after.history,before.history);
        assert.deepEqual(await disk(p),saved);
        console.log('PASS '+scenario+' row request leaves original exact timer, route, history and disk unchanged.');
      },scenario);
    }
    await fresh(br,async p=>{
      const before=await state(p),saved=await disk(p);
      await p.clock.setSystemTime(new Date('2028-02-29T11:15:00Z'));
      await physics(p).evaluate(el=>el.click());
      const after=await until(()=>state(p),s=>s.toasts.some(toast=>/Only in-progress study blocks/u.test(toast.text)),'expired-row guidance');
      assert.equal(after.route,'dashboard');
      assert.deepEqual(after.timer,before.timer);
      assert.deepEqual(await disk(p),saved);
      console.log('PASS stale visible row clicked at its exclusive end cannot start, navigate, write or substitute.');
    },'',true);
    await fresh(br,async p=>{
      const row=schedule(p).getByText('Exact recurring Physics',{exact:true}).locator('../../..');
      await button(row,'Focus').click();
      const info=await until(()=>state(p),s=>s.route==='focus'&&s.timer.running,'chosen recurring occurrence starts');
      assert.deepEqual([info.timer.calendarSessionId,info.timer.subjectId,info.timer.totalSeconds],
        ['legacy-series-42-2028-02-29','synthetic-physics',3595]);
      console.log('PASS exact projected local recurring occurrence uses its own ID and remaining 3595s.');
    },'recurring');
    await fresh(br,async p=>{
      await button(p,'Fixture queue original timer, click Physics').click();
      const info=await until(()=>state(p),s=>s.timer.running&&s.toasts.some(toast=>/Finish, dismiss or reset the current focus session/u.test(toast.text)),'earlier timer and busy guidance');
      assert.equal(info.route,'dashboard');
      assert.equal(info.timer.calendarSessionId,'maths-event');
      const saved=await until(()=>disk(p),row=>row?.data.focusClock?.timer.calendarSessionId==='maths-event','only earlier timer persisted');
      assert.equal(saved.data.focusClock.timer.subjectId,'synthetic-maths');
      assert.ok((await p.evaluate(()=>window.fixtureOfferedFocusEvents())).every(id=>id!=='physics-event'));
      console.log('PASS earlier queued original timer wins without transient Physics persistence or navigation.');
    });
    await fresh(br,async p=>{
      await button(p,'Start quick focus timer').click();
      const info=await until(()=>state(p),s=>s.timer.running,'global Quick Start');
      assert.equal(info.timer.calendarSessionId,'maths-event');
      assert.equal(info.route,'dashboard');
      await button(p,'Pause quick focus timer').click();
      await until(()=>state(p),s=>!s.timer.running,'global Quick Pause');
      console.log('PASS separate Quick-Start still picks and pauses auto-current Maths, as designed.');
    });
  }finally{await br.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
