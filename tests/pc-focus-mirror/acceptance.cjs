const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const {installFakePc}=require('../companion-binding/fakePc.cjs');
const origin=process.env.PC_MIRROR_ORIGIN || 'http://127.0.0.1:4410';
const title='Synthetic Windows active session';
const start=Date.parse('2028-02-29T10:00:00Z');
const button=(root,name)=>root.getByRole('button',{name,exact:typeof name==='string'});
const nav=p=>p.getByRole('navigation',{name:'Android bottom navigation'});
const timer=p=>p.getByRole('region',{name:'Focus timer',exact:true});
const widget=p=>p.evaluate(()=>window.fixturePc.widget());
const read=(p,key)=>p.evaluate(k=>localStorage.getItem(k),key);
const calls=p=>p.evaluate(()=>window.fixturePc.calls());
const pair=p=>read(p,'studyflow.companion.phone').then(JSON.parse);
const active=(p,b)=>read(p,'studyflow.phone.localFocus:v2:pair:'+b);
const queue=(p,b)=>read(p,'studyflow.phone.unsyncedFocus:v2:pair:'+b);
async function until(get,match,label){
 const end=Date.now()+10000;
 while(Date.now()<end){
  const value=await get();
  if(match(value))return value;
  await new Promise(resolve=>setTimeout(resolve,80));
 }
 throw Error('Timed out waiting for '+label);
}
async function focus(p) {
 if(!await timer(p).isVisible()) await nav(p).getByText('Focus',{exact:true}).click();
}
async function sheet(p){
 await button(nav(p),'Today').click();
 await button(p,/^PC connection status:/u).click();
 return p.getByRole('dialog',{name:'PC connection & sync',exact:true});
}
async function sync(p){
 const dialog=await sheet(p);
 await button(dialog,'Sync calendar now').click();
 await button(dialog,'Sync calendar now').waitFor();
 await p.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 await focus(p);
}
const readOnly=p=>timer(p).getByText('Windows timer · Read-only while disconnected',{exact:true});
const queuedControlCount=p=>p.evaluate(()=>window.fixturePc.controlAttempts().length);
async function checkLocked(p,phase,description,controlNames,wantedCount,binding) {
 await readOnly(p).waitFor();
 await timer(p).getByRole('heading',{name:description,exact:true}).waitFor();
 for(const label of controlNames) assert.equal(await button(timer(p),label).isDisabled(),true);
 await until(()=>widget(p),w=>w?.focus?.phase===phase&&w.focus.title===description,'same Windows mirror');
 assert.equal(await active(p,binding),null);
 assert.equal(await queue(p,binding),null);
 assert.equal(await queuedControlCount(p),wantedCount);
 assert.equal((await calls(p)).filter(c=>c.type==='upload').length,0);
 assert.doesNotMatch(await p.locator('body').innerText(),/saved on phone|pending Windows sync/u);
}
function instrumentFakePc() {
 const native=window.StudyFlowPairing;
 const requested=[];
 const control=native.control;
 const request=native.request;
 let omitTimer=false;
 const repliesWithoutTimer=new Set();
 native.request=(...args)=>{
  if(omitTimer && args[2]) {
   omitTimer=false;
   repliesWithoutTimer.add(args[0]);
  }
  return request(...args);
 };
 window.addEventListener('studyflow-pairing-result',event=>{
  if(repliesWithoutTimer.delete(event.detail.id) && !event.detail.error)event.detail.focus=null;
 });
 window.fixturePc.omitNextTimer=()=>{omitTimer=true;};
 let hold=false;
 let held;
 native.control=(...args)=>{
  requested.push(args[3]);
  if (hold) {
   hold=false;
   held=args;
   return;
  }
  return control(...args);
 };
 window.fixturePc.holdControl=()=>{hold=true;};
 window.fixturePc.hasHeldControl=()=>Boolean(held);
 window.fixturePc.releaseControl=()=>{
  if(!held)throw Error('No synthetic PC command is waiting');
  const args=held;
  held=undefined;
  control(...args);
 };
 window.fixturePc.controlAttempts=()=>requested;
 let queueWrites=0;
 window.fixturePc.installQueueCounter=()=>{
  const prototype=Object.getPrototypeOf(window.localStorage);
  const prior=prototype.setItem;
  prototype.setItem=function(key,value){
   if(this===window.localStorage&&key.startsWith('studyflow.phone.unsyncedFocus:v2:pair:'))queueWrites+=1;
   return prior.call(this,key,value);
  };
 };
 window.fixturePc.queueWrites=()=>queueWrites;
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'UTC',serviceWorkers:'block'});
 const denied=[];
 try{
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.route('**/*',r=>{
   if(new URL(r.request().url()).origin===origin)return r.fallback();
   denied.push(r.request().url());
   return r.abort();
  });
  await page.addInitScript({content:`(${installFakePc.toString()})();(${instrumentFakePc.toString()})();`});
  await page.clock.setFixedTime(new Date(start));
  await page.goto(origin);
  await page.evaluate(title=>{
   window.fixturePc.timer('A',{taskTitle:title,calendarSessionId:'synthetic-pc-active',running:true,
     mode:'Custom',elapsedSeconds:80,totalSeconds:1500,secondsLeft:1420,startedAtMs:Date.now()-80000});
   window.fixturePc.select('A');
  },title);
  await button(page,'Scan QR code').click();
  await button(page.getByRole('dialog',{name:'StudyFlow permission setup',exact:true}),'Continue for now').click();
  const a=await until(()=>pair(page),p=>p?.userName==='Fixture PC A','paired fake Windows control host');
  await focus(page);
  await timer(page).getByRole('heading',{name:title,exact:true}).waitFor();
  await until(()=>widget(page),w=>w?.focus?.title===title&&w.focus.running,'active PC mirror');
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  await sync(page);
  await timer(page).getByRole('heading',{name:title,exact:true}).waitFor();
  if(process.env.CHECK_UNCHANGED_BASE==='1'){
    await timer(page).getByText('Offline · reconnect to sync',{exact:true}).waitFor();
    await button(timer(page),'Finish').click();
    await page.getByText('Focus session saved on phone · pending Windows sync',{exact:true}).waitFor();
    await until(()=>widget(page),w=>w?.focus?.phase==='idle','PC mirror incorrectly cleared');
    assert.equal(await active(page,a.focusBinding),null);
    assert.equal(await queue(page,a.focusBinding),null);
    assert.equal((await calls(page)).filter(c=>c.type==='control'||c.type==='upload').length,0);
    console.log('REPRO actual Android web: offline Finish clears a genuine-shaped PC mirror and falsely says saved, with no queue record or Windows command.');
    return;
  }
  const binding=a.focusBinding;
  await checkLocked(page,'focus',title,['Pause','Finish',/^Take .* break/u],0,binding);
  const projected=(await widget(page)).focus.seconds;
  await page.clock.setFixedTime(new Date(start+4000));
  await until(()=>widget(page),w=>w?.focus?.seconds<projected&&w.focus.phase==='focus','offline countdown still projects');

  // The Calendar/detail shortcut is another actual timer-start entrance.
  await nav(page).getByText('Calendar',{exact:true}).click();
  await button(page.locator('main'),'Today').click();
  await button(page,/^Fixture A calendar, study,/u).click();
  const scheduled=page.getByRole('dialog',{name:'Fixture A calendar',exact:true});
  await button(scheduled,'Start focus timer').click();
  await page.getByText('Reconnect to your PC to control this Windows timer.',{exact:true}).waitFor();
  await focus(page);
  await checkLocked(page,'focus',title,['Pause','Finish'],0,binding);

  // Reauthenticate the already-paired A using the visible reconnect cue.
  await page.evaluate(()=>window.fixturePc.offline('A',false));
  await button(timer(page),'Reconnect to PC').click();
  const reconnect=page.getByRole('dialog',{name:'PC connection & sync',exact:true});
  await button(reconnect,'Sync calendar now').click();
  await button(reconnect,'Sync calendar now').waitFor();
  await page.keyboard.press('Escape');
  await readOnly(page).waitFor({state:'hidden'});
  assert.equal((await pair(page)).focusBinding,binding);

  await page.evaluate(()=>window.fixturePc.holdControl());
  await button(timer(page),'Pause').click();
  await page.waitForFunction(()=>window.fixturePc.hasHeldControl());
  assert.equal(await queuedControlCount(page),1);
  // Awaiting the app's repaint would miss the vulnerable old callback.
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  const acceptedOldDom=await button(timer(page),'Finish').evaluate(el=>{
   window.dispatchEvent(new Event('offline'));
   const stillEnabled=!el.disabled;
   if(stillEnabled)el.click();
   return stillEnabled;
  });
  assert.equal(acceptedOldDom,true,'the known-offline link gate must also reject a stale rendered control');
  await checkLocked(page,'focus',title,['Pause','Finish'],1,binding);

  const pausedTitle='Fresh authoritative Windows pause';
  const paused={taskTitle:pausedTitle,calendarSessionId:'synthetic-pc-active',running:false,
    mode:'Custom',phase:'focus',elapsedSeconds:0,totalSeconds:1500,secondsLeft:1500,startedAtMs:start+1000};
  await page.evaluate(data=>{
   window.fixturePc.timer('A',data);
   window.fixturePc.offline('A',false);
  },paused);
  await sync(page);
  await timer(page).getByRole('heading',{name:pausedTitle,exact:true}).waitFor();
  assert.equal(await button(timer(page),'Resume').isEnabled(),true);
  await page.evaluate(({title,paused})=>{
   // The genuinely delayed old command emits an older snapshot after reconnect.
   window.fixturePc.timer('A',{...paused,taskTitle:title,running:true,secondsLeft:1400});
   window.fixturePc.releaseControl();
   window.fixturePc.timer('A',paused);
  },{title,paused});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await timer(page).getByRole('heading',{name:pausedTitle,exact:true}).waitFor();
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  await sync(page);
  await checkLocked(page,'paused',pausedTitle,['Resume','Finish',/^Take .* break/u],1,binding);

  const breakTitle='Fresh authoritative Windows break';
  await page.evaluate(data=>{
   window.fixturePc.timer('A',data);
   window.fixturePc.offline('A',false);
  },{...paused,taskTitle:breakTitle,running:true,phase:'break',totalSeconds:300,secondsLeft:3,
    pausedFocus:{secondsLeft:1350,totalSeconds:1500,elapsedSeconds:150}});
  await sync(page);
  await timer(page).getByRole('heading',{name:breakTitle,exact:true}).waitFor();
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  await sync(page);
  await checkLocked(page,'break',breakTitle,['Pause','Finish','Return to paused session'],1,binding);
  await page.clock.setFixedTime(new Date(start+10000));
  await until(()=>widget(page),w=>w?.focus?.seconds===0,'offline Windows break projection reaches zero');
  await checkLocked(page,'break',breakTitle,['Pause','Finish','Return to paused session'],1,binding);

  // A pure PC break must not appear idle when its projected clock reaches zero,
  // including if a disconnection is only detected after the zero tick.
  const standaloneBreak='Windows break without a paused focus';
  await page.evaluate(data=>{
   window.fixturePc.timer('A',data);
   window.fixturePc.offline('A',false);
  },{...paused,taskTitle:standaloneBreak,running:true,phase:'break',totalSeconds:300,secondsLeft:2,pausedFocus:null});
  await sync(page);
  await timer(page).getByRole('heading',{name:standaloneBreak,exact:true}).waitFor();
  assert.equal(await button(timer(page),'End break').isEnabled(),true);
  await page.clock.setFixedTime(new Date(start+16000));
  await until(()=>widget(page),w=>w?.focus?.seconds===0,'connected PC break reaches zero');
  assert.equal((await widget(page)).focus.phase,'break');

  // Losing timer proof while Calendar stays reachable also invalidates an older command ACK.
  await page.evaluate(()=>window.fixturePc.holdControl());
  await button(timer(page),'Pause').click();
  await page.waitForFunction(()=>window.fixturePc.hasHeldControl());
  await page.evaluate(()=>window.fixturePc.omitNextTimer());
  await sync(page);
  const waiting=timer(page).getByText('Windows timer · Waiting for updated state from PC',{exact:true});
  await waiting.waitFor();
  await page.evaluate(()=>window.fixturePc.releaseControl());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await waiting.waitFor();
  assert.equal(await button(timer(page),'End break').isDisabled(),true);
  assert.equal((await widget(page)).focus.seconds,0);
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  await sync(page);
  await checkLocked(page,'break',standaloneBreak,['Pause','Finish','End break'],2,binding);
  await nav(page).getByText('Calendar',{exact:true}).click();
  await button(page.locator('main'),'Today').click();
  await button(page,/^Fixture A calendar, study,/u).click();
  await button(page.getByRole('dialog',{name:'Fixture A calendar',exact:true}),'Start focus timer').click();
  await page.getByText('Reconnect to your PC to control this Windows timer.',{exact:true}).waitFor();
  await until(()=>widget(page),w=>w?.focus?.phase==='break'&&w.focus.title===standaloneBreak,'rejected foreground replacement');
  assert.equal(await active(page,binding),null);
  assert.equal(await queue(page,binding),null);

  // A valid authenticated calendar-only reply is not timer control authority.
  await page.evaluate(()=>{
   window.fixturePc.offline('A',false);
   window.fixturePc.omitNextTimer();
  });
  await sync(page);
  await timer(page).getByText('Windows timer · Waiting for updated state from PC',{exact:true}).waitFor();
  await timer(page).getByRole('heading',{name:standaloneBreak,exact:true}).waitFor();
  assert.equal(await button(timer(page),'End break').isDisabled(),true);
  assert.equal(await button(timer(page),'Finish').isDisabled(),true);
  assert.equal((await widget(page)).focus.seconds,0,'calendar-only recovery must not reapply an old timer snapshot');
  assert.equal(await queuedControlCount(page),2);
  assert.equal(await queue(page,binding),null);

  // Once Windows itself reports idle, deliberate offline phone timing still works.
  await page.evaluate(()=>{
   window.fixturePc.timer('A',null);
   window.fixturePc.offline('A',false);
  });
  await sync(page);
  await until(()=>widget(page),w=>w?.focus?.phase==='idle','Windows authoritative idle');
  await page.evaluate(()=>window.fixturePc.offline('A',true));
  await sync(page);
  await page.getByRole('tab',{name:'Custom',exact:true}).click();
  await page.getByLabel('Subject',{exact:true}).fill('Deliberate offline phone timer');
  await button(page,/^Start custom timer/u).click();
  await timer(page).getByRole('heading',{name:'Deliberate offline phone timer',exact:true}).waitFor();
  const phoneId=JSON.parse(await active(page,binding)).focus.localRunId;
  await page.clock.setFixedTime(new Date(start+50000));
  await until(()=>active(page,binding),raw=>JSON.parse(raw)?.focus.elapsedActiveSeconds>=30,'legitimate local elapsed time');
  await page.evaluate(()=>window.fixturePc.installQueueCounter());
  await button(timer(page),'Finish').evaluate(el=>{el.click();el.click();});
  await page.getByText('Focus session saved on phone · pending Windows sync',{exact:true}).waitFor();
  const stored=JSON.parse(await queue(page,binding));
  assert.deepEqual(stored.map(r=>r.id),[phoneId]);
  assert.equal(stored[0].title,'Deliberate offline phone timer');
  assert.equal(await page.evaluate(()=>window.fixturePc.queueWrites()),1);
  assert.equal(await queuedControlCount(page),2);
  assert.equal((await calls(page)).filter(c=>c.type==='upload').length,0);
  assert.ok(denied.every(url=>/^https:\/\/fonts[.]googleapis[.]com\//u.test(url)));
  console.log('PASS actual Android web: offline Windows focus/paused/break stays read-only, known link loss rejects stale control and late reply, same A reconnect is authoritative, and genuine offline phone finish queues once.');
 } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
