const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.TASK_DELETE_ORIGIN||'http://127.0.0.1:4790';
const A='synthetic-task-delete-a',B='synthetic-task-delete-b';
const title='Same title worksheet',math='synthetic-maths',chem='synthetic-chemistry';
const old=process.env.CHECK_DELETE_BASELINE==='1';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:typeof n==='string'});
const modal=p=>p.getByRole('dialog',{name:'Review task deletion',exact:true});
const picker=p=>p.getByRole('combobox',{name:'Filter by subject',exact:true});
const offered=(p,owner=A)=>p.evaluate(owner=>window[owner](),owner);
const toasts=p=>p.getByTestId('fixture-delete-toasts').textContent().then(JSON.parse);
const disk=(p,uid=A)=>p.evaluate(uid=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('studyflow-browser-workspaces');req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{
  const db=req.result,tx=db.transaction('account-workspaces','readonly');const row=tx.objectStore('account-workspaces').get(uid);
  tx.oncomplete=()=>{db.close();resolve(row.result);};tx.onabort=()=>{db.close();reject(tx.error);};
 };
}),uid);
async function until(get,test,label){
 for(let i=0;i<140;i++){
  const value=await get();if(test(value))return value;
  await new Promise(r=>setTimeout(r,55));
 }
 throw Error('Timed out: '+label);
}
async function launch(dir){
 const context=await chromium.launchPersistentContext(dir,{args:['--no-sandbox'],timezoneId:'UTC',locale:'en-US',
  viewport:{width:1440,height:1000},reducedMotion:'reduce',serviceWorkers:'block'});
 await context.route('**/*',r=>{
  const u=new URL(r.request().url());return u.origin===origin&&!u.pathname.startsWith('/api/')?r.fallback():r.abort();
 });
 const p=await context.newPage();p.setDefaultTimeout(11000);
 await p.clock.setFixedTime(new Date('2028-02-29T10:00:00Z'));
 await p.goto(origin+'/tests/task-delete-review/fixture.html');
 await p.getByRole('heading',{name:'Tasks',exact:true}).waitFor();
 return {p,context};
}
async function selectBoth(p){
 await picker(p).selectOption(math);
 const checkbox=p.getByRole('checkbox',{name:'Select "'+title+'"',exact:true});
 await checkbox.first().check();
 assert.equal(await checkbox.last().isChecked(),false);
 await picker(p).selectOption(chem);
 await checkbox.check();
 await p.getByText('2 tasks selected',{exact:true}).waitFor();
 assert.equal(await checkbox.count(),1,'selected Maths task is hidden by Chemistry filter');
}
async function deleted(p){
 return until(()=>disk(p),d=>d.data.tasks.length===1&&d.data.tasks[0].id==='protected-decoy','exact target IDs removed');
}
function assertCleanup(row,seed){
 assert.deepEqual(row.data.tasks,seed.data.tasks.filter(t=>t.id==='protected-decoy'));
 const [goal,other]=row.data.goals;
 assert.equal(goal.current,0);
 assert.deepEqual(goal.milestones,seed.data.goals[0].milestones.filter(m=>m.id!=='math-link'));
 assert.deepEqual(other,seed.data.goals[1]);
 const {linkedTaskId,...kept}=seed.data.sessions[0];
 assert.equal(linkedTaskId,'selected-math');
 assert.deepEqual(row.data.sessions,[kept,seed.data.sessions[1]]);
}
const taskDrawer=p=>p.getByRole('dialog',{name:'Task Details',exact:true});
const inspector=p=>p.getByRole('region',{name:'Selected session details',exact:true});
const cancel=p=>btn(modal(p),'Cancel');
const confirm=p=>btn(modal(p),'Confirm deletion');
const stale=p=>p.getByRole('status').filter({hasText:'Nothing deleted. The selection or its links changed. Open a new review.'});
async function drawer(p){
 await picker(p).selectOption(math);
 await btn(p,new RegExp('^'+title+'.*MATH.*2028-02-29','u')).click();
 await taskDrawer(p).getByText('selected-math',{exact:true}).waitFor();
 await btn(taskDrawer(p),'Delete Task').click();
 await modal(p).waitFor();
}
async function preview(p,bulk=true){
 const d=modal(p);
 await d.waitFor();
 assert.equal(await cancel(p).evaluate(el=>document.activeElement===el),true,'Cancel is the first and safe focus target');
 assert.equal(await d.getByRole('list',{name:'Tasks to delete'}).getByRole('listitem').count(),bulk?2:1);
 assert.equal(await d.getByText(title,{exact:true}).count(),bulk?2:1);
 await d.getByText('Goal milestones removed: 1',{exact:true}).waitFor();
 await d.getByText('Maths linked goal · Linked Maths step',{exact:true}).waitFor();
 await d.getByText('Planner blocks kept and unlinked: 1',{exact:true}).waitFor();
 await d.getByText('Keep this linked Maths block · 2028-02-29',{exact:true}).waitFor();
 assert.doesNotMatch(await d.innerText(),/Protected same-title task link|Unrelated linked block/u);
 if(bulk){
  await d.getByText('Maths · 2028-02-29 · Hidden by current filters',{exact:true}).waitFor();
  await d.getByText('Chemistry · 2028-02-29',{exact:true}).waitFor();
  await d.getByText(/2 tasks to delete · 1 outside the current filters/u).waitFor();
 }else{
  await d.getByText('Maths · 2028-02-29',{exact:true}).waitFor();
  assert.doesNotMatch(await d.innerText(),/Chemistry/u);
 }
}
async function goalView(p){
 await btn(p,'Fixture Goals').click();
 const list=btn(p.getByRole('group',{name:'Goals view mode'}),'List');
 if(await list.getAttribute('aria-pressed')!=='true')await list.click();
 const expand=btn(p,'Expand Maths linked goal');
 if(await expand.count())await expand.click();
 await p.getByText('Standalone step to keep',{exact:true}).waitFor();
 assert.equal(await p.getByText('Linked Maths step',{exact:true}).count(),0);
}
async function plannerView(p){
 await btn(p,'Fixture Planner').click();
 await p.getByRole('tab',{name:/^agenda$/iu}).click();
 await p.getByRole('button').filter({has:p.getByText('Keep this linked Maths block',{exact:true})}).click();
 await inspector(p).getByText('Keep this linked Maths block',{exact:true}).waitFor();
 assert.equal(await btn(inspector(p),'Open task').count(),0);
 await p.getByRole('button').filter({has:p.getByText('Unrelated linked block',{exact:true})}).click();
 await btn(inspector(p),'Open task').waitFor();
}
async function withProfile(body){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-task-delete-'));
 let f;
 try{
  f=await launch(dir);
  return await body(f.p,async()=>{
   await f.context.close();
   f=await launch(dir);
   return f.p;
  });
 }finally{
  if(f)await f.context.close();
  await fs.rm(dir,{force:true,recursive:true,maxRetries:8,retryDelay:150});
 }
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 await withProfile(async(p,reopen)=>{
  const seed=await disk(p);
  await selectBoth(p);
  await btn(p,'Delete').click();
  if(old){
   assertCleanup(await deleted(p),seed);
   assert.equal(await modal(p).count(),0);
   console.log('BASELINE actual Tasks filters hid the selected Maths task; one Delete deleted both immediately, removed the completed linked milestone, lowered goal progress, kept and unlinked the Planner block.');
   return;
  }
  await preview(p);
  assert.deepEqual(await disk(p),seed);
  assert.deepEqual(await offered(p),[]);
  await cancel(p).click();
  await modal(p).waitFor({state:'hidden'});
  assert.equal(await btn(p,'Delete').evaluate(el=>document.activeElement===el),true);
  assert.deepEqual(await disk(p),seed);
  assert.deepEqual(await offered(p),[]);
  await btn(p,'Delete').click();
  await preview(p);
  await confirm(p).evaluate(el=>{el.click();el.click();});
  await modal(p).waitFor({state:'hidden'});
  const removed=await deleted(p);
  assertCleanup(removed,seed);
  assert.equal((await toasts(p)).filter(t=>t.text==='Deleted 2 tasks').length,1);
  const writes=await offered(p);
  assert.ok(writes.length>0);
  assert.ok(writes.every(d=>d.tasks.map(t=>t.id).join()==='protected-decoy'&&d.goals[0].current===0&&
    !d.goals[0].milestones.some(m=>m.id==='math-link')&&!Object.hasOwn(d.sessions[0],'linkedTaskId')));
  p=await reopen();
  assert.deepEqual(await disk(p),removed);
  await goalView(p);
  await plannerView(p);
  assertCleanup(await disk(p),seed); // Goals' independent view-mode preference may persist.
  console.log('PASS bulk exact hidden+visible review, safe focus/Cancel, exactly one approval, atomic observed cleanup and real cold Goals/Planner are honest.');
 });
 if(old)return;
 await withProfile(async p=>{
  const seed=await disk(p);
  await drawer(p);
  await preview(p,false);
  await p.keyboard.press('Escape');
  await modal(p).waitFor({state:'hidden'});
  assert.equal(await taskDrawer(p).count(),1);
  assert.deepEqual(await disk(p),seed);
  assert.deepEqual(await offered(p),[]);
  await btn(taskDrawer(p),'Delete Task').click();
  await preview(p,false);
  await confirm(p).click();
  const row=await until(()=>disk(p),d=>d.data.tasks.length===2,'drawer removes one exact task');
  assert.deepEqual(row.data.tasks,seed.data.tasks.filter(t=>t.id!=='selected-math'));
  assertCleanup({...row,data:{...row.data,tasks:row.data.tasks.filter(t=>t.id==='protected-decoy')}},seed);
  console.log('PASS drawer uses identical review, Escape returns to drawer; exact one record saved after Confirm only.');
 });
 await withProfile(async p=>{
  const seed=await disk(p);
  await selectBoth(p);
  await btn(p,'Delete').click();
  await p.evaluate(()=>window.fixtureTaskDelete.rename());
  await until(()=>disk(p),d=>d.data.tasks.find(t=>t.id==='selected-math').title==='Renamed hidden Maths task','concurrent rename settled');
  await confirm(p).click();
  await stale(p).waitFor();
  assert.equal((await disk(p)).data.tasks.length,3);
  assert.deepEqual((await disk(p)).data.goals,seed.data.goals);
  assert.deepEqual((await disk(p)).data.sessions,seed.data.sessions);
  await btn(p,'Delete').click();
  await modal(p).getByText('Renamed hidden Maths task',{exact:true}).waitFor();
  await p.evaluate(()=>window.fixtureTaskDelete.moveReviewedBlock());
  const moved=await until(()=>disk(p),d=>d.data.sessions[0].date==='2028-03-01','linked Planner block moved');
  await confirm(p).click();
  await stale(p).waitFor();
  assert.deepEqual(await disk(p),moved,'stale Planner review makes no additional write');
  await btn(p,'Delete').click();
  await modal(p).getByText('Keep this linked Maths block · 2028-03-01',{exact:true}).waitFor();
  await confirm(p).evaluate(el=>{window.fixtureTaskDelete.replaceLink();el.click();});
  const retargeted=await until(()=>disk(p),d=>d.data.goals[0].milestones[0].taskId==='protected-decoy','earlier transition goal retarget settled');
  await stale(p).waitFor();
  assert.equal(retargeted.data.tasks.length,3);
  assert.deepEqual(retargeted.data.sessions,moved.data.sessions);
  assert.ok((await offered(p)).every(d=>d.tasks.length===3),'no transient or partial delete reached writer');
  assert.ok(!(await toasts(p)).some(t=>/^Deleted/u.test(t.text)));
  console.log('PASS stale target, changed Planner link reference and earlier same-click queued Goal retarget reject all deletion with no transient write.');
 });
 await withProfile(async p=>{
  const [a,b]=await Promise.all([disk(p),disk(p,B)]);
  await selectBoth(p);
  await btn(p,'Delete').click();
  await confirm(p).evaluate(el=>{window.fixtureSwitchDeleteOwner();el.click();});
  await until(()=>p.getByTestId('fixture-delete-owner').textContent(),uid=>uid===B,'replacement account remount');
  await modal(p).waitFor({state:'hidden'});
  assert.deepEqual(await disk(p),a);
  assert.deepEqual(await disk(p,B),b);
  assert.deepEqual(await offered(p),[]);
  assert.deepEqual(await offered(p,B),[]);
  console.log('PASS changing workspace in the same event prevents confirmation from deleting either workspace.');
 });
}
main().catch(error=>{console.error(error);process.exitCode=1;});
