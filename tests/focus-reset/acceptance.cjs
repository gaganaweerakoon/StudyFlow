const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.FOCUS_RESET_ORIGIN || 'http://127.0.0.1:4452';
const root=origin+'/tests/focus-reset/fixture.html';
const start=new Date('2028-02-29T10:00:00.000Z');
const phoneRecordId='phone-33333333-3333-4333-8333-333333333333';
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const state=p=>p.getByTestId('focus-reset-state').textContent().then(JSON.parse);
const disk=p=>p.evaluate(()=>window.fixtureFocusReset.read());
const attempts=p=>p.evaluate(()=>window.fixtureFocusReset.attempts());
async function visits(p) {
 try { return await p.evaluate(()=>window.fixtureFocusReset?.nav()); }
 catch(error){
  if(/Execution context was destroyed|Cannot find context/u.test(error.message))return undefined;
  throw error;
 }
}
async function mounted(browser,phase,storageState) {
 const ctx=await browser.newContext({viewport:{width:1450,height:980},timezoneId:'UTC',serviceWorkers:'block',storageState});
 const page=await ctx.newPage();
 page.setDefaultTimeout(12000);
 await page.route('**/*',r=>{
   const url=new URL(r.request().url());
   if(url.origin!==origin)return r.abort();
   if(url.pathname==='/api/study-assistant/status')return r.fulfill({json:{geminiConfigured:false}});
   if(url.pathname.startsWith('/api/'))return r.abort();
   return r.fallback();
 });
 await page.clock.setFixedTime(start);
 await page.goto(root+'?phase='+phase);
 await page.getByTestId('focus-reset-state').waitFor({state:'attached'});
 assert.equal((await state(page)).settingsResetAvailable,true);
 return [ctx,page];
}
async function choose(p,category) {
 await button(p,'Data & Backup').click();
 await button(p.getByRole('region',{name:'Reset Workspace Data',exact:true}),'Reset workspace data').click();
 const modal=p.getByRole('dialog');
 await modal.getByRole('checkbox',{name:new RegExp('^'+category)}).check();
 return modal;
}
async function tracked(p,get,match,label){
 const end=Date.now()+10000;
 while(Date.now()<end){
  const x=await get(p);
  if(match(x))return x;
  await new Promise(resolve=>setTimeout(resolve,60));
 }
 throw Error('Timed out waiting for '+label);
}
function readAlert(page, expected) {
 return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>reject(Error('Expected Settings alert: '+expected)),8000);
  page.once('dialog',async dialog=>{
   clearTimeout(timeout);
   const msg=dialog.message();
   await dialog.accept();
   resolve(msg);
  });
 });
}
const blockedMessage=/Study Data was not reset.*Finish or discard.*Focus session.*pending rating/u;
const noStudyWrite=async p=>assert.ok((await attempts(p)).every(a=>a.kind==='ordinary'));
const dispatch=(p,name)=>p.evaluate(name=>window.dispatchEvent(new Event(name)),name);
const hold=(p,kind)=>p.evaluate(kind=>window.fixtureFocusReset.hold(kind),kind);
const isHeld=p=>p.evaluate(()=>window.fixtureFocusReset.held());
const release=(p,accepted=true)=>p.evaluate(value=>window.fixtureFocusReset.release(value),accepted);
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
 try {
  const [ctx,p]=await mounted(browser,'running');
  assert.equal((await state(p)).timer.running,true);
  const modal=await choose(p,'Study Data');
  if(process.env.CHECK_UNCHANGED_BASE==='1'){
   await button(modal,'Delete selected data').click();
   await tracked(p,visits,n=>n===2,'real reset reload');
   assert.equal((await disk(p)).data.focusClock,undefined);
   assert.equal((await state(p)).timer.running,false);
   assert.deepEqual((await disk(p)).data.focusHistory,[]);
   assert.ok((await attempts(p)).some(a=>a.kind==='destructive'));
   console.log('REPRO: unchanged desktop-shaped Settings Study Data reset durably clears the unfinished running timer and reloads idle.');
   return;
  }
  const activeBefore=await disk(p);
  const alert=readAlert(p,'running Focus');
  await button(modal,'Delete selected data').click();
  assert.match(await alert,blockedMessage);
  assert.equal(await visits(p),1);
  assert.equal((await state(p)).timer.running,true);
  assert.equal((await state(p)).timer.taskTitle,'Original synthetic Focus');
  assert.equal((await disk(p)).data.focusClock.timer.startedAtMs,activeBefore.data.focusClock.timer.startedAtMs);
  assert.equal((await disk(p)).data.notes.length,1);
  assert.equal((await disk(p)).data.focusHistory.length,1);
  assert.equal((await disk(p)).data.previousWorkspace.notes.length,1);
  await noStudyWrite(p);
  await ctx.close();

  // Enter the real modal while idle, submit while an ordinary durable write is
  // held, then engage Focus before the queued replacement can reach its write.
  const [raceContext,race]=await mounted(browser,'race');
  const raceModal=await choose(race,'Study Data');
  await hold(race,'ordinary');
  await dispatch(race,'fixture-ordinary-edit');
  await tracked(race,isHeld,k=>k==='ordinary','ordinary write held');
  const raceAlert=readAlert(race,'same-turn Focus vs ordinary ACK');
  await button(raceModal,'Delete selected data').click();
  await raceModal.waitFor({state:'hidden'});
  assert.equal(await isHeld(race),'ordinary');
  // Deliver the held writer acknowledgement and the new Start intent in the
  // same browser task, without first waiting for React's Focus repaint.
  await race.evaluate(()=>{
   window.fixtureFocusReset.release();
   window.dispatchEvent(new Event('fixture-focus-start'));
  });
  assert.match(await raceAlert,blockedMessage);
  const racePersisted=await tracked(race,disk,d=>d.data.focusClock?.timer.running,'legitimate running clock saved normally');
  assert.equal(racePersisted.data.preferences.major,'Legitimate queued ordinary edit');
  assert.equal(racePersisted.data.notes.length,1);
  assert.equal(racePersisted.data.focusHistory.length,1);
  assert.equal(await visits(race),1);
  await noStudyWrite(race);
  await raceContext.close();

  // A genuinely idle reset is still available; the same modal Cancel remains a no-op.
  const [idleContext,idle]=await mounted(browser,'idle');
  const idleFirst=await choose(idle,'Study Data');
  const cancelBaseline=await disk(idle);
  await button(idleFirst,'Cancel').click();
  await idleFirst.waitFor({state:'hidden'});
  assert.deepEqual(await disk(idle),cancelBaseline);
  await noStudyWrite(idle);
  const confirmed=await choose(idle,'Study Data');
  await hold(idle,'destructive');
  await button(confirmed,'Delete selected data').click();
  await tracked(idle,isHeld,k=>k==='destructive','idle reset dispatched but native-shaped write held');
  await button(idle,'Fixture toggle Focus').click();
  const fenced=await tracked(idle,state,s=>s.toasts.some(t=>t.text==='Study Data reset is finishing. Wait before starting Focus.'),'late Focus rejected during reset ACK');
  assert.equal(fenced.timer.running,false);
  assert.equal(fenced.timer.startedAtMs,undefined);
  const beforeLateInputs=await disk(idle);
  const writesBeforeLateInputs=await attempts(idle);
  await dispatch(idle,'fixture-phone-record');
  await dispatch(idle,'fixture-phone-start');
  await dispatch(idle,'fixture-stale-rating');
  await dispatch(idle,'fixture-stale-break');
  await idle.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const afterLateInputs=await state(idle);
  assert.deepEqual(afterLateInputs.timer,fenced.timer,'stale UI and phone actions cannot alter the accepted idle clock');
  assert.deepEqual(afterLateInputs.focusHistory,fenced.focusHistory,'no optimistic phone or stale-rating log');
  assert.deepEqual(afterLateInputs.offlineFocusReceipts,fenced.offlineFocusReceipts,'no phone receipt leaves the retry eligible');
  assert.equal(afterLateInputs.xpPoints,fenced.xpPoints,'no stale rating XP');
  assert.ok(afterLateInputs.toasts.every(t=>!(/Focus session logged|Break started|Returned to paused/u).test(t.text)));
  assert.deepEqual(await disk(idle),beforeLateInputs);
  assert.deepEqual(await attempts(idle),writesBeforeLateInputs,'no additional writes while the accepted replacement is held');
  assert.equal((await disk(idle)).data.notes.length,1,'no synthetic disk commitment while ACK held');
  await release(idle);
  await tracked(idle,visits,n=>n===2,'successful idle reset reloads after ACK');
  const saved=await disk(idle);
  assert.deepEqual(saved.data.notes,[]);
  assert.deepEqual(saved.data.focusHistory,[]);
  assert.deepEqual(saved.data.tasks,cancelBaseline.data.tasks);
  assert.deepEqual(saved.data.sessions,cancelBaseline.data.sessions);
  assert.deepEqual(saved.data.previousWorkspace.notes,[]);
  assert.deepEqual(saved.data.previousWorkspace.focusHistory,[]);
  assert.equal((await attempts(idle)).filter(a=>a.kind==='destructive').length,1);
  const [coldContext,cold]=await mounted(browser,'idle',await idleContext.storageState());
  assert.deepEqual((await state(cold)).focusHistory,[]);
  assert.equal((await state(cold)).timer.running,false);
  assert.deepEqual((await disk(cold)).data.tasks,saved.data.tasks);
  assert.equal((await state(cold)).offlineFocusReceipts[phoneRecordId],undefined);
  await dispatch(cold,'fixture-phone-record');
  const phoneSaved=await tracked(cold,disk,d=>d.data.preferences.offlineFocusReceipts?.[phoneRecordId]==='imported','original offline phone record eligible after reload');
  assert.deepEqual(phoneSaved.data.focusHistory.map(h=>h.id),[phoneRecordId]);
  await dispatch(cold,'fixture-phone-record');
  await cold.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.deepEqual((await disk(cold)).data.focusHistory.map(h=>h.id),[phoneRecordId],'retry does not duplicate the same record');
  await coldContext.close();
  await idleContext.close();

  // The temporary Focus fence is released after a positively rejected write.
  const [failedContext,failed]=await mounted(browser,'failed');
  const failedReset=await choose(failed,'Study Data');
  await hold(failed,'destructive');
  const failureAlert=readAlert(failed,'synthetic write rejection');
  await button(failedReset,'Delete selected data').click();
  await tracked(failed,isHeld,k=>k==='destructive','current write held before synthetic rejection');
  await release(failed,false);
  assert.match(await failureAlert,/Could not reset workspace data.*Synthetic write rejected before commit/u);
  assert.equal((await disk(failed)).data.notes.length,1);
  assert.equal(await visits(failed),1);
  await button(failed,'Fixture toggle Focus').click();
  await tracked(failed,state,s=>s.timer.running,'Focus available after rejected reset');
  await failedContext.close();

  const [ratedContext,rated]=await mounted(browser,'rated-break');
  assert.equal((await state(rated)).timer.phase,'break');
  assert.equal((await state(rated)).timer.running,false);
  assert.equal((await state(rated)).focusHistory.length,1);
  const ratedReset=await choose(rated,'Study Data');
  await button(ratedReset,'Delete selected data').click();
  await tracked(rated,visits,n=>n===2,'already rated history still resets with an untouched optional break');
  assert.deepEqual((await disk(rated)).data.focusHistory,[]);
  await ratedContext.close();

  const [tasksContext,tasks]=await mounted(browser,'running');
  const taskBefore=await disk(tasks);
  const tasksOnly=await choose(tasks,'Tasks');
  await button(tasksOnly,'Delete selected data').click();
  await tracked(tasks,visits,n=>n===2,'Tasks-only reset still accepted');
  const taskAfter=await disk(tasks);
  assert.deepEqual(taskAfter.data.tasks,[]);
  assert.equal(taskAfter.data.focusClock.timer.running,true);
  assert.equal(taskAfter.data.focusClock.timer.startedAtMs,taskBefore.data.focusClock.timer.startedAtMs);
  assert.deepEqual(taskAfter.data.focusHistory,taskBefore.data.focusHistory);
  assert.deepEqual(taskAfter.data.notes,taskBefore.data.notes);
  await noStudyWrite(tasks);
  await tasksContext.close();
  console.log('PASS actual Settings desktop-shaped writer: active and queued late Focus block Study Data; Cancel/idle reset and reload work; accepted reset fences stale Focus and phone receipts until real retry; failed write releases; Tasks-only preserves Focus.');
 } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
