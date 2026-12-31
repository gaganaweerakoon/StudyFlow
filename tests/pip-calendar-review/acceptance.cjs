const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const origin=process.env.PIP_CALENDAR_REVIEW_ORIGIN || 'http://127.0.0.1:5009';
assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
const wire = events=>({contentType:'application/x-ndjson',body:[...events,{type:'done'}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
const discard=process.env.CALENDAR_DISCARD==='1';
const held=process.env.CALENDAR_HELD==='1';
const unchanged=discard || held || process.env.CALENDAR_UNCHANGED==='1';
const continued=process.env.CALENDAR_EXPECT_BASELINE==='1';
const bulk=process.env.CALENDAR_BULK==='1';
const queued=process.env.CALENDAR_QUEUED==='1';
const split=process.env.CALENDAR_SPLIT==='1';
const action=bulk?'delete_events':'delete_event';
const prompt=bulk?'Delete the two calendar events on 2028-02-29.':'Delete the calendar event "Synthetic revision session" on 2028-02-29 at 09:00.';
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  const ctx=await browser.newContext({timezoneId:'UTC',viewport:{width:1440,height:950},serviceWorkers:'block'});
  const seen=[];
  const p=await ctx.newPage();
  try {
    p.setDefaultTimeout(8000);
    await p.clock.setFixedTime(new Date('2028-02-29T08:00:00Z'));
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==origin) return r.abort();
      if(u.pathname==='/api/study-assistant/status') return r.fulfill({json:{geminiConfigured:true}});
      if(!u.pathname.startsWith('/api/')) return r.fallback();
      if(u.pathname!=='/api/study-assistant/chat') return r.abort();
      const req=r.request().postDataJSON();
      if(req.studyGeneration==='turn_intent'){
        seen.push(['intent',req.allowedTools]);
        return r.fulfill(wire([{type:'text',text:JSON.stringify({routingText:prompt,explicitWrite:true,tool:action,detailed:false,reminder:'none'})}]));
      }
      if(req.prompt!==prompt) return r.fulfill(wire([{type:'text',text:req.prompt?.startsWith('Write')?'Fixture proposal':'[]'}]));
      seen.push(['write',req.allowedTools]);
      const args=(id,hour)=>bulk?{ids:[id],date:'2028-02-29'}:{id,date:'2028-02-29',startTime:hour};
      return r.fulfill(wire(split?[
        {type:'action',action,arguments:args('old-session','09:00')},
        {type:'action',action,arguments:args('other-session','10:00')},
      ]:[{type:'action',action,arguments:bulk?{ids:['old-session','other-session'],date:'2028-02-29'}:args('old-session','09:00')}]));
    });
    const rows=async()=>JSON.parse(await p.getByTestId('calendar-state').textContent());
    await p.goto(origin+'/tests/pip-calendar-review/fixture.html'+(discard?'?fixtureSave=discard':''));
    await p.getByTestId('calendar-state').waitFor({state:'attached'});
    await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    await p.getByRole('textbox',{name:'Message Pip'}).fill(prompt);
    await p.getByRole('button',{name:'Send message',exact:true}).click();
    const review=p.getByRole("region",{name:/Confirm destructive action|Review and approve proposed changes/});
    if(split) {
      await p.getByText(/one deletion batch at a time/).waitFor({state:'attached'});
      assert.equal(await review.count(),0);
      assert.deepEqual((await rows()).map(e=>e.id),['old-session','other-session']);
      await p.reload();
      await p.getByTestId('calendar-state').waitFor({state:'attached'});
      assert.deepEqual((await rows()).map(e=>e.id),['old-session','other-session']);
      assert.ok(seen.some(([kind,tools])=>kind==='write'&&JSON.stringify(tools)===JSON.stringify([action])));
      console.log('PASS separate calendar removal envelopes refused without proposing or deleting anything.');
      return;
    }

    await review.getByText(/2028-02-29 at 09:00/).waitFor({state:'attached'});
    if (queued) {
      await p.getByRole('button',{name:'Queue move and confirm'}).click();
    } else if (!unchanged) {
      await p.getByRole('button',{name:'Move reviewed session'}).click();
      assert.equal((await rows()).find(e=>e.id==='old-session').date,'2028-03-01');
    }
    if(held) {
      await p.getByRole('button',{name:'Hold fixture save fence'}).click();
      await p.getByRole('button',{name:'Release fixture save fence'}).waitFor();
    }
    if (!queued) await review.getByRole('button',{name:'Confirm & Delete'}).click();
    if(held) {
      await p.getByText(/Nothing was removed/).first().waitFor({state:'attached'});
      assert.deepEqual((await rows()).map(e=>e.id),['old-session','other-session']);
      assert.equal(await p.getByText(/Removed “Synthetic revision session”|Removed 2 calendar events/).count(),0);
      await p.getByRole('button',{name:'Release fixture save fence'}).click();
      await p.getByRole('button',{name:'Hold fixture save fence'}).waitFor();
      await p.reload(); await p.getByTestId('calendar-state').waitFor({state:'attached'});
      assert.deepEqual((await rows()).map(e=>e.id),['old-session','other-session']);
      console.log('PASS a held workspace save fence refuses deletion before changing any rows.');
      return;
    }
    if(discard) {
      await p.getByText(/could not verify the calendar removal/).first().waitFor({state:'attached'});
      assert.equal(await p.getByText(/Removed “Synthetic revision session”|Removed 2 calendar events/).count(),0);
      assert.equal((await rows()).some(e=>e.id==='old-session'),false);
      await p.reload();
      await p.getByTestId('calendar-state').waitFor({state:'attached'});
      assert.deepEqual((await rows()).map(e=>e.id),['old-session','other-session']);
      console.log('PASS fulfilled save with no write never earns a success receipt.');
      return;
    }
    if(!unchanged && !continued) {
      await p.getByText(/The calendar event changed/).first().waitFor({state:'attached'});
      await p.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="calendar-state"]').textContent)
        .some(e => e.id === 'old-session' && e.date === '2028-03-01'));
      assert.equal(await p.getByText(/Removed “Synthetic revision session”|Removed 2 calendar events/).count(),0);
    } else {
      await p.getByText(bulk ? /Removed 2 calendar events/ : /Removed “Synthetic revision session”/).first().waitFor({state:'attached'});
      assert.equal((await rows()).find(e=>e.id==='old-session'),undefined);
    }
    assert.equal((await rows()).some(e=>e.id==='other-session'),!(bulk && (unchanged || continued)));
    await p.reload(); await p.getByTestId('calendar-state').waitFor({state:'attached'});
    assert.equal((await rows()).some(e=>e.id==='old-session'),!unchanged && !continued);
    assert.ok(seen.some(([kind,tools])=>kind==='write'&&JSON.stringify(tools)===JSON.stringify([action])));
    console.log(unchanged ? 'PASS unchanged reviewed calendar item(s) removed across reload.' :
      continued ? 'RED stale review removed rescheduled item across reload.' :
      'PASS moved item(s) preserved across reload; no removal receipt.');
  } catch(e) {console.error({seen,body:(await p.locator('body').textContent()).slice(-5400)});throw e;}
  finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
