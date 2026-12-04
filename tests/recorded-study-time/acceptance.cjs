const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.RECORDED_TIME_ORIGIN||'http://127.0.0.1:4740';
const baseline=process.env.CHECK_RECORDED_TIME_BASELINE==='1';
const epoch=new Date('2028-02-29T10:00:00Z');
const title='Chemistry planned block';
const chemistry='synthetic-chemistry',physics='synthetic-physics';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:typeof n==='string'});
const heading=(p,n)=>p.getByRole('heading',{name:n,exact:true});
const focusTimer=p=>p.getByTestId('fixture-timer').textContent().then(JSON.parse);
const overview=p=>heading(p,'Planned vs Actual Study Time').locator('..');
const metrics=p=>p.getByRole('region',{name:'Study metrics summary',exact:true});
const card=(loc,label)=>loc.getByText(label,{exact:true}).locator('..');
const chartFilter=p=>p.getByRole('combobox',{name:'Filter analytics by subject'});
const api=[];
assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);

async function until(get,test,label){
 for(let i=0;i<100;i++){
  const value=await get();
  if(test(value))return value;
  await new Promise(r=>setTimeout(r,65));
 }
 throw Error('Timed out: '+label);
}
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
 const r=indexedDB.open('studyflow-browser-workspaces');
 r.onerror=()=>reject(r.error);
 r.onsuccess=()=>{
  const db=r.result;
  const tx=db.transaction('account-workspaces','readonly');
  const req=tx.objectStore('account-workspaces').get('synthetic-actual-study-hours');
  tx.oncomplete=()=>{db.close();resolve(req.result);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 };
}));
async function launch(profile,when){
 const context=await chromium.launchPersistentContext(profile,{viewport:{width:1420,height:1040},
  timezoneId:'UTC',reducedMotion:'reduce',serviceWorkers:'block',args:['--no-sandbox']});
 await context.route('**/*',r=>{
  const url=new URL(r.request().url());
  if(url.origin!==origin)return r.abort();
  if(url.pathname==='/api/study-assistant/status'&&r.request().method()==='GET'){
   return r.fulfill({json:{geminiConfigured:false}});
  }
  if(url.pathname.startsWith('/api/')){api.push(url.pathname);return r.abort();}
  return r.fallback();
 });
 const p=await context.newPage();
 p.setDefaultTimeout(12000);
 await p.clock.install({time:new Date(when.getTime()-1000)});
 await p.clock.pauseAt(when);
 await p.goto(origin+'/tests/recorded-study-time/fixture.html');
 await p.getByTestId('fixture-timer').waitFor({state:'attached'});
 return {p,context};
}
async function assertDashboard(p,min,total,weekly){
 await btn(p,'Fixture Dashboard').click();
 await overview(p).getByText(total+'h actual',{exact:true}).waitFor();
 await overview(p).getByText('3.5h planned',{exact:true}).waitFor();
 const daily=card(metrics(p),baseline?'Study time today':'Focus time today').locator('..');
 assert.match(await daily.innerText(),new RegExp('(?:^|\\s)'+min+'\\s+/ 3.5h','u'));
 const week=card(metrics(p),baseline?'Weekly study hours':'Weekly focus time');
 assert.match(await week.innerText(),new RegExp('(?:^|\\s)'+weekly+'h\\s+of 3.5h planned','u'));
}
async function assertAnalytics(p,subject,total,adherence){
 await btn(p,'Fixture Analytics').click();
 await chartFilter(p).selectOption(subject);
 const hours=card(p,'Total study hours (weekly)');
 await hours.getByText(total+'h',{exact:true}).waitFor();
 await hours.getByText(baseline?'Logged focus and completed study blocks':'Logged Focus sessions only',{exact:true}).waitFor();
 await card(p,'Schedule adherence').getByText(adherence,{exact:true}).waitFor();
}
async function assertSubjectBars(p,actual,planned){
 const panel=heading(p,'Weekly Planned vs Logged by Subject').locator('..');
 const bars=panel.locator('.recharts-wrapper');
 await bars.scrollIntoViewIfNeeded();
 const box=await bars.boundingBox();
 assert.ok(box?.width&&box?.height);
 await p.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await p.clock.runFor(33);
 const tooltip=panel.locator('.recharts-tooltip-wrapper');
 await tooltip.getByText('Logged (h)',{exact:true}).waitFor({timeout:3500}).catch(async error=>{
  console.error('Subject chart actual tooltip:',await panel.innerText(),await p.locator('.recharts-tooltip-wrapper').allTextContents());
  throw error;
 });
 const metric=label=>tooltip.getByText(label,{exact:true}).locator('..').locator('.recharts-tooltip-item-value').textContent();
 assert.equal(await metric('Logged (h)'),actual);
 assert.equal(await metric('Planned (h)'),planned);
}
async function completeClock(p,minutes){
 await btn(p,'Fixture Focus').click();
 await btn(p,'Complete session and rate focus').click();
 const dialog=p.getByRole('dialog',{name:'Focus Session Summary'});
 await dialog.getByText(new RegExp('^'+minutes+'m focused on','u')).waitFor();
 await btn(dialog,'Rate focus 4 out of 5').click();
 await btn(dialog,'Save & Start Break').click();
 await dialog.waitFor({state:'hidden'});
 await p.clock.runFor(3500);
}
async function startClock(p,subject,sessionTitle){
 await btn(p,'Fixture Focus').click();
 const skip=btn(p,'Return to paused focus session');
 if(await skip.isVisible())await skip.click();
 await p.getByLabel('Subject',{exact:true}).selectOption(subject);
 await p.getByLabel('Activity or linked task',{exact:true}).fill(sessionTitle);
 await btn(p,'Start Focus').click();
 await until(()=>focusTimer(p),f=>f.running&&f.subjectId===subject&&f.taskTitle===sessionTitle,'actual Focus timer starts');
}
async function main(){
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-recorded-time-'));
 let host;
 try{
  host=await launch(profile,epoch);
  const p=host.p;
  await btn(p,'Fixture Planner').click();
  await btn(p,new RegExp('^'+title+',','u')).click();
  await btn(p,'Complete').click();
  await p.clock.runFor(3500);
  const completed=await until(()=>disk(p),d=>d?.data?.sessions.find(s=>s.title===title)?.status==='completed','real Planner Complete persists');
  assert.equal(completed.data.focusHistory.length,0);
  assert.deepEqual(completed.data.sessions.map(s=>[s.status,s.durationHours]),[['completed',1.5],['missed',2]]);
  await assertDashboard(p,baseline?'1h 30m':'0m',baseline?'1.5':'0',baseline?'1.5':'0.0');
  await assertAnalytics(p,'all',baseline?'1.5':'0.0',baseline?'42.9%':'0.0%');
  await assertAnalytics(p,chemistry,baseline?'1.5':'0.0',baseline?'100.0%':'0.0%');
  if(!baseline)await assertSubjectBars(p,'0','1.5');
  await assertAnalytics(p,physics,'0.0','0.0%');
  assert.deepEqual(await disk(p),completed,'metrics/filters alone did not write workspace or change Planner');
  if(baseline){
   console.log('BASELINE: actual Planner Complete persists 90min planned Chemistry with zero Focus; Dashboard and Analytics incorrectly display 90min Actual of 210min planned.');
   return;
  }
  await startClock(p,chemistry,'Chemistry measured focus');
  await p.clock.fastForward(25*60_000);
  await until(()=>focusTimer(p),f=>f.elapsedSeconds===1500,'25 actual timed minutes');
  await completeClock(p,25);
  const saved=await until(()=>disk(p),d=>d?.data.focusHistory?.length===1,'25 minutes logged durably');
  assert.equal(saved.data.focusHistory[0].durationMinutes,25);
  assert.equal(saved.data.focusHistory[0].subjectId,chemistry);
  assert.deepEqual(saved.data.sessions,completed.data.sessions);
  await assertDashboard(p,'25m','0.4','0.4');
  await assertAnalytics(p,'all','0.4','12.0%');
  await assertAnalytics(p,chemistry,'0.4','28.0%');
  await assertAnalytics(p,physics,'0.0','0.0%');
  assert.deepEqual(await disk(p),saved);
  const now=new Date(await p.evaluate(()=>Date.now()));
  await host.context.close();
  host=await launch(profile,now);
  const cold=host.p;
  const remembered=await disk(cold);
  assert.deepEqual(remembered.data.focusHistory,saved.data.focusHistory);
  await assertDashboard(cold,'25m','0.4','0.4');
  await assertAnalytics(cold,'all','0.4','12.0%');
  await startClock(cold,physics,'Physics measured overtime');
  await cold.clock.fastForward(15*60_000);
  await until(()=>focusTimer(cold),f=>f.elapsedSeconds===900,'15 actual live timed minutes');
  await assertDashboard(cold,'40m','0.7','0.7');
  await assertAnalytics(cold,'all','0.4','12.0%');
  await assertAnalytics(cold,physics,'0.0','0.0%');
  assert.deepEqual((await disk(cold)).data.focusHistory,saved.data.focusHistory,'active clock is not a saved Focus row');
  await cold.clock.fastForward(20*60_000);
  await until(()=>focusTimer(cold),f=>f.elapsedSeconds===2100,'35 actual timed minutes including overtime');
  await assertDashboard(cold,'1h','1','1.0');
  await assertAnalytics(cold,'all','0.4','12.0%');
  await completeClock(cold,35);
  const finished=await until(()=>disk(cold),d=>d?.data.focusHistory?.length===2,'35 minutes including real overtime saved');
  assert.equal(finished.data.focusHistory[0].durationMinutes,35);
  assert.equal(finished.data.focusHistory[0].subjectId,physics);
  assert.deepEqual(finished.data.sessions,completed.data.sessions);
  await assertDashboard(cold,'1h','1','1.0');
  await assertAnalytics(cold,'all','1.0','28.6%');
  await assertAnalytics(cold,physics,'0.6','29.0%');
  await assertSubjectBars(cold,'0.58','2');
  await assertAnalytics(cold,chemistry,'0.4','28.0%');
  await assertSubjectBars(cold,'0.42','1.5');
  assert.deepEqual(await disk(cold),finished);
  assert.deepEqual(api,[]);
  console.log('PASS actual Planner to Dashboard/Analytics: unlogged completion 0m, 210m plan intact; real 25m survives reopen; live +15m Dashboard-only; real 35m overtime logged once with proper subject filtering and no metrics writes/provider request.');
 }finally{
  if(host) await host.context.close();
  await fs.rm(profile,{force:true,recursive:true,maxRetries:8,retryDelay:130});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
