const assert = require('node:assert/strict');
const {createHash}=require('node:crypto');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const { installFakePc } = require('../companion-binding/fakePc.cjs');

const origin = process.env.COMPANION_SWITCH_ORIGIN || 'http://127.0.0.1:4498';
const startsAt = Date.parse('2028-02-29T14:00:00Z');
const target = 'Planned synthetic Maths';
const old = 'Outgoing synthetic Physics';
const openTimer = page => page.getByRole('region', {name:'Focus timer', exact:true});
const button = (root, name) => root.getByRole('button', {name, exact:typeof name === 'string'});
const nav = page => page.getByRole('navigation', {name:'Android bottom navigation'});
const banner = page => page.getByRole('alert').filter({hasText:'Planned session starting'});

function instrumentSwitch() {
  const pc = window.fixturePc;
  const request = window.StudyFlowPairing.request;
  let staleElement;
  let staleClicked = false;
  let staleDispatches = 0;
  let queueWrites = 0;
  let holdNextPull = false;
  let heldId;
  let heldReply;
  const storage = Object.getPrototypeOf(window.localStorage);
  const write = storage.setItem;
  storage.setItem = function (key, value) {
    if (this === window.localStorage && key.startsWith('studyflow.phone.unsyncedFocus:v2:pair:')) queueWrites += 1;
    return write.call(this, key, value);
  };
  pc.switchQueueWrites = () => queueWrites;
  pc.armOldSwitch = element => { staleElement = element; };
  pc.oldSwitchResult = () => ({staleClicked, staleDispatches});
  pc.holdIdlePull = () => { holdNextPull = true; };
  pc.deferCommandFollowup = () => {
    const timeout = window.setTimeout;
    window.setTimeout = function (callback, delay, ...args) {
      if (delay === 1200) {
        window.setTimeout = timeout;
        // This intentionally stays held until the disposable page closes.
        // The next timed follow-up must not mask the old awaited pull below.
        pc.hasDeferredFollowup = () => true;
        return -1;
      }
      return timeout.call(this, callback, delay, ...args);
    };
  };
  pc.heldIdlePull = () => Boolean(heldReply);
  pc.releaseIdlePull = () => {
    if (!heldReply) throw new Error('No old idle reply is held');
    const detail = heldReply;
    heldId = undefined;
    heldReply = undefined;
    window.dispatchEvent(new CustomEvent('studyflow-pairing-result',{detail}));
  };
  window.addEventListener('studyflow-pairing-result', event => {
    if (event.detail.calendar?.events[0]) event.detail.calendar.events[0].title = 'Planned synthetic Maths';
    if (event.detail.id === heldId) {
      assertIdleFixture(event.detail);
      heldReply = structuredClone(event.detail);
      event.stopImmediatePropagation();
    }
  });
  function assertIdleFixture(detail) {
    if (detail.focus?.timer?.running !== false || detail.focus?.timer?.elapsedSeconds !== 0) {
      throw new Error('Expected one held authoritative idle poll');
    }
  }
  window.StudyFlowPairing.request = (...args) => {
    const element = staleElement;
    staleElement = undefined;
    if (holdNextPull) {
      holdNextPull = false;
      heldId = args[0];
    }
    request(...args);
    if (element) {
      // The fake bridge first queues the native-result event; the first
      // continuation captures the new authenticated PC snapshot, then the
      // second injects the stale click ahead of the React callback refresh.
      queueMicrotask(() => queueMicrotask(() => {
        staleDispatches += 1;
        if (element.isConnected && !element.disabled && element.textContent.includes('Switch & Start')) {
          staleClicked = true;
          element.click();
        }
      }));
    }
  };
}

