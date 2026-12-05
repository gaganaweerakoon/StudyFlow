const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.COMPANION_COMMIT_ORIGIN || 'http://127.0.0.1:5018';
assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
const at=Date.parse('2028-02-29T14:03:00Z');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    const fixture=async mode=>{
      const ctx=await browser.newContext({timezoneId:'UTC'});
      await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const p=await ctx.newPage();
      const live=async()=>JSON.parse(await p.getByTestId('focus').textContent());
      const launch=()=>p.goto(origin+'/tests/companion-switch-commit/fixture.html?mode='+mode);
      return {ctx,p,live,launch};
    };
    for(const success of [false,true]){
      const {ctx,p,live,launch}=await fixture(success?'heldSaved':'heldFail');
      await p.clock.install({time:new Date(at)});
      await p.clock.pauseAt(new Date(at+5000));
      await launch();
      await p.getByRole('button',{name:'Issue paired switch'}).click();
      await p.waitForFunction(()=>window.fixtureSwitchAtWrite===true);
      const before=(await live()).timer;
      await p.clock.runFor(8000);
      await p.evaluate(()=>window.fixtureReleaseSwitchWrite());
      await p.getByTestId('outcome').getByText(success?'saved':'not-saved',{exact:true}).waitFor({state:'attached'});
      await p.clock.runFor(2000);
      const after=await live();
      assert.equal(after.timer.calendarSessionId,success?'next':'old');
      assert.equal(after.timer.running,true);
      if(success){
        assert.equal(after.history.length,1);
        assert.ok(after.history[0].durationMinutes >= before.elapsedSeconds/60);
        assert.ok(after.timer.elapsedSeconds >= 9 && after.timer.elapsedSeconds <= 11,'new timer counts only from its committed start');
      }else{
        assert.equal(after.history.length,0);
        assert.ok(after.timer.elapsedSeconds >= before.elapsedSeconds+9,'a denied save never loses elapsed old timer time');
      }
      await ctx.close();
    }
    for(const auth of [false,true]){
      const {ctx,p,live,launch}=await fixture('nativegate');
      await p.clock.setFixedTime(new Date(at));
      await p.addInitScript(auth=>{
        window.isTauri=true;window.nativeQueue=[];window.requestTrace=[];
        window.__TAURI_INTERNALS__={invoke:async(_name,args)=>{
          window.requestTrace.push(args.action);
          if(args.action==='publish') {
            if(args.focus?.timer.calendarSessionId==='next' && !window.releaseNewFrame) {
              return new Promise(resolve=>{window.heldNewFrame=()=>{window.nativePublished=args.focus;resolve(null);};});
            }
            window.nativePublished=args.focus;
          }
          if(args.action==='focus_commands')return window.nativeQueue.splice(0);
          if(args.action==='claim_focus_switch')return window.claimFixture;
          if(args.action==='authorize_focus_switch')return auth;
          return null;
        }};
      },auth);
      await launch();
      await p.waitForFunction(()=>Boolean(window.syntheticFocusSwitch?.authority));
      await p.evaluate(()=>{
        const fixture=window.syntheticFocusSwitch;
        const t=fixture.inspect().data.focusClock.timer;
        window.claimFixture={request:{id:'67759274-9aaa-443c-9779-c05ac66c914b',authority:fixture.authority,
          outgoing:{startedAtMs:t.startedAtMs,calendarSessionId:'old',phase:'focus',running:true},target:fixture.target},
          expiresAtMs:Date.now()+10000};
        window.nativeQueue.push({action:'focus_switch',leaseId:'12345678-1234-1234-1234-123456789012'},{action:'pause',sessionId:'old'});
      });
      await p.waitForFunction(()=>window.requestTrace.includes('finish_focus_switch'));
      const result=await live();
      assert.equal(result.timer.calendarSessionId,auth?'next':'old');
      assert.equal(result.timer.running,true,'a mixed legacy batch cannot pause either timer');
      assert.equal(result.history.length,auth?1:0);
      assert.equal(result.receipts.length,auth?1:0);
      if(auth) {
        await p.waitForFunction(()=>Boolean(window.heldNewFrame));
        const staleReset=()=>p.evaluate(()=>{
          const {outgoing,authority}=window.claimFixture.request;
          window.nativeQueue.push({action:'reset',sessionId:'',scope:{authority,...outgoing}});
        });
        await staleReset();
        await p.waitForFunction(()=>window.nativeQueue.length===0);
        assert.equal((await live()).timer.running,true,'old scope cannot stop new timer before publish');
        await p.evaluate(()=>{window.releaseNewFrame=true;window.heldNewFrame();});
        await staleReset();
        await p.waitForFunction(()=>window.nativeQueue.length===0);
        assert.equal((await live()).timer.running,true,'old scope cannot stop new timer after publish');
        await p.evaluate(()=>{
          const {timer,focusSwitchAuthority:authority}=window.nativePublished;
          window.nativeQueue.push({action:'pause',sessionId:'',scope:{authority,
            startedAtMs:timer.startedAtMs,calendarSessionId:timer.calendarSessionId,phase:timer.phase,running:timer.running}});
        });
        await p.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid=focus]').textContent).timer.running===false);
        const afterPause=await live();
        assert.equal(afterPause.timer.calendarSessionId,'next');
        assert.equal(afterPause.history.length,1);
      }
      await ctx.close();
    }
    console.log('PASS held-write clock accounting, final native authorization denial, and old unscoped commands fenced.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
