// Two production React entry points connected by a synthetic, loopback bridge.
// Rust pinned TLS leasing and Kotlin compilation are verified separately.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const {installFakePc}=require('../companion-binding/fakePc.cjs');
const mobile=process.env.COMPANION_SWITCH_ORIGIN || 'http://127.0.0.1:4498';
const desktop=process.env.COMPANION_COMMIT_ORIGIN || 'http://127.0.0.1:5018';
const now=Date.parse('2028-02-29T14:03:00Z');
for(const url of [mobile,desktop]) assert.match(url,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    const newSide=async origin=>{
      const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'UTC'});
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const page=await context.newPage();
      await page.clock.setFixedTime(new Date(now));
      return page;
    };
    const pc=await newSide(desktop);
    await pc.goto(desktop+'/tests/companion-switch-commit/fixture.html?mode=paused');
    await pc.waitForFunction(()=>Boolean(window.syntheticFocusSwitch));
    const pcInfo=()=>pc.evaluate(()=>({target:window.syntheticFocusSwitch.target,authority:window.syntheticFocusSwitch.authority,stored:window.syntheticFocusSwitch.inspect()}));
    const initial=await pcInfo();
    const phone=await newSide(mobile);
    let received, finish, desktopOutcome;
    const permit=new Promise(resolve=>{finish=resolve;});
    await phone.exposeFunction('fixtureInvokeDesktopSwitch', async req=>{
      if(received) throw Error('duplicate transport command');
      received=req;
      await permit;
      desktopOutcome=await pc.evaluate(req=>window.syntheticFocusSwitch.commit(req),req);
      return desktopOutcome;
    });
    await phone.exposeFunction('fixtureReadDesktop',pcInfo);
    await phone.addInitScript({content:'('+installFakePc.toString()+')();'});
    await phone.goto(mobile);
    await phone.evaluate(initial=>{
      const bridge=window.StudyFlowPairing;
      const old=initial.stored.data.focusClock.timer;
      window.fixturePc.timer('A',old);
      let pending=null;
      window.addEventListener('studyflow-pairing-result',e=>{
        const reply=e.detail;
        const event=reply.calendar?.events[0];
        if(event)Object.assign(event,{id:initial.target.id,title:'Synthetic next',subjectId:'math',
          startAt:new Date(initial.target.startAtMs).toISOString(),focusSwitchFingerprint:initial.target.fingerprint});
        if(reply.focus){reply.focus.focusSwitchVersion=1;reply.focus.focusSwitchAuthority=initial.authority;}
      });
      const ordinaryRequest=bridge.request;
      const emit=(id,reply)=>window.dispatchEvent(new CustomEvent('studyflow-pairing-result',{detail:{id,...reply}}));
      bridge.request=(id,endpoint,token)=>{
        if(!token)return ordinaryRequest(id,endpoint,token);
        if(token!=='fixture-token-A' || JSON.parse(endpoint).pin!=='fixture-pin-A')throw Error('wrong synthetic binding');
        void window.fixtureReadDesktop().then(current=>emit(id,{
          serverNowMs:Date.now(), userName:'Fixture PC A',
          calendar:{revision:1,paired:true,events:[{id:initial.target.id,title:'Synthetic next',subjectId:'math',type:'study',
            startAt:new Date(initial.target.startAtMs).toISOString(),durationMinutes:60,focusSwitchFingerprint:initial.target.fingerprint}]},
          focus:{...current.stored.data.focusClock,
          focusSwitchVersion:1,focusSwitchAuthority:current.authority,focusSwitchReceipts:current.stored.data.companionSwitchReceipts??[],
        }}));
      };
      bridge.control=()=>{throw Error('v1 controls must not fall back to unscoped');};
      bridge.controlScoped=(id,endpoint,token,command,sessionId,raw)=>{
        if(token!=='fixture-token-A' || JSON.parse(endpoint).pin!=='fixture-pin-A')throw Error('wrong synthetic binding');
        window.fixtureOrdinaryControl={command,sessionId,scope:JSON.parse(raw)};
        void window.fixtureReadDesktop().then(current=>emit(id,{accepted:true,serverNowMs:Date.now(),
          focus:{...current.stored.data.focusClock,focusSwitchVersion:1,focusSwitchAuthority:current.authority}}));
      };
      bridge.switchFocus=(id,endpoint,token,raw)=>{
        if(token!=='fixture-token-A' || JSON.parse(endpoint).pin!=='fixture-pin-A')throw Error('wrong synthetic binding');
        pending=window.fixtureInvokeDesktopSwitch(JSON.parse(raw));
        void pending.catch(()=>{});
        queueMicrotask(()=>emit(id,{accepted:true}));
      };
      window.fixturePc.select('A');
    },initial);
    await phone.getByRole('button',{name:'Scan QR code'}).click();
    await phone.getByRole('button',{name:'Continue for now'}).click();
    const banner=phone.getByRole('alert').filter({hasText:'Planned session starting'});
    await banner.getByRole('button',{name:'Switch on Windows',exact:true}).waitFor({timeout:6000}).catch(async error=>{console.error({body:(await phone.locator('body').textContent()).slice(-4700),fixture:await phone.evaluate(()=>({calls:window.fixturePc.calls().map(c=>c.type),widget:window.fixturePc.widget()?.focus}))});throw error;});
    await banner.getByRole('button',{name:'Switch on Windows',exact:true}).click();
    await banner.getByRole('button',{name:'Waiting for Windows…',exact:true}).waitFor();
    assert.equal(await phone.getByText('Switched to Synthetic next on Windows.',{exact:true}).count(),0);
    assert.equal((await pcInfo()).stored.data.focusHistory.length,0);
    finish();
    await phone.getByText('Switched to Synthetic next on Windows.',{exact:true}).waitFor({state:'attached',timeout:12000}).catch(async error=>{console.error({desktopOutcome,received,actual:(await pcInfo()).stored.data.companionSwitchReceipts,body:(await phone.locator('body').textContent()).slice(-3300)});throw error;});
    assert.deepEqual(received.target,initial.target);
    const result=await pcInfo();
    assert.equal(result.stored.data.focusClock.timer.calendarSessionId,'next');
    assert.equal(result.stored.data.focusHistory.length,1);
    assert.equal(result.stored.data.focusHistory[0].calendarSessionId,'old');
    assert.equal(result.stored.data.companionSwitchReceipts[0].id,received.id);
    if (!await phone.getByRole('button',{name:'Pause',exact:true}).isVisible().catch(()=>false)) {
      await phone.getByRole('button',{name:'Focus',exact:true}).last().click();
    }
    await phone.getByRole('button',{name:'Pause',exact:true}).click();
    await phone.waitForFunction(()=>Boolean(window.fixtureOrdinaryControl));
    const command=await phone.evaluate(()=>window.fixtureOrdinaryControl);
    assert.equal(command.command,'pause');
    assert.deepEqual(command.scope,{authority:initial.authority,startedAtMs:result.stored.data.focusClock.timer.startedAtMs,
      calendarSessionId:'next',phase:'focus',running:true});
    await pc.reload();
    await pc.waitForFunction(()=>Boolean(window.syntheticFocusSwitch));
    assert.equal((await pcInfo()).stored.data.focusHistory.length,1);
    console.log('PASS the real Android web entry claims success only after the mounted desktop writer saves and returns exact proof.');
  } finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