async function until(get, matches, name) {
  const end = Date.now() + 9000;
  while (Date.now() < end) {
    const result = await get();
    if (matches(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error('Timed out waiting for ' + name);
}

const widget = page => page.evaluate(() => window.fixturePc.widget()?.focus);
const read = (page, key) => page.evaluate(key => localStorage.getItem(key), key);
const queues = (page, binding) => read(page, 'studyflow.phone.unsyncedFocus:v2:pair:' + binding);
const localRun = (page, binding) => read(page, 'studyflow.phone.localFocus:v2:pair:' + binding).then(JSON.parse);
const control = page => page.evaluate(() => window.fixturePc.calls().filter(call => call.type === 'control'));
const calls = page => page.evaluate(() => window.fixturePc.calls());
const queueWrites = page => page.evaluate(() => window.fixturePc.switchQueueWrites());
const pcTimer = (page, details) => page.evaluate(value => window.fixturePc.timer('A', value),details);
const pcOffline = (page, value) => page.evaluate(value => window.fixturePc.offline('A', value), value);
const animationFlush = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function mount(browser, clockAt) {
  const context = await browser.newContext({ viewport:{width:390,height:844}, timezoneId:'UTC', serviceWorkers:'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const blocked = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.fallback();
    blocked.push(url.host);
    return route.abort();
  });
  await page.addInitScript({content:`(${installFakePc.toString()})();(${instrumentSwitch.toString()})();`});
  await page.clock.setFixedTime(new Date(clockAt));
  await page.goto(origin);
  return {context,page,blocked};
}
async function pair(page) {
  await page.evaluate(() => window.fixturePc.select('A'));
  await button(page,'Scan QR code').click();
  await button(page.getByRole('dialog',{name:'StudyFlow permission setup',exact:true}),'Continue for now').click();
  const saved = await until(() => read(page,'studyflow.companion.phone').then(JSON.parse),
    value => value?.userName === 'Fixture PC A', 'synthetic paired PC');
  return saved.focusBinding;
}
async function syncSheet(page) {
  await button(nav(page),'Today').click();
  await button(page,/^PC connection status:/u).click();
  return page.getByRole('dialog',{name:'PC connection & sync',exact:true});
}
async function sync(page) {
  const dialog = await syncSheet(page);
  await button(dialog,'Sync calendar now').click();
  await button(dialog,'Sync calendar now').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
}
function oldPc({isBreak = false, running = true, elapsed = 600} = {}) {
  return { taskTitle:old, calendarSessionId:'outgoing-physics', phase:isBreak ? 'break':'focus',
    running, mode:'Custom', elapsedSeconds:elapsed, totalSeconds:isBreak ? 300:1500,
    secondsLeft:isBreak ? 200:900, startedAtMs:startsAt-600000 };
}
async function assertNoSwitch(page,binding) {
  assert.deepEqual(await control(page), []);
  assert.equal(await queues(page,binding),null);
  assert.equal(await queueWrites(page),0);
  assert.equal(await localRun(page,binding),null);
  assert.equal((await calls(page)).filter(call => call.type === 'upload').length,0);
  assert.doesNotMatch(await page.locator('body').innerText(),/Logged \d+m & started|pending Windows sync|Start request sent/u);
}
function assertExternal(blocked) {
  assert.ok(blocked.every(host => host === 'fonts.googleapis.com'), 'only styling may attempt a blocked external request');
}

async function windowsActive(browser, scenario) {
  const {context,page,blocked} = await mount(browser, startsAt);
  try {
    await pcTimer(page,oldPc(scenario));
    const binding = await pair(page);
    const prompt = banner(page);
    if (process.env.CHECK_UNCHANGED_BASE === '1') {
      await button(prompt,'Switch & Start').click();
      await page.getByText('Logged 10m & started ' + target,{exact:true}).waitFor({state:'attached'});
      assert.deepEqual(await control(page),[{type:'control',pc:'A',command:'start',sessionId:'fake-A'}]);
      await until(() => widget(page), value => value?.title === old && value.running, 'unchanged PC mirror');
      assert.equal(await queues(page,binding),null);
      return;
    }
    await prompt.getByText(target,{exact:true}).waitFor({state:'attached'});
    await prompt.getByText('Switch on your PC',{exact:true}).waitFor({state:'attached'});
    assert.equal(await button(prompt,'Switch & Start').count(),0);
    assert.equal(await prompt.getByRole('button',{name:'Switch on your PC',exact:true}).count(),0);
    await until(() => widget(page), value => value?.title === old && value.phase === scenario.mirror, scenario.mirror);
    await assertNoSwitch(page,binding);

    if (scenario.mirror === 'focus') {
      // Cold load with unchanged fake Windows state must again show guidance,
      // never a success message or a newly manufactured local session.
      await page.reload();
      await banner(page).getByText('Switch on your PC',{exact:true}).waitFor({state:'attached'});
      await assertNoSwitch(page,binding);
      await pcOffline(page,true);
      await sync(page);
      await banner(page).getByText('Reconnect to switch',{exact:true}).waitFor({state:'attached'});
      assert.equal(await button(banner(page),'Switch & Start').count(),0);
      await assertNoSwitch(page,binding);
    }
    await button(banner(page),'Stay').click();
    await prompt.waitFor({state:'hidden'});
    await assertNoSwitch(page,binding);
    assertExternal(blocked);
  } finally { await context.close(); }
}

async function windowsReceipts(browser, deny=false) {
  const {context,page,blocked}=await mount(browser,startsAt);
  try{
    await pcTimer(page,oldPc());
    await page.evaluate(deny=>{
      const bridge=window.StudyFlowPairing;
      window.fixturePc.requestedSwitch=null;
      window.fixturePc.fixtureReceipt=null;
      window.addEventListener('studyflow-pairing-result', event=>{
        const reply=event.detail;
        if(reply.calendar?.events[0]) reply.calendar.events[0].focusSwitchFingerprint='a'.repeat(64);
        if(reply.focus){
          reply.focus.focusSwitchVersion=1;
          reply.focus.focusSwitchAuthority='a9e4fbf9-272c-4b78-9273-dbf0cd17f693:0';
          reply.focus.focusSwitchReceipts=window.fixturePc.fixtureReceipt?[window.fixturePc.fixtureReceipt]:[];
        }
      });
      bridge.controlScoped=()=>{throw Error('Unexpected ordinary control');};
      bridge.switchFocus=(id,endpoint,token,payload)=>{
        if(token!=='fixture-token-A' || JSON.parse(endpoint).pin!=='fixture-pin-A') throw Error('Wrong fixture binding');
        if(window.fixturePc.requestedSwitch) throw Error('Duplicate switch command');
        window.fixturePc.requestedSwitch=JSON.parse(payload);
        queueMicrotask(()=>window.dispatchEvent(new CustomEvent('studyflow-pairing-result',{detail:deny?{id,error:'Synthetic denied lease'}:{id,accepted:true}})));
      };
    },deny);
    const binding=await pair(page);
    const action=button(banner(page),'Switch on Windows');
    await action.click();
    if (deny) {
      await page.getByText('Could not confirm the switch. Check the timer on your PC before trying again.',{exact:true}).waitFor({state:'attached'});
      assert.equal(await page.getByText('Switched to '+target+' on Windows.',{exact:true}).count(),0);
      assert.equal((await widget(page)).title,old);
      assert.equal(await queues(page,binding),null);
      assert.deepEqual(await control(page),[]);
      assertExternal(blocked);
      return;
    }
    await button(banner(page),'Waiting for Windows…').waitFor();
    assert.equal(await button(banner(page),'Waiting for Windows…').isEnabled(),false);
    assert.equal(await page.getByText('Switched to '+target+' on Windows.',{exact:true}).count(),0);
    const request=await page.evaluate(()=>window.fixturePc.requestedSwitch);
    assert.equal(request.outgoing.startedAtMs,startsAt-600000);
    assert.deepEqual(request.target,{id:'fake-A',startAtMs:startsAt,durationMinutes:60,fingerprint:'a'.repeat(64)});
    const canonical=x=>x&&typeof x==='object'?(Array.isArray(x)?x.map(canonical):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]))):x;
    const hash=createHash('sha256').update(JSON.stringify(canonical(request))).digest('hex');
    const receipt={id:request.id,targetId:'fake-A',targetStartAtMs:startsAt,newRunStartedAtMs:startsAt+1,loggedHistoryId:'pc-switch-'+request.id,requestHash:hash};
    const previousPolls=(await calls(page)).filter(x=>x.type==='authenticated').length;
    await page.evaluate(receipt=>{window.fixturePc.fixtureReceipt={...receipt,requestHash:'0'.repeat(64)};},receipt);
    await until(()=>calls(page),v=>v.filter(x=>x.type==='authenticated').length>previousPolls,'wrong-receipt poll');
    assert.equal(await page.getByText('Switched to '+target+' on Windows.',{exact:true}).count(),0);
    await page.evaluate(receipt=>{
      window.fixturePc.fixtureReceipt=receipt;
      window.fixturePc.timer('A',{mode:'Custom',phase:'focus',running:true,secondsLeft:3600,totalSeconds:3600,
        elapsedSeconds:0,subjectId:'subject-A',taskTitle:'Planned synthetic Maths',calendarSessionId:'fake-A',
        startedAtMs:receipt.newRunStartedAtMs});
    },receipt);
    await page.getByText('Switched to '+target+' on Windows.',{exact:true}).waitFor({state:'attached'});
    await until(()=>widget(page),v=>v?.title===target&&v?.running,'confirmed Windows mirror');
    assert.equal(await queues(page,binding),null);
    assert.deepEqual(await control(page),[]);
    assertExternal(blocked);
  } finally {await context.close();}
}

