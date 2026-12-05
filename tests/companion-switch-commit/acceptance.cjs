const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.COMPANION_COMMIT_ORIGIN || 'http://127.0.0.1:5018';
assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    for(const mode of ['running','paused','fail','stale','authority']){
      const ctx=await browser.newContext({timezoneId:'UTC'});
      await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const p=await ctx.newPage();
      await p.clock.setFixedTime(new Date('2028-02-29T14:03:00Z'));
      await p.goto(origin+'/tests/companion-switch-commit/fixture.html?mode='+mode);
      const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('synthetic-switch-workspace')));
      const live=async()=>JSON.parse(await p.getByTestId('focus').textContent());
      const verify=async expect=>{
        const a=await live(), b=await saved();
        assert.equal(a.enabled,true);
        assert.equal(a.timer.calendarSessionId,expect?'next':'old');
        assert.equal(b.data.focusClock.timer.calendarSessionId,expect?'next':'old');
        assert.equal(a.history.length,expect?1:0);
        assert.equal(b.data.focusHistory.length,expect?1:0);
        assert.ok(expect ? (a.xp===160 || a.xp===190) : a.xp===100); // Desktop may have settled its separate first-focus badge.
        assert.equal(b.data.xpPoints,expect?160:100);
        assert.equal(a.receipts.length,expect?1:0);
        assert.equal(b.data.companionSwitchReceipts?.length??0,expect?1:0);
      };
      if(mode==='stale') await p.getByRole('button',{name:'Move destination'}).click();
      await p.getByRole('button',{name:'Issue paired switch'}).click();
      const success=mode==='running'||mode==='paused';
      const outcome=success?'saved':mode==='fail'?'not-saved':'stale';
      await p.waitForFunction(outcome=>document.querySelector('[data-testid=outcome]')?.textContent===outcome,outcome);
      await verify(success);
      if(success){
        await p.getByRole('button',{name:'Issue paired switch'}).click();
        await p.waitForFunction(()=>document.querySelector('[data-testid=outcome]')?.textContent==='already-saved');
        await verify(true);
      }
      await p.reload();await p.getByTestId('focus').waitFor({state:'attached'});
      await verify(success);
      await ctx.close();
      console.log('PASS rendered focus and exact stored state: '+mode);
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
