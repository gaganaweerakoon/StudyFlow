const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.BREAK_EXPIRY_ORIGIN||'http://127.0.0.1:4770';
const baseline=process.env.CHECK_BREAK_BASELINE==='1';
const epoch=Date.parse('2028-02-29T10:00:00Z');
const btn=(p,n)=>p.getByRole('button',{name:n,exact:typeof n==='string'});
const clock=p=>p.getByTestId('fixture-clock').textContent().then(JSON.parse);
const screen=p=>p.getByTestId('focus-timer-readout');
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('studyflow-browser-workspaces');
 req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{
  const db=req.result; const tx=db.transaction('account-workspaces','readonly');
  const row=tx.objectStore('account-workspaces').get('synthetic-pomodoro-break');
  tx.oncomplete=()=>{db.close();resolve(row.result?.data);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 };
}));
async function until(get,check,label){
 for(let i=0;i<140;i++){
  const value=await get();
  if(check(value))return value;
  await new Promise(r=>setTimeout(r,55));
 }
 throw Error('Timed out: '+label);
}
async function launch(profile,scenario,now=epoch){
 const context=await chromium.launchPersistentContext(profile,{viewport:{width:1380,height:990},timezoneId:'UTC',
   serviceWorkers:'block',reducedMotion:'reduce',args:['--no-sandbox']});
 await context.route('**/*',r=>{
   const url=new URL(r.request().url());
   if(url.origin!==origin||url.pathname.startsWith('/api/'))return r.abort();
   return r.fallback();
 });
 const p=await context.newPage();
 p.setDefaultTimeout(12000);
 await p.clock.install({time:new Date(now-1000)});
 await p.clock.pauseAt(now);
 await p.goto(origin+'/tests/focus-break-expiry/fixture.html?scenario='+scenario);
 await p.getByTestId('fixture-clock').waitFor({state:'attached'});
 await btn(p,'Fixture Focus').click();
 await screen(p).waitFor();
 return {p,context};
}
async function startFocus(p,min){
 await btn(p,'Start Focus').click();
 const timer=await until(()=>clock(p),x=>x.phase==='focus'&&x.running,'explicit Focus Start');
 assert.equal(timer.totalSeconds,min*60);
}
async function rateOneMinute(p,focusMin,breakMin){
 await startFocus(p,focusMin);
 await p.clock.fastForward(60_000);
 await until(()=>clock(p),x=>x.elapsedSeconds===60,'actual measured minute');
 await btn(p,'Complete session and rate focus').click();
 const summary=p.getByRole('dialog',{name:'Focus Session Summary',exact:true});
 await summary.getByText(/^1m focused on/u).waitFor();
 await btn(summary,'Rate focus 4 out of 5').click();
 await btn(summary,'Save & Start Break').click();
 await summary.waitFor({state:'hidden'});
 await p.clock.runFor(3000);
 const snapshot=await until(()=>disk(p),x=>x?.focusClock?.timer.phase==='break'&&x.focusHistory.length===1,'rated focus and standby break persist');
 assert.equal(snapshot.focusClock.timer.totalSeconds,breakMin*60);
 assert.equal(snapshot.focusClock.timer.running,false);
 assert.equal(snapshot.focusHistory[0].durationMinutes,1);
 return snapshot;
}
async function startBreak(p){
 await btn(p,'Start Break').click();
 await until(()=>clock(p),x=>x.phase==='break'&&x.running,'break is explicitly started');
}
async function idle(p,expected,showReadout=true){
 const timer=await until(()=>clock(p),x=>x.phase==='focus'&&!x.running,'timer returns to idle focus');
 assert.equal(timer.mode,'Pomodoro');
 assert.equal(timer.secondsLeft,expected*60);
 assert.equal(timer.totalSeconds,expected*60);
 assert.equal(timer.elapsedSeconds,0);
 assert.equal(timer.pausedFocus,undefined);
 assert.equal(timer.completionModalOpen,false);
 if(showReadout)assert.equal(await screen(p).innerText(),String(expected).padStart(2,'0')+':00');
}
async function preserved(p,old){
 const snapshot=await disk(p);
 assert.deepEqual(snapshot.focusHistory,old.focusHistory);
 assert.equal(snapshot.xpPoints,old.xpPoints);
 assert.deepEqual(snapshot.sessions,old.sessions);
}
async function scenario(root,name,body){
 const profile=await fs.mkdtemp(path.join(root,name+'-'));
 let f=await launch(profile,name);
 try{
  await body(f.p,async ms=>{
   await f.context.close();
   f=await launch(profile,name,ms);
   return f.p;
  });
 }finally{await f.context.close();}
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-break-expiry-'));
 try{
  if(!baseline)await scenario(root,'dismiss',async(p,restart)=>{
   const mini=()=>p.getByRole('region',{name:'Floating Focus Mini-Timer'});
   await startFocus(p,40);
   await p.clock.fastForward(15_000);
   await btn(p,'Fixture Dashboard').click();
   await btn(mini(),'Pause timer').press('Enter');
   await btn(mini(),'Resume timer').waitFor();
   const paused=await clock(p);
   assert.ok(paused.runId);
   assert.equal(paused.elapsedSeconds,15);
   await btn(mini(),'Hide floating timer without stopping').press('Space');
   await p.clock.runFor(2000);
   const saved=await until(()=>disk(p),s=>s?.focusClock?.dismissedOverlayRunId===paused.runId,'dismissal recorded');
   assert.deepEqual(JSON.parse(JSON.stringify(saved.focusClock.timer)),paused);
   p=await restart(epoch+90_000);
   await btn(p,'Fixture Dashboard').click();
   assert.equal(await mini().count(),0);
   assert.equal((await clock(p)).runId,paused.runId);
   await btn(p,'Fixture Focus').click();
   await btn(p,'Mini-Timer').click();
   await btn(mini(),'Resume timer').waitFor();
   assert.equal((await clock(p)).elapsedSeconds,15);
   await p.clock.runFor(2000);
   await until(()=>disk(p),s=>s?.focusClock&&!s.focusClock.dismissedOverlayRunId,'reopened');
   await btn(mini(),'Hide floating timer without stopping').click();
   await btn(p,'Fixture Focus').click();
   await btn(p,'Reset focus timer').click();
   await startFocus(p,40);
   assert.notEqual((await clock(p)).runId,paused.runId);
   await btn(p,'Fixture Dashboard').click();
   await btn(mini(),'Pause timer').waitFor();
   await preserved(p,saved);
   console.log('PASS keyboard pause, dismissal across cold restore, explicit reopen and fresh run');
  });
  for(const [name,focusMin,breakMin] of [['default',25,5],['custom',40,3]]){
   await scenario(root,name,async p=>{
    const rated=await rateOneMinute(p,focusMin,breakMin);
    await startBreak(p);
    await p.clock.fastForward(breakMin*60_000);
    await idle(p,baseline?breakMin:focusMin);
    await preserved(p,rated);
    await startFocus(p,baseline?breakMin:focusMin);
    console.log((baseline?'BASELINE':'PASS')+' mounted rated '+focusMin+'/'+breakMin+' Pomodoro: natural expiry and explicit next Start use '+(baseline?breakMin:focusMin)+' minutes.');
   });
  }
  if(baseline)return;

  await scenario(root,'cold',async(p,reopen)=>{
   const rated=await rateOneMinute(p,40,3);
   await startBreak(p);
   await p.clock.runFor(4000);
   const ticking=await until(()=>disk(p),row=>row?.focusClock.timer.phase==='break'&&row.focusClock.timer.running,
    'running break persisted before process close');
   const afterExpiry=ticking.focusClock.at+ticking.focusClock.timer.secondsLeft*1000+5000;
   p=await reopen(afterExpiry);
   await idle(p,40);
   await p.clock.runFor(4000);
   await until(()=>disk(p),row=>row?.focusClock.timer.phase==='focus'&&row.focusClock.timer.totalSeconds===2400,
    'cold recovered idle duration persists');
   await preserved(p,rated);
   await btn(p,'Fixture Dashboard').click();
   await p.getByRole('heading',{name:'Quick-Start Focus',exact:true}).waitFor();
   await p.getByText('40:00',{exact:true}).waitFor();
   await btn(p,'Start quick focus timer').click();
   const started=await until(()=>clock(p),x=>x.running,'quick focus explicitly begins');
   assert.equal(started.totalSeconds,2400);
   assert.equal(started.calendarSessionId,undefined);
   assert.equal(started.mode,'Pomodoro');
   console.log('PASS cold running break returns to idle 40 minutes and ordinary Dashboard Quick-Start uses 40.');
  });

  await scenario(root,'skip',async p=>{
   const rated=await rateOneMinute(p,40,3);
   await startBreak(p);
   await btn(p,'Return to paused focus session').click();
   await idle(p,40);
   await preserved(p,rated);
   console.log('PASS Skip and natural expiry have the same idle configured duration.');
  });

  await scenario(root,'mid',async p=>{
   const before=await disk(p);
   await startFocus(p,40);
   await p.clock.fastForward(75_000);
   const active=await until(()=>clock(p),x=>x.elapsedSeconds===75,'precise elapsed before mid-session break');
   await btn(p,'Take a break without ending session').click();
   await btn(p.getByRole('dialog',{name:'Choose break duration',exact:true}),'Start Break').click();
   const middle=await until(()=>clock(p),x=>x.pausedFocus?.elapsedSeconds===75,'exact suspended snapshot');
   assert.deepEqual(middle.pausedFocus,{mode:active.mode,totalSeconds:active.totalSeconds,
    secondsLeft:active.secondsLeft,elapsedSeconds:active.elapsedSeconds});
   await p.clock.fastForward(middle.secondsLeft*1000+1000);
   const resumed=await until(()=>clock(p),x=>x.phase==='focus'&&!x.running,'paused restored timer');
   const {pausedFocus,...breakTimer}=middle;
   const {phaseBaseElapsedSeconds,phaseBaseSecondsLeft,phaseStartedAtMs,...identity}=breakTimer;
   assert.deepEqual(resumed,{...identity,...pausedFocus,phase:'focus',running:false,
     lastReconciledAtMs:await p.evaluate(()=>Date.now())});
   await preserved(p,before);
   await btn(p,'Resume').click();
   assert.equal((await until(()=>clock(p),x=>x.running,'manual Resume')).elapsedSeconds,75);
   console.log('PASS true mid-session break restores exact paused Pomodoro and excludes break time.');
  });

  await scenario(root,'calendar',async p=>{
   const rated=await rateOneMinute(p,25,5);
   await startBreak(p);
   await p.clock.fastForward(300_000);
   await idle(p,25,false);
   await btn(p,'Fixture Dashboard').click();
   await p.getByText('Exact upcoming Physics block',{exact:true}).first().waitFor();
   const wholeSeconds=Math.ceil((epoch+33*60_000-await p.evaluate(()=>Date.now()))/1000);
   await btn(p,'Start quick focus timer').click();
   const active=await until(()=>clock(p),x=>x.running&&x.calendarSessionId==='synthetic-current-calendar','true active schedule overrides idle duration');
   assert.equal(active.mode,'Custom');
   assert.equal(active.subjectId,'synthetic-physics');
   assert.equal(active.totalSeconds,wholeSeconds);
   assert.notEqual(active.totalSeconds,1500);
   await preserved(p,rated);
   console.log('PASS active Calendar remains authoritative: exact Physics ID and remaining time, not the Pomodoro preset.');
  });
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:120});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
