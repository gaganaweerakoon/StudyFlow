const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const {installFakePc}=require(path.join(process.cwd(),'tests/companion-binding/fakePc.cjs'));
const origin=process.env.PC_OVERTIME_ORIGIN||'http://127.0.0.1:4730';
const button=(root,name)=>root.getByRole('button',{name,exact:typeof name==='string'});
const nav=p=>p.getByRole('navigation',{name:'Android bottom navigation'});
const focus=p=>p.getByRole('region',{name:'Focus timer',exact:true});
const countdown=p=>focus(p).getByTestId('focus-countdown');
const epoch=Date.parse('2028-02-29T10:00:00Z');
const title='Synthetic Windows Pomodoro';
const calendarSessionId='pc-test-pomodoro';
const widget=p=>p.evaluate(()=>window.fixturePc.widget()?.focus);
const pairing=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('studyflow.companion.phone')));
const showFocus=async p=>{
 if(!await focus(p).isVisible())await nav(p).getByText('Focus',{exact:true}).click();
};
async function until(get,predicate,label){
 const deadline=Date.now()+10000;
 do{
  const result=await get();
  if(predicate(result))return result;
  await new Promise(r=>setTimeout(r,60));
 }while(Date.now()<deadline);
 throw Error('Timed out waiting for '+label);
}
function installServerTimes(){
 // This hook only changes signed-in fake-PC test fixtures, not phone time.
 window.fixturePc.snapshot=(data,age,serverNow)=>{
  window.fixturePc.timer('A',data);
  sessionStorage.setItem('fixture.pomodoro.pc-clock',JSON.stringify({age,serverNow}));
 };
 window.addEventListener('studyflow-pairing-result',({detail})=>{
  const raw=sessionStorage.getItem('fixture.pomodoro.pc-clock');
  if(!raw || detail.error || !detail.focus)return;
  const {age,serverNow}=JSON.parse(raw);
  detail.serverNowMs=serverNow;
  detail.focus.at=serverNow-age*1000;
 });
}
const snapshots={
 first:{taskTitle:title,calendarSessionId,phase:'focus',mode:'Pomodoro',running:true,
   totalSeconds:1500,secondsLeft:20,elapsedSeconds:1480,startedAtMs:epoch-1480_000},
};
async function update(p,timer,age,serverNow){
 await p.evaluate(({timer,age,serverNow})=>window.fixturePc.snapshot(timer,age,serverNow),{timer,age,serverNow});
}
async function sync(p){
 await button(nav(p),'Today').click();
 await button(p,/^PC connection status:/u).click();
 const dialog=p.getByRole('dialog',{name:'PC connection & sync',exact:true});
 await button(dialog,'Sync calendar now').click();
 await button(dialog,'Sync calendar now').waitFor();
 await p.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 await showFocus(p);
}
async function assertClock(p,wanted,seconds,label,phase='focus'){
 await until(()=>widget(p),w=>w?.seconds===seconds&&w.phase===phase&&w.title===label,'projected '+label+' '+wanted);
 assert.equal(await countdown(p).textContent(),wanted);
 assert.equal((await widget(p)).running,['focus','break'].includes(phase));
}
async function assertNoPhoneWrites(p,binding){
 const result=await p.evaluate(binding=>({
  keys:Object.keys(localStorage).filter(key=>key.includes(binding)&&(key.includes('localFocus')||key.includes('unsyncedFocus'))),
  controls:window.fixturePc.calls().filter(row=>row.type==='control'||row.type==='upload'),
  legacy:JSON.parse(localStorage.getItem('studyflow.phone.unsyncedFocus')),
 }),binding);
 assert.deepEqual(result.keys,[]);
 assert.deepEqual(result.controls,[]);
 assert.equal(result.legacy?.length,1,'no extra queue/history rows and no legacy adoption');
 assert.doesNotMatch(await p.locator('body').innerText(),/saved on phone|pending Windows sync/u);
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({args:['--no-sandbox']});
 const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Colombo',serviceWorkers:'block'});
 try{
  const p=await ctx.newPage();
  p.setDefaultTimeout(10000);
  await p.route('**/*',route=>new URL(route.request().url()).origin===origin?route.fallback():route.abort());
  await p.addInitScript({content:`(${installFakePc.toString()})();(${installServerTimes.toString()})();`});
  // Freeze the phone, deliberately advancing only authenticated PC timestamps.
  await p.clock.setFixedTime(new Date(epoch));
  await p.goto(origin);
  await p.evaluate(()=>window.fixturePc.select('A'));
  await update(p,snapshots.first,10,epoch);
  await button(p,'Scan QR code').click();
  await button(p.getByRole('dialog',{name:'StudyFlow permission setup',exact:true}),'Continue for now').click();
  const pair=await until(()=>pairing(p),value=>value?.userName==='Fixture PC A','same fake Windows pairing');
  await showFocus(p);
  await assertClock(p,'00:10',10,title);
  const baseline=process.env.CHECK_POMODORO_BASELINE==='1';
  for(const [serverSteps,estimate,shown] of [[140,-120,'+00.02.00'],[155,-135,'+00.02.15']]){
   await update(p,snapshots.first,serverSteps,epoch+(serverSteps-10)*1000);
   await sync(p);
   await assertClock(p,baseline?'+00.00.00':shown,baseline?0:estimate,title);
  }
  if(baseline) {
   console.log('BASELINE: actual built Android Focus and widget show +00:00 for both 1,620s and fresher 1,635s PC Pomodoro projections.');
   return;
  }
  // Explicit newer paused snapshot: ignore wall time while paused.
  const pause={...snapshots.first,running:false,secondsLeft:0,elapsedSeconds:1635};
  await update(p,pause,25,epoch+170_000);
  await sync(p);
  await assertClock(p,'+00.02.15',-135,title,'paused');
  assert.equal(await button(focus(p),'Resume').isEnabled(),true);
  await update(p,{...pause,running:true},25,epoch+195_000);
  await sync(p);
  await assertClock(p,'+00.02.40',-160,title);
  assert.equal(await button(focus(p),'Pause').isEnabled(),true);
  assert.equal(await button(focus(p),'Finish').isEnabled(),true);
  await nav(p).getByText('Calendar',{exact:true}).click();
  await button(p,/^Fixture A calendar, study,/u).waitFor();
  await showFocus(p);
  await assertClock(p,'+00.02.40',-160,title);
  await assertNoPhoneWrites(p,pair.focusBinding);
  await p.reload();
  await sync(p);
  assert.equal((await pairing(p)).focusBinding,pair.focusBinding);
  await assertClock(p,'+00.02.40',-160,title);
  await assertNoPhoneWrites(p,pair.focusBinding);
  // Existing different mode and phase policies remain authoritative.
  const breakTitle='Synthetic paused Windows break';
  await update(p,{...pause,phase:'break',taskTitle:breakTitle,totalSeconds:300,secondsLeft:100,
   pausedFocus:{secondsLeft:0,totalSeconds:1500,elapsedSeconds:1635}},50,epoch+250_000);
  await sync(p);await assertClock(p,'01:40',100,breakTitle,'break_paused');
  const countdownTitle='Synthetic Windows Countdown';
  await update(p,{...snapshots.first,mode:'Countdown',taskTitle:countdownTitle},45,epoch+300_000);
  await sync(p);await assertClock(p,'+00.00.25',-25,countdownTitle);
  const stopwatchTitle='Synthetic Windows Stopwatch';
  await update(p,{...snapshots.first,mode:'Stopwatch',taskTitle:stopwatchTitle,totalSeconds:36000,secondsLeft:0,elapsedSeconds:35990},50,epoch+350_000);
  await sync(p);await assertClock(p,'10:00:00',36000,stopwatchTitle);
  await update(p,{...snapshots.first,taskTitle:'Synthetic Windows idle',calendarSessionId:null,running:false,
   startedAtMs:undefined,elapsedSeconds:0,secondsLeft:1500},35,epoch+400_000);
  await sync(p);
  await until(()=>widget(p),w=>w?.phase==='idle'&&w.seconds===1500,'Windows idle without old overtime');
  await update(p,{...snapshots.first,taskTitle:'Different Windows Pomodoro',calendarSessionId:'pc-next-pomodoro',
   startedAtMs:epoch+410_000,elapsedSeconds:5,secondsLeft:1495},5,epoch+420_000);
  await sync(p);await assertClock(p,'24:50',1490,'Different Windows Pomodoro');
  await assertNoPhoneWrites(p,pair.focusBinding);
  console.log('PASS actual built Android: +02:00→+02:15, paused stays +02:15, resumed +02:40; visible and widget match after navigation and same pairing reload. Existing break, Countdown, Stopwatch cap, new run, ownership and offline queue remain intact.');
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
