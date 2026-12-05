const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const assert = require('node:assert/strict');
const origin=process.env.PIP_CALENDAR_MOVE_ORIGIN || 'http://127.0.0.1:5013';
assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
const style='2028-02-29';
const exact=`@Chemistry Move the calendar event "Synthetic revision session" on ${style} at 09:00 to 14:00 on the same date. #calendar`;
const wire=events=>({contentType:'application/x-ndjson',body:[...events,{type:'done'}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
 try {
  for(const mode of ['save','date','stale','queued','focus','queued-focus','queued-archive','queued-toggle','cancel','refused','duplicate','reload-review','discard','fallback']){
   const ctx=await browser.newContext({timezoneId:'UTC',viewport:{width:1440,height:950},serviceWorkers:'block'});
   const p=await ctx.newPage();
   p.setDefaultTimeout(6500);
   await p.clock.setFixedTime(new Date(['focus','queued-focus'].includes(mode)?'2028-02-29T09:15:00Z':'2028-02-29T08:00:00Z'));
   const requests=[];
   await ctx.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origin)return r.abort();
    if(u.pathname==='/api/study-assistant/status')return r.fulfill({json:{geminiConfigured:true}});
    if(!u.pathname.startsWith('/api/'))return r.fallback();
    if(u.pathname!=='/api/study-assistant/chat')return r.abort();
    const req=r.request().postDataJSON();requests.push(req);
    if(req.studyGeneration==='turn_intent')return r.fulfill(wire([{type:'text',text:JSON.stringify({routingText:'Please change the timing',explicitWrite:true,tool:'update_event',detailed:false,reminder:'none'})}]));
    return r.fulfill(wire([{type:'action',action:'update_event',arguments:{id:'other-session',date:style,startTime:'14:00'}}]));
   });
   const rows=async()=>JSON.parse(await p.getByTestId('calendar-state').textContent());
   try {
    await p.goto(origin+'/tests/pip-calendar-move/fixture.html'+(['discard','duplicate','focus','queued-focus'].includes(mode)?'?fixtureSave='+(mode==='queued-focus'?'focus':mode):''));
    await p.getByTestId('calendar-state').waitFor({state:'attached'});
    const initial=await rows();
    assert.equal(initial.length,mode==='duplicate'?3:2);
    assert.equal(initial[0].startHour,9);
    const prompt=mode==='refused'?exact.replace('at 09:00','at 10:00'):mode==='fallback'?'Could you change the calendar timing?':
      mode==='date'?exact.replace('to 14:00 on the same date','to 2028-03-01 at 14:00'):exact;
    await p.getByRole('textbox',{name:'Message Pip'}).fill(prompt);
    await p.getByRole('button',{name:'Send message',exact:true}).click();
    const review=p.getByRole('region',{name:'Confirm workspace change'});
    if(['refused','duplicate','fallback'].includes(mode)){
      await p.getByText(mode!=='fallback'?/couldn.t identify one matching/:/No change was saved/).first().waitFor({state:'attached'});
      assert.equal(await review.count(),0);
    } else {
      await review.getByText(mode==='date'?/Synthetic revision session.*Chemistry.*09:00 → 2028-03-01, 14:00/:
        /Synthetic revision session.*Chemistry.*09:00 → 2028-02-29, 14:00/).first().waitFor({state:'attached'});
      assert.deepEqual(await rows(),initial,'review cannot mutate the workspace');
      if(mode==='reload-review'){
        await p.reload();
        await p.getByTestId('calendar-state').waitFor({state:'attached'});
        assert.equal(await review.count(),0,'a stale review cannot be replayed after reopening');
      } else if(mode==='cancel'){
        await review.getByRole('button',{name:'Cancel',exact:true}).click();
        await p.getByText(/Cancelled.*no changes were made/).waitFor({state:'attached'});
      } else {
        if(mode==='stale') await p.getByRole('button',{name:'Move reviewed session'}).click();
        if(mode==='focus') {
          await p.getByRole('button',{name:'Start fixture focus'}).click();
          await p.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid=focus-state]').textContent).running);
        }
        if(mode==='queued') await p.getByRole('button',{name:'Queue move and confirm'}).click();
        else if(mode==='queued-focus') await p.getByRole('button',{name:'Queue focus and confirm'}).click();
        else if(mode==='queued-archive') await p.getByRole('button',{name:'Queue archive and confirm'}).click();
        else if(mode==='queued-toggle') await p.getByRole('button',{name:'Queue toggle and confirm'}).click();
        else await review.getByRole('button',{name:'Confirm & Apply'}).click();
        if(['stale','queued','focus','queued-focus','queued-archive','queued-toggle'].includes(mode)) await p.getByText(/No reschedule was applied/).first().waitFor({state:'attached'});
        if(['focus','queued-focus'].includes(mode)) await p.waitForFunction(()=>{
          const timer=JSON.parse(document.querySelector('[data-testid=focus-state]').textContent);
          return timer.running&&timer.calendarSessionId==='old-session';
        });
        if(mode==='discard') await p.getByText(/could not verify that the event was saved/).first().waitFor({state:'attached'});
        if(mode==='save'||mode==='date'){
          await p.getByText(/Moved .* in Chemistry from/).first().waitFor({state:'attached'});
          assert.deepEqual(await rows(),[{...initial[0],startHour:14,...(mode==='date'?{date:'2028-03-01',dayIndex:2}:{})},initial[1]]);
          const planner=p.getByRole('button',{name:'Open event',exact:true});
          await planner.waitFor({state:'attached'});
          await planner.click();
          await p.getByText('Study Planner',{exact:true}).waitFor({state:'attached'});
          await p.getByText('Original room',{exact:true}).waitFor({state:'attached'});
        } else {
          assert.equal(await p.getByRole('button',{name:'Open event',exact:true}).count(),0);
        }
      }
    }
    if(mode!=='fallback')assert.equal(requests.length,0,'recognized moves are local and send no workspace context');
    await p.reload();await p.getByTestId('calendar-state').waitFor({state:'attached'});
    const before=initial[0];
    const expected=mode==='save'?{...before,startHour:14}:
      ['stale','queued','date'].includes(mode)?{...before,date:'2028-03-01',dayIndex:2,startHour:14}:before;
    assert.deepEqual(await rows(),[expected,...initial.slice(1)],'durable exact row and unrelated subject');
    if(['queued-archive','queued-toggle'].includes(mode)) {
      const subjects=JSON.parse(await p.getByTestId('subject-state').textContent());
      assert.ok(subjects.some(([id,archived])=>id==='chemistry'&&archived),'the earlier archive committed on disk');
    }
    console.log('PASS',mode);
   } catch(e){console.error({mode,requests:requests.map(r=>r.studyGeneration),body:(await p.locator('body').textContent()).slice(-4300)});throw e;}
   finally{await ctx.close();}
  }
 } finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
