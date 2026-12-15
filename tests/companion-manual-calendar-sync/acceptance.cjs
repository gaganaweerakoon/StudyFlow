const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const {installFakePc}=require('../companion-binding/fakePc.cjs');
const origin=process.env.COMPANION_MANUAL_SYNC_ORIGIN||'http://127.0.0.1:4974';
const red=process.env.MANUAL_CALENDAR_SYNC_BASELINE==='1';
const partialRed=process.env.MANUAL_CALENDAR_UPLOAD_BASELINE==='1';
const start=Date.parse('2028-02-29T10:00:00Z');
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const nav=p=>p.getByRole('navigation',{name:'Android bottom navigation'});
const dialog=p=>p.getByRole('dialog',{name:'PC connection & sync',exact:true});
const run=p=>button(dialog(p),'Sync calendar now');
const pair=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('studyflow.companion.phone')));
const bridgeCalls=p=>p.evaluate(()=>window.fixturePc.calls());
const oldQueue=p=>p.evaluate(()=>localStorage.getItem('studyflow.phone.unsyncedFocus'));
const widget=p=>p.evaluate(()=>window.fixturePc.widget());
const timerTitle='Exact retained PC timer';
async function until(get,match,label){
  for(let n=0;n<150;n++){
    const result=await get();if(match(result))return result;
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  assert.fail('Timed out waiting for '+label);
}
function instrumentFifo(){
  const request=window.StudyFlowPairing.request;
  let planned, owned, held;
  const history=[];
  // Capture and return one native-shaped reply at a time. The contention case
  // tries the real UI while this same serialized fake PC request is held.
  const assertIdle=()=>{if(held) throw Error('A second request reached the serialized fixture while held');};
  window.fixturePc.nextCalendar=(rule)=>{planned=rule;};
  window.fixturePc.calendarHeld=()=>Boolean(held);
  window.fixturePc.releaseCalendar=()=>{
    if(!held)throw Error('No pending fake PC calendar response');
    const reply=held;held=undefined;
    window.dispatchEvent(new CustomEvent('studyflow-pairing-result',{detail:reply}));
  };
  window.fixturePc.requestTrace=()=>history.slice();
  window.StudyFlowPairing.request=(id,...args)=>{
    assertIdle();
    history.push(id);
    if(planned){owned={id, ...planned};planned=undefined;}
    request(id,...args);
  };
  window.addEventListener('studyflow-pairing-result',event=>{
    if(event.detail.id!==owned?.id)return;
    const rule=owned;owned=undefined;
    if(rule.title&&event.detail.calendar)event.detail.calendar.events[0].title=rule.title;
    if(rule.calendarOnly)event.detail.focus=null;
    if(rule.error)event.detail.error='SYNTHETIC PRIVATE DIAGNOSTIC token=never-show';
    if(rule.hold){held=structuredClone(event.detail);event.stopImmediatePropagation();}
  });
}
async function sheet(p){
  await button(nav(p),'Today').click();
  await button(p,/^PC connection status:/u).click();
  await dialog(p).waitFor();
}
async function pairingSettings(p){
  await button(nav(p),'Settings').click();
  await p.locator('summary').filter({hasText:'PC sync'}).click();
  await button(p,'Pair a Windows PC').waitFor();
}
async function mount(browser,fn,expectedUploads=[]){
  const profile=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Colombo',serviceWorkers:'block'});
  const blocked=[];
  const p=await profile.newPage();
  p.setDefaultTimeout(10000);
  await p.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin)return route.fallback();
    blocked.push(url.host);return route.abort();
  });
  await p.addInitScript({content:`(${installFakePc.toString()})();(${instrumentFifo.toString()})();`});
  await p.clock.setFixedTime(new Date(start));
  await p.goto(origin);
  const legacy=await oldQueue(p);
  await p.evaluate(title=>{
    window.fixturePc.select('A');
    window.fixturePc.timer('A',{calendarSessionId:'old-exact-pc-run',taskTitle:title,phase:'focus',mode:'Custom',
      running:true,secondsLeft:900,totalSeconds:1500,elapsedSeconds:600,startedAtMs:Date.now()-600000});
  },timerTitle);
  await pairingSettings(p);
  await p.locator('summary').filter({hasText:'Permissions'}).click();
  await button(p,'Open permission setup').click();
  await button(p.getByRole('dialog',{name:'StudyFlow permission setup',exact:true}),'Continue for now').click();
  await button(p,'Pair a Windows PC').click();
  const paired=await until(()=>pair(p),v=>v?.userName==='Fixture PC A','authorized fake PC pair A');
  await until(()=>widget(p),w=>w?.focus.title===timerTitle,'current Windows timer shown');
  // Pairing can cause an immediate pull. Wait for it before holding a test reply.
  await until(()=>bridgeCalls(p),calls=>calls.some(c=>c.type==='authenticated'),'initial real background request');
  await sheet(p);
  try {
    await fn(p,paired);
    assert.equal(await oldQueue(p),legacy,'legacy queued phone records stay local and intact');
    const calls = await bridgeCalls(p);
    assert.deepEqual(calls.filter(call=>call.type==='control'),[]);
    assert.deepEqual(calls.filter(call=>call.type==='upload').map(call=>[call.pc,call.record.id]),expectedUploads);
    assert.ok(blocked.every(host=>host==='fonts.googleapis.com'),'no external network reached');
  }finally{await profile.close();}
}
const clock=(p,min)=>p.clock.setFixedTime(new Date(start+min*60_000));
const plan=(p,rule)=>p.evaluate(value=>window.fixturePc.nextCalendar(value),rule);
const requests=p=>p.evaluate(()=>window.fixturePc.requestTrace().length);
const syncStamp=(p,binding)=>p.evaluate(binding=>localStorage.getItem('studyflow.phone.lastSync:v2:pair:'+binding),binding);
const notice=(p,message)=>dialog(p).getByRole('status').getByText(message,{exact:true});
const portalText=p=>dialog(p).innerText();

