const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.CLEAR_COMPLETED_ORIGIN||'http://127.0.0.1:4680';
const prompt='Clear completed tasks in @Physics';
const btn=(parent,name)=>parent.getByRole('button',{name,exact:true});
const pip=p=>p.getByLabel('Pip',{exact:true}).last();
const review=p=>pip(p).getByRole('region',{name:'Confirm destructive action',exact:true});
const state=p=>p.getByTestId('clear-tasks-state').textContent().then(JSON.parse);
const ndjson=events=>({contentType:'application/x-ndjson',body:[...events,{type:'done'}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('studyflow-browser-workspaces',1);
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result;
    const tx=db.transaction('account-workspaces','readonly');
    const row=tx.objectStore('account-workspaces').get('synthetic-pip-clear-completed');
    tx.oncomplete=()=>{db.close();resolve(row.result);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function submit(p,text=prompt){
  await p.getByRole('textbox',{name:'Message Pip'}).fill(text);
  await btn(p,'Send message').click();
}
async function harness(root){
  const profile=await fs.mkdtemp(path.join(root,'profile-'));
  const main=[], intents=[],unexpected=[];
  let context;
  let suggestion={completedOnly:true,subjectId:'fixture-maths'};
  const launch=async()=>{
    context=await chromium.launchPersistentContext(profile,{args:['--no-sandbox'],timezoneId:'UTC',
      viewport:{width:1440,height:950},serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
      if(!url.pathname.startsWith('/api/'))return route.fallback();
      if(url.pathname!=='/api/study-assistant/chat'){unexpected.push(url.pathname);return route.abort();}
      const req=route.request().postDataJSON();
      if(req.prompt.startsWith('Generate 2 or 3 concise') || req.prompt.startsWith('Write a crisp 3 to 6 word title'))
        return route.fulfill(ndjson([{type:'text',text:'[]'}]));
      if(req.studyGeneration==='turn_intent'){
        intents.push(req);
        return route.fulfill(ndjson([{type:'text',text:JSON.stringify({
          routingText:req.prompt,explicitWrite:true,tool:'delete_tasks',detailed:false,reminder:'none',
        })}]));
      }
      main.push(req);
      return route.fulfill(ndjson([{type:'text',text:'Unverified fixture claim'},
        {type:'action',action:'delete_tasks',arguments:suggestion}]));
    });
    const p=await context.newPage();
    p.setDefaultTimeout(12000);
    await p.clock.setFixedTime(new Date('2028-02-29T10:00:00Z'));
    await p.goto(origin+'/tests/clear-completed/fixture.html');
    await p.getByTestId('clear-tasks-state').waitFor({state:'attached'});
    await btn(p,'Fixture Pip').click();
    await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    return p;
  };
  return {launch, main,intents,unexpected,setSuggestion:value=>{suggestion=value;},
    async close(){await context?.close();context=undefined;}};
}
async function baseline(root){
  const h=await harness(root);
  try{
    const p=await h.launch();
    h.setSuggestion({completedOnly:true});
    await submit(p);
    const details=await review(p).innerText();
    assert.match(details,/Clear 4 completed tasks/);
    await btn(p,'Reopen reviewed task').click();
    await p.waitForFunction(()=>{
      const element=document.querySelector('[data-testid="clear-tasks-state"]');
      return element&&JSON.parse(element.textContent).tasks.some(x=>x.id==='phys-shared'&&x.status==='todo');
    });
    await btn(review(p),'Confirm & Delete').click();
    await pip(p).getByText('Deleted 4 tasks.',{exact:true}).first().waitFor();
    assert.deepEqual((await disk(p)).data.tasks.map(x=>x.id),['phys-late']);
    assert.equal(h.main.length,1);
    console.log('baseline reproduced: @Physics review included all four globally completed tasks, then deleted the reopened Physics task, same-title Maths, and unassigned task');
  }finally{await h.close();}
}
const staleText='The reviewed tasks, subject, or workspace changed.';
const receiptText='Deleted 2 completed tasks in Physics.';
const ids=record=>record.data.tasks.map(row=>row.id).sort();
const taskRow=(record,id)=>record.data.tasks.find(row=>row.id===id);
const lastReply=(page,part)=>pip(page).getByText(part,{exact:false}).last();
const approve=page=>btn(review(page),'Confirm & Delete');
const offered=page=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('qa-clear-offered')||'[]'));
const eventCount=page=>page.evaluate(()=>Number(sessionStorage.getItem('qa-clear-writes')||'0'));
const notice=(page,text)=>page.locator('.pip-notice').getByText(text,{exact:false});
async function awaitReviewed(page){
  await review(page).getByText('Clear 2 completed tasks in Physics',{exact:true}).waitFor();
  await review(page).getByText('Shared assignment (due 2028-02-29)',{exact:true}).waitFor();
  await review(page).getByText('Reviewed Physics worksheet (due 2028-02-29)',{exact:true}).waitFor();
  const shown=await review(page).innerText();
  assert.doesNotMatch(shown,/Maths|Unassigned|Completed after review/);
}
async function waitForTask(page,id,check){
  const limit=Date.now()+6000;
  while(Date.now()<limit){
    const stored=await disk(page);
    if(check(taskRow(stored,id))) return stored;
    await page.waitForTimeout(35);
  }
  throw new Error('Timed out waiting for persisted task '+id);
}
async function checkPositive(root){
  const h=await harness(root);
  try {
    let p=await h.launch();
    const before=await disk(p);
    await submit(p); await awaitReviewed(p);
    assert.deepEqual((await disk(p)).data,before.data);
    await btn(review(p),'Cancel').click();
    await lastReply(p,'no changes were made').waitFor();
    assert.deepEqual((await disk(p)).data,before.data);
    assert.equal(await eventCount(p),0);
    await submit(p); await awaitReviewed(p);
    await btn(p,'Finish task after review').click();
    await waitForTask(p,'phys-late',row=>row?.status==='done');
    await btn(p,'Double confirm').click();
    await pip(p).getByText(receiptText,{exact:true}).first().waitFor();
    const removed=await disk(p);
    assert.deepEqual(ids(removed),['math-decoy','phys-late','without-subject']);
    assert.deepEqual(taskRow(removed,'math-decoy'),taskRow(before,'math-decoy'));
    assert.deepEqual(taskRow(removed,'without-subject'),taskRow(before,'without-subject'));
    assert.equal(taskRow(removed,'phys-late').status,'done');
    assert.deepEqual(removed.data.goals[0].milestones,[before.data.goals[0].milestones[1]]);
    assert.deepEqual(removed.data.sessions,[{...before.data.sessions[0],linkedTaskId:undefined},before.data.sessions[1]]
      .map(row=>JSON.parse(JSON.stringify(row))));
    assert.deepEqual(removed.data.subjects,before.data.subjects);
    assert.equal(removed.data.xpPoints,before.data.xpPoints);
    const destructiveWrites=await offered(p);
    assert.ok(destructiveWrites.length>0);
    for(const write of destructiveWrites) assert.deepEqual(write,{
      removed:['phys-shared','phys-review'],danglingGoal:false,danglingSession:false,
    });
    const link=btn(pip(p),'Open Tasks');
    await link.click();
    await p.getByRole('heading',{name:'Tasks',exact:true}).waitFor();
    assert.equal(h.intents.length+h.main.length,0);
    assert.deepEqual(h.unexpected,[]);
    await h.close();
    p=await h.launch();
    assert.deepEqual((await disk(p)).data,removed.data);
    assert.deepEqual((await state(p)).tasks,removed.data.tasks);
    console.log('positive: Cancel unchanged, curated Physics-only 2-row list, late task untouched, exact one-time receipt and Tasks link, cleanup and unchanged decoys survive cold reopen, zero classifier/provider calls');
  }finally{await h.close();}
}
async function checkStale(root,mode,mutation){
  const h=await harness(root);
  try {
    const p=await h.launch();
    await submit(p); await awaitReviewed(p);
    await btn(p,mode).click();
    if (mode==='Replace workspace identically')
      await p.waitForFunction(()=>sessionStorage.getItem('qa-clear-recovered')==='yes');
    if (mutation) await waitForTask(p,...mutation);
    if (!(mode.includes('Queued')||mode.includes('microtask'))) await approve(p).click();
    await lastReply(p,staleText).waitFor();
    assert.equal(await pip(p).getByText(receiptText,{exact:true}).count(),0);
    assert.equal(await btn(pip(p),'Open Tasks').count(),0);
    const record=await disk(p);
    assert.ok(taskRow(record,'phys-review'));
    assert.ok(taskRow(record,'math-decoy'));
    assert.ok(taskRow(record,'without-subject'));
    assert.equal(await eventCount(p),0);
    const snapshots=await offered(p);
    if (mode==='Delete reviewed task elsewhere') {
      assert.ok(snapshots.length>0);
      for(const snap of snapshots) assert.deepEqual(snap,{removed:['phys-shared'],danglingGoal:false,danglingSession:false});
    } else assert.deepEqual(snapshots,[]); // even a transient partial destructive write fails acceptance
    assert.equal(h.intents.length+h.main.length,0);
    console.log('stale refused as a whole:',mode,ids(record));
  }finally{await h.close();}
}
async function checkBoundaries(root){
  const h=await harness(root);
  try {
    const p=await h.launch();
    const before=await disk(p);
    for (const words of ['Clear completed tasks','Clear completed tasks in @Physics and @Maths',
        'Clear completed tasks in @Physics chapter 1','Clear completed tasks in @Unknown',
        'Clear completed tasks in @Physics tomorrow']) {
      await submit(p,words);
      await notice(p,'Nothing deleted.').waitFor();
      assert.equal(await review(p).count(),0,words);
    }
    await btn(p,'Toggle fixture Workspace').click();
    await submit(p);
    await notice(p,'Nothing deleted.').waitFor();
    assert.equal(await review(p).count(),0);
    await btn(p,'Toggle fixture Workspace').click();
    assert.equal(h.intents.length+h.main.length,0);
    // A provider-only completed batch cannot steal a legitimate named delete
    // request, even if it substitutes another subject or explicit IDs.
    h.setSuggestion({completedOnly:true,ids:['math-decoy']});
    await submit(p,'Delete the task named Reviewed Physics worksheet.');
    await lastReply(p,'No change was saved.').waitFor();
    assert.equal(h.main.length,1);
    assert.equal(await review(p).count(),0);
    assert.deepEqual((await disk(p)).data,before.data);
    h.setSuggestion({ids:['phys-review']});
    await submit(p,'Delete the task named Reviewed Physics worksheet.');
    await review(p).getByText(/Delete 1 task · Reviewed Physics worksheet/).waitFor();
    await btn(review(p),'Cancel').click();
    await lastReply(p,'no changes were made').waitFor();
    assert.deepEqual((await disk(p)).data,before.data);
    assert.deepEqual(h.unexpected,[]);
    console.log('scope rejection, forged provider completedOnly refused, ordinary exact-ID confirmation unchanged');
  }finally{await h.close();}
}
async function checkFullListAndReload(root){
  const h=await harness(root);
  try {
    let p=await h.launch();
    await btn(p,'Add seven finished tasks').click();
    await p.waitForFunction(()=>{
      const element=document.querySelector('[data-testid="clear-tasks-state"]');
      return element&&JSON.parse(element.textContent).tasks.filter(row=>row.subjectId==='fixture-physics'&&row.status==='done').length===9;
    });
    await submit(p,'@Physics clear all completed tasks.');
    await review(p).getByText('Clear 9 completed tasks in Physics',{exact:true}).waitFor();
    const listed=review(p).getByRole('list',{name:'All reviewed completed tasks'});
    assert.equal(await listed.getByRole('listitem').count(),9);
    assert.equal(await listed.getByText('Reviewed Physics worksheet (due 2028-02-29)',{exact:true}).count(),1);
    assert.equal(await listed.getByText('Additional completed 7 (due 2028-02-29)',{exact:true}).count(),1);
    assert.doesNotMatch(await listed.innerText(), /Unassigned|Maths|Completed after review/);
    if (!(await disk(p)).data.tasks.some(row=>row.title==='Additional completed 7'))
      await p.waitForTimeout(100);
    const before=await disk(p);
    assert.equal(before.data.tasks.length,12);
    await h.close();
    p=await h.launch();
    assert.equal(await review(p).count(),0);
    assert.deepEqual((await disk(p)).data,before.data);
    assert.deepEqual(await offered(p),[]);
    assert.equal(h.intents.length+h.main.length,0);
    console.log('all nine identities visible rather than truncated; unopened permission never survives cold reload');
  }finally{await h.close();}
}
async function checkUnverified(root,fault){
  const h=await harness(root);
  try {
    const p=await h.launch();
    const before=await disk(p);
    await p.evaluate(f=>sessionStorage.setItem('qa-clear-fault',f),fault);
    await submit(p); await awaitReviewed(p);
    await approve(p).click();
    await lastReply(p,'couldn’t verify the deletion').waitFor();
    assert.equal(await pip(p).getByText(receiptText,{exact:true}).count(),0);
    assert.equal(await btn(pip(p),'Open Tasks').count(),0);
    assert.deepEqual((await disk(p)).data,before.data);
    assert.equal(h.intents.length+h.main.length,0);
    assert.ok(await eventCount(p)>0);
    console.log('no false saved receipt after ordinary persistence outcome:',fault);
  }finally{await h.close();}
}
async function run(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-clear-completed-'));
  try{
    if(process.env.CLEAR_COMPLETED_BASELINE==='1') {await baseline(root);return;}
    await checkPositive(root);
    await checkBoundaries(root);
    await checkFullListAndReload(root);
    await checkStale(root,'Reopen reviewed task',['phys-shared',row=>row?.status==='todo']);
    await checkStale(root,'Move reviewed task',['phys-shared',row=>row?.subjectId==='fixture-maths']);
    await checkStale(root,'Delete reviewed task elsewhere',['phys-shared',row=>!row]);
    await checkStale(root,'Queued reopen and confirm',['phys-shared',row=>row?.status==='todo']);
    await checkStale(root,'Confirm and microtask reopen',['phys-shared',row=>row?.status==='todo']);
    await checkStale(root,'Replace workspace identically');
    await checkStale(root,'Archive reviewed subject');
    await checkStale(root,'Toggle fixture Workspace');
    await checkUnverified(root,'throw');
    await checkUnverified(root,'no-write');
  }finally{await fs.rm(root,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
