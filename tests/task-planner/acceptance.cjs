// Actual Planner + Tasks drawer + independent Chromium-process browser storage.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.TASK_PLANNER_ORIGIN || 'http://127.0.0.1:4399';
const title='Shared task title';
const fixture=origin+'/tests/task-planner/fixture.html';
const today='2028-02-29', start=new Date(today+'T10:00:00Z');
const state=p=>p.getByTestId('task-planner-state').textContent().then(JSON.parse);
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const queue=p=>p.locator('section').filter({has:p.getByRole('heading',{name:'Unscheduled Tasks',exact:true})});
const inspect=p=>p.getByRole('region',{name:'Selected session details',exact:true});
const auto=(page,subject,name=title)=>button(queue(page),'Auto-schedule '+name+' · '+subject);
const taskDrawer=p=>p.getByRole('dialog',{name:'Task Details',exact:true});
const manual=p=>p.getByRole('dialog',{name:'Schedule Block',exact:true});
const cell=(p,date,hour)=>p.locator(`[data-planner-cell="${date}/${hour}"]`);
const notice='This task changed or is already scheduled. Choose it again in Unscheduled Tasks.';
const disk=(p,mode='default')=>p.evaluate(mode=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('studyflow-browser-workspaces',1);
 req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{
  const db=req.result;
  const tx=db.transaction('account-workspaces','readonly');
  const row=tx.objectStore('account-workspaces').get('synthetic-task-planner-'+mode);
  tx.oncomplete=()=>{db.close();resolve(row.result);};
  tx.onabort=()=>{db.close();reject(tx.error);};
 };
}),mode);
async function until(get,match,label){
 const end=Date.now()+10000;
 while(Date.now()<end){
  const value=await get();
  if(match(value))return value;
  await new Promise(resolve=>setTimeout(resolve,60));
 }
 throw Error('Timed out waiting for '+label);
}
async function mounted(ctx,mode){
 const page=await ctx.newPage();
 page.setDefaultTimeout(12000);
 await page.clock.setFixedTime(start);
 await page.goto(fixture+(mode==='manual'?'?scenario=manual':''));
 await page.getByTestId('task-planner-state').waitFor({state:'attached'});
 await button(page,'Fixture planner').click();
 return page;
}
async function dragFrom(p,subject,name=title){
 const transfer=await p.evaluateHandle(()=>new DataTransfer());
 await auto(p,subject,name).locator('xpath=..').dispatchEvent('dragstart',{dataTransfer:transfer});
 return transfer;
}
async function drop(p,transfer,date,hour){
 const square=cell(p,date,hour);
 await square.dispatchEvent('dragover',{dataTransfer:transfer});
 await square.dispatchEvent('drop',{dataTransfer:transfer});
 await transfer.dispose();
}
async function openBlockFromAgenda(page, name) {
 await page.getByRole('tab',{name:/^agenda$/i}).click();
 await page.locator('.planner-calendar').getByRole('button').filter({has:page.getByText(name,{exact:true})}).click();
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-task-planner-'));
 const blocked=[];
 let context;
 const launch=async()=>{
  const ctx=await chromium.launchPersistentContext(profile,{executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox'],
   timezoneId:'UTC',viewport:{width:1440,height:950},serviceWorkers:'block'});
  await ctx.route('**/*',r=>{
   const url=new URL(r.request().url());
   if(url.origin!==origin)return r.abort();
   if(url.pathname.startsWith('/api/')){blocked.push(url.pathname);return r.abort();}
   return r.fallback();
  });
  return ctx;
 };
 try {
  context=await launch();
  const page=await mounted(context);
  const seed=await state(page);
  assert.deepEqual(seed.tasks.map(t=>t.id),['maths-a','physics-b']);
  assert.equal(seed.sessions[0].id,'unrelated-calendar-same-title');
  if(process.env.CHECK_UNCHANGED_BASE==='1') {
   await queue(page).getByText('All open tasks are already scheduled on your calendar.',{exact:true}).waitFor();
   assert.equal(await button(queue(page),'Auto-schedule '+title).count(),0);
   console.log('REPRO actual Planner: unrelated calendar title hides both independent Maths and Physics task IDs.');
   return;
  }
  await auto(page,'Maths').waitFor();
  await auto(page,'Physics').waitFor();
  await auto(page,'Physics').click();
  const linkedPhysics=(await state(page)).sessions.find(s=>s.linkedTaskId==='physics-b');
  assert.ok(linkedPhysics);
  assert.equal(linkedPhysics.subjectId,'synthetic-physics');
  assert.equal(linkedPhysics.startHour,10.5,'existing conflict-free slot search still chooses a future slot');
  assert.equal(linkedPhysics.notes,'Physics provenance canary');
  assert.equal(await auto(page,'Physics').count(),0);
  await auto(page,'Maths').waitFor();
  assert.deepEqual((await state(page)).tasks,seed.tasks);
  assert.deepEqual((await state(page)).goals,seed.goals);

  await button(inspect(page),'Edit').click();
  const edit=page.getByRole('dialog',{name:'Edit Scheduled Block',exact:true});
  await edit.getByRole('textbox',{name:'Title',exact:true}).fill('Renamed calendar block');
  await edit.getByLabel('Date',{exact:true}).fill('2028-03-01');
  await button(edit,'Save Changes').click();
  await button(page,'Fixture rename Physics').click();
  await button(page,'Fixture move Physics task').click();
  const moved=(await state(page)).sessions.find(s=>s.id===linkedPhysics.id);
  assert.equal(moved.date,'2028-03-01');
  assert.equal(moved.title,'Renamed calendar block');
  assert.equal(moved.linkedTaskId,'physics-b');
  await page.evaluate(id=>window.fixtureTaskPlanner.openPlannerLinkedTask(id,'maths-a'),moved.id);
  await until(()=>state(page),d=>d.toasts.some(t=>t.text==='The linked task is no longer available.'),'stale drawer target rejected');
  assert.equal((await state(page)).route,'planner');
  await button(inspect(page),'Open task').click();
  await taskDrawer(page).getByRole('heading',{name:'Renamed Physics',exact:true}).waitFor();
  await taskDrawer(page).getByText('Physics provenance canary',{exact:true}).waitFor();
  assert.equal(await taskDrawer(page).getByText('Maths provenance canary',{exact:true}).count(),0);
  await button(taskDrawer(page),'Close task drawer').click();
  await button(page,'Fixture planner').click();
  await drop(page,await dragFrom(page,'Maths'),today,15);
  const linkedMath=(await state(page)).sessions.find(s=>s.linkedTaskId==='maths-a');
  assert.ok(linkedMath);
  assert.equal(linkedMath.startHour,15);
  assert.equal(linkedMath.subjectId,'synthetic-maths');
  await button(inspect(page),'Open task').click();
  await taskDrawer(page).getByText('Maths provenance canary',{exact:true}).waitFor();
  await button(taskDrawer(page),'Delete Task').click();
  await button(page.getByRole('dialog',{name:'Review task deletion',exact:true}),'Confirm deletion').click();
  const persisted=await until(()=>disk(page),d=>!d.data.tasks.some(t=>t.id==='maths-a')&&d.data.sessions.length===3,'task deletion persisted');
  assert.ok(persisted.data.sessions.some(s=>s.id===linkedMath.id&&!Object.hasOwn(s,'linkedTaskId')));
  assert.equal(persisted.data.sessions.find(s=>s.id===linkedPhysics.id).linkedTaskId,'physics-b');
  assert.deepEqual(persisted.data.goals,seed.goals);
  assert.deepEqual(persisted.data.sessions.find(s=>s.id===seed.sessions[0].id),seed.sessions[0]);

  await context.close();
  context=await launch();
  const reopened=await mounted(context);
  assert.deepEqual((await state(reopened)).sessions,persisted.data.sessions);
  await openBlockFromAgenda(reopened,'Renamed calendar block');
  await button(inspect(reopened),'Open task').click();
  await taskDrawer(reopened).getByText('Physics provenance canary',{exact:true}).waitFor();
  await button(taskDrawer(reopened),'Close task drawer').click();
  await button(reopened,'Fixture planner').click();
  await openBlockFromAgenda(reopened,'Renamed calendar block');
  await button(inspect(reopened),'Complete').click();
  await auto(reopened,'Maths','Renamed Physics').waitFor();
  await button(inspect(reopened),'Open task').waitFor();

  // Existing no-slot manual fallback: cancellation/failed stale submission zero calendar writes.
  const packed=await mounted(context,'manual');
  await auto(packed,'Maths').click();
  await manual(packed).getByText('This task is scheduled as one study block. It does not repeat.',{exact:true}).waitFor();
  assert.equal(await manual(packed).getByRole('combobox',{name:'Block type',exact:true}).isDisabled(),true);
  const cancelBase=await disk(packed,'manual');
  await button(manual(packed),'Cancel').click();
  await manual(packed).waitFor({state:'hidden'});
  assert.deepEqual(await disk(packed,'manual'),cancelBase);
  await auto(packed,'Physics').click();
  await packed.evaluate(()=>window.fixtureTaskPlanner.renamePhysics());
  const afterRename=await until(()=>disk(packed,'manual'),d=>d.data.tasks.some(t=>t.title==='Renamed Physics'),'fixture task rename persisted');
  await button(manual(packed),'Schedule Block').click();
  await until(()=>state(packed),d=>d.toasts.some(t=>t.message===notice||t.text===notice),'stale manual placement rejected');
  assert.deepEqual(await disk(packed,'manual'),afterRename);
  await button(manual(packed),'Cancel').click();
  await auto(packed,'Maths').click();
  await manual(packed).getByLabel('Date',{exact:true}).fill('2028-03-10');
  await manual(packed).getByRole('textbox',{name:'Block title',exact:true}).fill('Selected later Maths block');
  await button(manual(packed),'Schedule Block').click();
  const manualCommit=await until(()=>disk(packed,'manual'),d=>d.data.sessions.some(s=>s.linkedTaskId==='maths-a'),'manual block persisted');
  const chosen=manualCommit.data.sessions.find(s=>s.linkedTaskId==='maths-a');
  assert.equal(chosen.title,'Selected later Maths block');
  assert.equal(chosen.date,'2028-03-10');
  assert.equal(chosen.blockType,'study');
  assert.ok(!chosen.recurring);
  await auto(packed,'Physics','Renamed Physics').waitFor();

  // Wait for an actual drag to capture Physics, delete that ID, then drop on valid next-week cell.
  const transfer=await dragFrom(packed,'Physics','Renamed Physics');
  // This alias is only for the synthetic owner mutation while a native drag is held.
  await packed.evaluate(()=>window.fixtureTaskPlanner.deletePhysics());
  const beforeDrop=await until(()=>disk(packed,'manual'),d=>!d.data.tasks.some(t=>t.id==='physics-b'),'fixture task deletion persisted');
  const earlierNotices=new Set((await state(packed)).toasts.map(t=>t.id));
  await drop(packed,transfer,'2028-03-10',16);
  await until(()=>state(packed),d=>d.toasts.some(t=>t.text===notice&&!earlierNotices.has(t.id)),'stale drag refused');
  assert.deepEqual(await disk(packed,'manual'),beforeDrop);
  assert.deepEqual(blocked,[]);
  console.log('PASS actual Planner: duplicate-title isolation, exact auto/drag/manual, rename/move and cold reopen, exact Tasks drawer, stale/cancel rejection and deletion detach.');
 } finally {
  await context?.close();
  await fs.rm(profile,{recursive:true,force:true});
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