async function sequential(br){
  await mount(br,async (p,paired)=>{
    const binding=paired.focusBinding;
    await clock(p,1);
    await plan(p,{title:'Calendar only update A',calendarOnly:true,hold:true});
    const before=await requests(p);
    await run(p).click();
    await until(()=>p.evaluate(()=>window.fixturePc.calendarHeld()),Boolean,'manual calendar-only request held');
    if(!red)await notice(p,'Syncing calendar…').waitFor();
    assert.equal(await requests(p),before+1);
    await p.evaluate(()=>window.fixturePc.releaseCalendar());
    await run(p).waitFor();
    await until(()=>widget(p),w=>w?.events.some(e=>e.title==='Calendar only update A'),'new saved calendar in widget');
    assert.equal((await widget(p)).focus.title,timerTitle,'calendar-only does not replace Focus mirror');
    const successMark=await syncStamp(p,binding);
    assert.equal(successMark,String(start+60_000));
    const successText=await portalText(p);
    if(red){
      assert.match(successText,/Last sync: 15:31/u);
      assert.doesNotMatch(successText,/Calendar synced\./u);
    }else{
      await notice(p,'Calendar synced.').waitFor();
      assert.match(await portalText(p),/Last calendar sync: 15:31/u);
      assert.doesNotMatch(await portalText(p),/Focus synced|calendar and focus synced/iu);
    }

    await clock(p,2);
    await p.evaluate(()=>window.fixturePc.offline('A',true));
    await plan(p,{error:true});
    await run(p).click();
    await run(p).waitFor();
    await button(p,/^PC connection status:.*offline/i).waitFor({state:'attached'});
    assert.equal(await syncStamp(p,binding),successMark);
    assert.ok((await pair(p)).calendar.events.some(e=>e.title==='Calendar only update A'));
    if(red){
      assert.equal(await portalText(p),successText);
      console.log('RED FIFO: first calendar-only success shows Last sync 15:31; explicit failed 15:32 leaves identical sheet, retained cache, and no failure.');
      return;
    }
    await notice(p,"Couldn't sync the calendar. Your last saved calendar is still available.").waitFor();
    assert.match(await portalText(p),/Last calendar sync: 15:31/u);
    assert.doesNotMatch(await portalText(p),/PRIVATE DIAGNOSTIC|never-show|Calendar synced\./u);

    await clock(p,3);
    await p.evaluate(()=>window.fixturePc.offline('A',false));
    await plan(p,{title:'Recovered exact A calendar'});
    await run(p).click();
    await notice(p,'Calendar synced.').waitFor();
    await dialog(p).getByText('Last calendar sync: 15:33',{exact:true}).waitFor();
    await run(p).waitFor();
    assert.equal((await pair(p)).focusBinding,binding);
    assert.ok((await pair(p)).calendar.events.some(e=>e.title==='Recovered exact A calendar'));
    console.log('PASS serialized manual pending → calendar-only success → safe explicit failure with unchanged saved cache/time → same-binding recovery.');
  });
}