async function idleStart(browser) {
  const {context,page,blocked} = await mount(browser,startsAt);
  try {
    const binding = await pair(page);
    await until(() => widget(page), value => value?.phase === 'idle' && value?.title === 'Fixture A idle', 'authoritative idle desktop');
    assert.equal(await banner(page).count(),0);
    await button(nav(page),'Calendar').click();
    await button(page.locator('main'),'Today').click();
    await button(page,/^Planned synthetic Maths, study,/u).click();
    await button(page.getByRole('dialog',{name:target,exact:true}),'Start focus timer').click();
    await page.getByText('Start request sent to PC',{exact:true}).waitFor({state:'attached'});
    assert.deepEqual(await control(page),[{type:'control',pc:'A',command:'start',sessionId:'fake-A'}]);
    assert.equal(await queues(page,binding),null);
    assert.doesNotMatch(await page.locator('body').innerText(),/Logged \d+m & started/u);
    assertExternal(blocked);
  } finally { await context.close(); }
}

async function ownedSwitch(browser, mode) {
  const {context,page,blocked} = await mount(browser, startsAt-180000);
  try {
    const binding = await pair(page);
    await until(() => widget(page), value => value?.phase === 'idle' && value?.title === 'Fixture A idle', 'initial authoritative idle');
    await pcOffline(page,true);
    await sync(page);
    await button(nav(page),'Focus').click();
    await page.getByRole('tab',{name:'Custom',exact:true}).click();
    await page.getByLabel('Subject',{exact:true}).fill('Original phone-owned focus');
    await button(page,/^Start custom timer/u).click();
    await openTimer(page).getByRole('heading',{name:'Original phone-owned focus',exact:true}).waitFor({state:'attached'});
    const own = await until(() => localRun(page,binding), value => value?.focus?.origin === 'phone','locally persisted phone run');
    await page.clock.setFixedTime(new Date(startsAt));
    await banner(page).getByText(target,{exact:true}).waitFor({state:'attached'});
    await until(() => localRun(page,binding), value => value?.focus?.elapsedActiveSeconds >= 120,'genuine local elapsed time');
    if (mode === 'older-idle' || mode === 'equal-idle') {
      await pcOffline(page,false);
      await sync(page);
      await button(banner(page),'Switch & Start').waitFor();
      const dialog = await syncSheet(page);
      await page.evaluate(() => window.fixturePc.holdIdlePull());
      await button(dialog,'Sync calendar now').click();
      await page.waitForFunction(() => window.fixturePc.heldIdlePull());
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});

      // Real Calendar Start traverses the normal command transport; the
      // fixture then returns a paused authoritative PC snapshot before the
      // older (or ambiguous equal-time) idle pull response completes.
      if (mode === 'older-idle') await page.clock.setFixedTime(new Date(startsAt+1000));
      await page.evaluate(() => window.fixturePc.deferCommandFollowup());
      await pcTimer(page,oldPc({running:false}));
      await button(nav(page),'Calendar').click();
      await button(page.locator('main'),'Today').click();
      await button(page,/^Planned synthetic Maths, study,/u).click();
      await button(page.getByRole('dialog',{name:target,exact:true}),'Start focus timer').click();
      await banner(page).getByText('Switch on your PC',{exact:true}).waitFor({state:'attached'});
      await page.waitForFunction(() => window.fixturePc.hasDeferredFollowup?.());

      const sent = await control(page);
      assert.deepEqual(sent,[{type:'control',pc:'A',command:'start',sessionId:'fake-A'}]);
      const syncCount = (await calls(page)).filter(call => call.type === 'upload').length;
      await page.evaluate(() => window.fixturePc.releaseIdlePull());
      await until(() => calls(page), all => all.filter(call => call.type === 'upload').length > syncCount,
        'old idle response consumed by the real pull');
      await animationFlush(page);
      assert.equal(await banner(page).getByText('Switch on your PC',{exact:true}).count(),1,
        'delayed idle cannot unlock the switch after a more recent or same-time engaged PC snapshot');
      assert.equal(await button(banner(page),'Switch & Start').count(),0);
      assert.deepEqual(await control(page),sent,'delayed idle cannot restore the switch button or send another command');
      assert.equal(await queueWrites(page),0);
      assert.equal(await queues(page,binding),null);
      assert.equal((await localRun(page,binding)).focus.localRunId,own.focus.localRunId);
    } else if (mode === 'idle-connected') {
      await pcOffline(page,false);
      await sync(page);
      await button(banner(page),'Switch & Start').click();
      await page.getByText('Start request sent to PC',{exact:true}).waitFor({state:'attached'});
      assert.deepEqual(await control(page),[{type:'control',pc:'A',command:'start',sessionId:'fake-A'}]);
      const queue = JSON.parse(await queues(page,binding));
      assert.deepEqual(queue.map(record => [record.id,record.state]),[[own.focus.localRunId,'completed']]);
      assert.equal(await queueWrites(page),1);
      assert.doesNotMatch(await page.locator('body').innerText(),/Logged \d+m & started/u);
    } else if (mode !== 'local') {
      await pcOffline(page,false);
      if (mode === 'connected') {
        // First reconnect with an authoritative idle snapshot, leaving the
        // phone timer unacknowledged as the banner's visible current run.
        await sync(page);
      }
      // Otherwise we exercise the older offline-rendered callback during
      // reconnect, after Windows proof has changed but before React commits.
      await button(banner(page),'Switch & Start').waitFor();
      const promptButton = button(banner(page),'Switch & Start');
      await pcTimer(page,oldPc({running:false}));
      const dialog = await syncSheet(page);
      await promptButton.evaluate(element => window.fixturePc.armOldSwitch(element));
      await button(dialog,'Sync calendar now').click();
      await button(dialog,'Sync calendar now').waitFor();
      await page.keyboard.press('Escape');
      await animationFlush(page);
      await banner(page).getByText('Switch on your PC',{exact:true}).waitFor({state:'attached'});
      assert.deepEqual(await page.evaluate(() => window.fixturePc.oldSwitchResult()), {staleClicked:true,staleDispatches:1});
      assert.deepEqual(await control(page),[]);
      assert.equal(await queueWrites(page),0);
      assert.equal(await queues(page,binding),null);
      assert.equal((await localRun(page,binding)).focus.localRunId,own.focus.localRunId);
      // Expected ordinary active-phone sync may occur when refreshing calendar,
      // but a Switch must never produce a completed transfer in this race.
      assert.ok((await calls(page)).filter(call => call.type === 'upload').every(call => call.record.state !== 'completed'));
      assert.doesNotMatch(await page.locator('body').innerText(),/Logged \d+m & started|Start request sent/u);
    } else {
      await button(banner(page),'Switch & Start').click();
      await page.getByText(/^Logged [2-3]m & started Planned synthetic Maths$/u).waitFor({state:'attached'});
      await until(() => widget(page), value => value?.title === target && value?.phase === 'focus','new phone-owned timer');
      const after = await until(() => localRun(page,binding),
        value => value?.focus?.sessionId === 'fake-A', 'new persisted phone run for exact scheduled block');
      assert.notEqual(after.focus.localRunId,own.focus.localRunId);
      assert.equal(after.focus.origin,'phone');
      assert.deepEqual(await control(page),[]);
      const queue = JSON.parse(await queues(page,binding));
      assert.equal(await queueWrites(page),1);
      assert.deepEqual(queue.map(record => [record.id,record.title,record.state]),[[own.focus.localRunId,'Original phone-owned focus','completed']]);
      assert.equal((await calls(page)).filter(call => call.type === 'upload').length,0);
    }
    assertExternal(blocked);
  } finally { await context.close(); }
}