async function contention(br){
  await mount(br,async p=>{
    await plan(p,{title:'Silent calendar result',calendarOnly:true,hold:true});
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await until(()=>p.evaluate(()=>window.fixturePc.calendarHeld()),Boolean,'foreground silent sync held');
    const before=await requests(p);
    const text=await portalText(p);
    await run(p).click();
    assert.equal(await requests(p),before,'no second native request while silent one is active');
    if(red){
      assert.equal(await portalText(p),text);
      console.log('RED FIFO: manual click during held silent request neither acknowledges interaction nor runs twice.');
      await p.evaluate(()=>window.fixturePc.releaseCalendar());return;
    }
    await notice(p,'A calendar sync is already in progress.').waitFor();
    await p.evaluate(()=>window.fixturePc.releaseCalendar());
    await until(()=>widget(p),w=>w?.events.some(e=>e.title==='Silent calendar result'),'original silent sync completed');
    assert.equal(await dialog(p).getByRole('status').textContent(),'');
    assert.equal(await requests(p),before);
    console.log('PASS silent contention acknowledged without duplicate native request or automatic completion announcement.');
  });
}

async function linkLoss(br){
  await mount(br,async (p,paired)=>{
    const binding=paired.focusBinding;
    const before=await syncStamp(p,binding);
    await clock(p,1);
    await plan(p,{title:'Invalidated calendar',hold:true});
    await run(p).click();
    await notice(p,'Syncing calendar…').waitFor();
    await until(()=>p.evaluate(()=>window.fixturePc.calendarHeld()),Boolean,'held same-binding manual request');
    await p.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await p.evaluate(()=>window.fixturePc.releaseCalendar());
    await notice(p,"Couldn't sync the calendar. Your last saved calendar is still available.").waitFor();
    await run(p).waitFor();
    assert.equal(await syncStamp(p,binding),before);
    assert.ok((await pair(p)).calendar.events.some(e=>e.title==='Fixture A calendar'));
    assert.equal((await widget(p)).focus.title,timerTitle);
    console.log('PASS losing the link before a held same-owner reply settles clears pending as failure, retaining old calendar and timer identity.');
  });
}

async function forgetWhilePending(br){
  await mount(br,async (p,paired)=>{
    await plan(p,{title:'Old A result must not cross',calendarOnly:true,hold:true});
    await run(p).click();
    await notice(p,'Syncing calendar…').waitFor();
    await button(dialog(p),'Forget this PC').click();
    await button(dialog(p),'Forget pairing').click();
    await pairingSettings(p);
    // Complete the old FIFO request before starting the next pairing.
    await p.evaluate(()=>window.fixturePc.releaseCalendar());
    await p.evaluate(()=>window.fixturePc.select('B'));
    await button(p,'Pair a Windows PC').click();
    const b=await until(()=>pair(p),v=>v?.userName==='Fixture PC B','different authorized fake PC');
    assert.notEqual(b.focusBinding,paired.focusBinding);
    await sheet(p);
    assert.equal(await dialog(p).getByRole('status').textContent(),'');
    assert.doesNotMatch(await portalText(p),/Old A result|Calendar synced\.|Fixture PC A/u);
    assert.ok(b.calendar.events.some(e=>e.title==='Fixture B calendar'));
    console.log('PASS forget invalidates in-flight A UI feedback and calendar; new authorized B starts clean.');
  });
}
async function calendarAcceptedBeforeOptionalUpload(br,forget=false){
  const queueId='phone-22222222-2222-4222-8222-222222222222';
  await mount(br,async (p,paired)=>{
    const binding=paired.focusBinding;
    const queueKey='studyflow.phone.unsyncedFocus:v2:pair:'+binding;
    const oldStamp=await syncStamp(p,binding);
    await clock(p,1);
    const ownQueue=await p.evaluate(key=>{
      const valid=localStorage.getItem('studyflow.phone.unsyncedFocus');
      localStorage.setItem(key,valid);
      window.fixturePc.armHold('A');
      return valid;
    },queueKey);
    await plan(p,{title:'Accepted calendar before optional upload'});
    await run(p).click();
    await until(()=>p.evaluate(()=>window.fixturePc.held('A')),Boolean,'one own optional A upload waits in FIFO');
    await until(()=>widget(p),w=>w?.events.some(e=>e.title==='Accepted calendar before optional upload'),'accepted calendar already displayed');
    assert.ok((await pair(p)).calendar.events.some(e=>e.title==='Accepted calendar before optional upload'));
    if(!partialRed){
      await notice(p,'Calendar synced.').waitFor();
      await dialog(p).getByText('Last calendar sync: 15:31',{exact:true}).waitFor();
      assert.equal(await syncStamp(p,binding),String(start+60_000));
      assert.equal(await button(dialog(p),'Syncing…').isDisabled(),true,'optional transport is still pending');
    }
    if(forget){
      await button(dialog(p),'Forget this PC').click();
      await button(dialog(p),'Forget pairing').click();
      await pairingSettings(p);
      await p.evaluate(()=>window.fixturePc.release('A'));
      await clock(p,2);
      await p.evaluate(()=>window.fixturePc.select('B'));
      await button(p,'Pair a Windows PC').click();
      const b=await until(()=>pair(p),v=>v?.userName==='Fixture PC B','different PC after accepted A calendar');
      await sheet(p);
      await dialog(p).getByText('Last calendar sync: 15:32',{exact:true}).waitFor();
      assert.equal(await dialog(p).getByRole('status').textContent(),'');
      assert.notEqual(b.focusBinding,binding);
      assert.equal(await syncStamp(p,binding),String(start+60_000));
      assert.equal(await p.evaluate(key=>localStorage.getItem(key),queueKey),ownQueue);
      assert.doesNotMatch(await portalText(p),/Fixture PC A|Calendar synced\./u);
      console.log('PASS forgetting during optional upload clears already-earned A feedback for new pairing B without deleting A records.');
      return;
    }
    await p.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await p.evaluate(()=>window.fixturePc.release('A'));
    await run(p).waitFor();
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),queueKey),ownQueue,'no terminal receipt arrived; keep own queue');
    assert.equal((await widget(p)).focus.title,timerTitle);
    if(partialRed){
      assert.equal(await syncStamp(p,binding),oldStamp);
      await notice(p,"Couldn't sync the calendar. Your last saved calendar is still available.").waitFor();
      console.log('RED: new authenticated calendar is already persisted and displayed, but link loss while unrelated Focus upload waits reports failure and the old stamp.');
      return;
    }
    await notice(p,'Calendar synced.').waitFor();
    assert.equal(await syncStamp(p,binding),String(start+60_000));
    assert.doesNotMatch(await portalText(p),/couldn't sync|focus synced|upload complete/iu);
    console.log('PASS calendar result and time are earned before optional Focus upload, survive later link loss, and never retire the unacknowledged record.');
  },[['A',queueId]]);
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try{
    if(partialRed) await calendarAcceptedBeforeOptionalUpload(br);
    else { await sequential(br);await contention(br);if(!red){await linkLoss(br);await forgetWhilePending(br);await calendarAcceptedBeforeOptionalUpload(br);await calendarAcceptedBeforeOptionalUpload(br,true);} }
  }
  finally{await br.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