(async()=>{
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    if(process.env.CHECK_SWITCH_RECEIPTS==='1'){
      await windowsReceipts(browser);
      await windowsReceipts(browser,true);
      console.log('PASS Android native-bridge fixture: queued and wrong receipt are not success; exact current receipt confirms the switch.');
      return;
    }
    await windowsActive(browser,{mirror:'focus'});
    if (process.env.CHECK_UNCHANGED_BASE === '1') {
      console.log('REPRO: actual Android banner reports logged and switched after only one ordinary Start; outgoing PC timer remains.');
      return;
    }
    await windowsActive(browser,{mirror:'paused',running:false,elapsed:0});
    await windowsActive(browser,{mirror:'break',isBreak:true});
    await windowsActive(browser,{mirror:'break_paused',isBreak:true,running:false});
    await idleStart(browser);
    await ownedSwitch(browser,'local');
    await ownedSwitch(browser,'idle-connected');
    await ownedSwitch(browser,'connected');
    await ownedSwitch(browser,'reconnecting');
    await ownedSwitch(browser,'older-idle');
    await ownedSwitch(browser,'equal-idle');
    console.log('PASS actual Android web: connected PC focus/paused/break/break-paused guide without writes, cold and offline preserve mirror protection, authoritative idle ordinary Start and offline phone Switch work, and stale pre-repaint Switch rechecks the newly engaged PC proof, which older/equal overlapping idle replies cannot undo.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
