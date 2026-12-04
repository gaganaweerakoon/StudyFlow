// Actual Goals and Tasks with a fresh browser profile and physical IndexedDB read.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.LINKED_MILESTONE_ORIGIN || 'http://127.0.0.1:4572';
const ORIGINAL='Same synthetic worksheet';
const NEW='Renamed linked worksheet';
const TARGET='qa-linked-task',DECOY='qa-unrelated-same-title',GOAL='Linked milestone fixture goal';
const DAY='2028-02-28', NEXT='2028-02-29';
const beforeMidnight=new Date(DAY+'T23:58:00Z'), afterMidnight=new Date(NEXT+'T00:02:00Z');
const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const state=p=>p.getByTestId('linked-milestone-state').textContent().then(JSON.parse);
const task=(r,id=TARGET)=>r?.data.tasks.find(x=>x.id===id);
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('studyflow-browser-workspaces',1);
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
    const db=req.result;
    const tx=db.transaction('account-workspaces','readonly');
    const read=tx.objectStore('account-workspaces').get('synthetic-linked-milestone-edit');
    tx.oncomplete=()=>{db.close();resolve(read.result);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function diskUntil(p,predicate){
  for(let i=0;i<120;i++){
    const value=await disk(p);
    if(predicate(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw new Error('Timed out waiting for synthetic saved task');
}
async function goals(p){
  await btn(p,'Fixture Goals').click();
  const list=btn(p.getByRole('group',{name:'Goals view mode'}),'List');
  if(await list.getAttribute('aria-pressed')!=='true')await list.click();
  const expand=btn(p,'Expand '+GOAL);
  if(await expand.count())await expand.click();
}
async function edit(p,label=ORIGINAL){
  await btn(p,'Edit '+label).click();
  await p.getByRole('textbox',{name:'Edit milestone title',exact:true}).waitFor();
}
const titleInput=p=>p.getByRole('textbox',{name:'Edit milestone title',exact:true});
const dateInput=p=>p.getByRole('textbox',{name:'Edit milestone date',exact:true});
const submit=p=>btn(p,'Save milestone edit').click();
const cancel=p=>btn(p,'Cancel milestone edit').click();
const error=(p,text)=>p.getByRole('alert').filter({hasText:text});
const unchanged=(before,after)=>{
  assert.deepEqual(after.data.tasks,before.data.tasks);
  assert.deepEqual(after.data.goals,before.data.goals);
};
const noAffirmativeToast=async p=>assert.ok(!(await state(p)).toasts.some(t=>/Milestone updated|saved/i.test(t.text)));

async function launch(profile,time,api){
  const context=await chromium.launchPersistentContext(profile,{args:['--no-sandbox'],timezoneId:'UTC',locale:'en-US',
    viewport:{width:1440,height:950},serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.startsWith('/api/')){api.push(url.pathname);return route.abort();}
    return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(12000);
  await p.clock.setFixedTime(time);
  await p.goto(origin+'/tests/linked-milestone-edit/fixture.html');
  await p.getByTestId('linked-milestone-state').waitFor({state:'attached'});
  return {context,p};
}

async function checkMain(root,api){
  const profile=await fs.mkdtemp(path.join(root,'linked-success-'));
  let current=await launch(profile,beforeMidnight,api);
  try{
    let {p}=current;
    await goals(p);
    const first=await disk(p);
    assert.equal(task(first).dueDate,DAY);
    assert.equal(task(first).dueLabel,'Today');
    await edit(p);
    assert.equal(await dateInput(p).inputValue(),DAY);
    await p.clock.setFixedTime(afterMidnight);
    await titleInput(p).fill(NEW);
    await submit(p);
    await titleInput(p).waitFor({state:'detached'});
    const renamed=await diskUntil(p,r=>task(r)?.title===NEW);
    assert.deepEqual(task(renamed),{...task(first),title:NEW});
    assert.deepEqual(task(renamed,DECOY),task(first,DECOY));
    assert.deepEqual(renamed.data.goals,first.data.goals,'goal shadow metadata and completion are unchanged');
    assert.equal(renamed.data.xpPoints,first.data.xpPoints);
    await noAffirmativeToast(p);

    await current.context.close();
    current=await launch(profile,afterMidnight,api);
    p=current.p;
    assert.deepEqual(task(await disk(p)),task(renamed));
    await btn(p,'Fixture Tasks').click();
    await p.getByText(NEW,{exact:true}).first().waitFor();
    await btn(p,/^today$/i).click();
    await p.getByText(NEW,{exact:true}).first().waitFor({state:'detached'});

    await goals(p);
    await edit(p,NEW);
    assert.equal(await dateInput(p).inputValue(),DAY);
    const beforeInvalid=await disk(p);
    for(const bad of ['2027-02-29','2028-02-31','2028-04-31','2028-13-01','Feb 29','Today','']){
      await titleInput(p).fill('Invalid date must not rename this task');
      await dateInput(p).fill(bad);
      await submit(p);
      await error(p,'Enter a valid date in YYYY-MM-DD').waitFor();
      assert.equal(await dateInput(p).getAttribute('aria-invalid'),'true');
      unchanged(beforeInvalid,await disk(p));
      assert.deepEqual((await state(p)).tasks,beforeInvalid.data.tasks);
      await noAffirmativeToast(p);
    }
    await titleInput(p).fill('Cancelled edit');
    await dateInput(p).fill(NEXT);
    await cancel(p);
    await titleInput(p).waitFor({state:'detached'});
    unchanged(beforeInvalid,await disk(p));

    await edit(p,NEW);
    await submit(p); // No net field change.
    await titleInput(p).waitFor({state:'detached'});
    unchanged(beforeInvalid,await disk(p));

    await edit(p,NEW);
    await dateInput(p).fill(NEXT);
    await submit(p);
    await titleInput(p).waitFor({state:'detached'});
    const changed=await diskUntil(p,r=>task(r)?.dueDate===NEXT);
    assert.deepEqual(task(changed),{...task(renamed),dueDate:NEXT,dueLabel:'Feb 29'});
    assert.deepEqual(task(changed,DECOY),task(first,DECOY));
    assert.deepEqual(changed.data.goals,first.data.goals);
    await noAffirmativeToast(p);
    await btn(p,'Fixture Tasks').click();
    await btn(p,/^today$/i).click();
    await p.getByText(NEW,{exact:true}).first().waitFor({state:'visible'});
    assert.equal(await p.getByText(ORIGINAL,{exact:true}).count(),0);

    await current.context.close();
    current=await launch(profile,afterMidnight,api);
    p=current.p;
    assert.deepEqual(task(await disk(p)),task(changed));
    await btn(p,/^today$/i).click();
    await p.getByText(NEW,{exact:true}).first().waitFor({state:'visible'});
    await goals(p);
    await btn(p,'Expand Standalone fixture goal').click();
    await edit(p,'Manual fixture step');
    await titleInput(p).fill('Standalone renamed');
    await dateInput(p).fill('Tomorrow');
    await submit(p);
    const standalone=await diskUntil(p,r=>r.data.goals.find(g=>g.id==='qa-manual-goal').milestones[0].label==='Standalone renamed');
    assert.equal(standalone.data.goals.find(g=>g.id==='qa-manual-goal').milestones[0].date,'Tomorrow');
    assert.deepEqual(standalone.data.tasks,changed.data.tasks);
  }finally{await current.context.close();}
  console.log('PASS actual Goals and Tasks: next-day title-only keeps ISO and label through cold reopen; valid leap-day edit moves exact task under Today; invalid, Cancel/no-op and decoy/history safe; ordinary standalone edit unchanged.');
}

async function checkStale(root,api){
  for(const change of ['Change linked task elsewhere','Retarget fixture milestone elsewhere']){
    const profile=await fs.mkdtemp(path.join(root,'linked-stale-'));
    const {context,p}=await launch(profile,afterMidnight,api);
    try{
      await goals(p);
      await edit(p);
      await titleInput(p).fill('Stale must not write');
      await dateInput(p).fill(NEXT);
      await btn(p,change).click();
      const newer=await diskUntil(p,r=>change.startsWith('Change') ? task(r)?.title==='Changed outside the open editor' :
        r.data.goals.find(g=>g.id==='qa-linked-goal').milestones[0].taskId===DECOY);
      await submit(p);
      await error(p,'changed while you were editing').waitFor();
      unchanged(newer,await disk(p));
      assert.deepEqual((await state(p)).tasks,newer.data.tasks);
      assert.deepEqual((await state(p)).goals,newer.data.goals);
      await noAffirmativeToast(p);
    }finally{await context.close();}
  }
  console.log('PASS open draft rejects real live linked-task change and parent retarget without changing either Task or Goal.');
}
async function checkLanes(root,api){
  for(const mode of ['before-parent','after-parent','microtask-parent','before-task','after-task','unrelated','epoch']){
    const profile=await fs.mkdtemp(path.join(root,'linked-lane-'));
    const {context,p}=await launch(profile,afterMidnight,api);
    try{
      const seed=await disk(p);
      await btn(p,'Race '+mode).click();
      await p.waitForFunction(()=>sessionStorage.getItem('qa-linked-result')!==null);
      assert.equal(await p.evaluate(()=>sessionStorage.getItem('qa-linked-result')),mode==='unrelated'?'applied':'stale',mode);
      const saved=await diskUntil(p,row=>mode.includes('parent')
        ? row.data.goals.find(g=>g.id==='qa-linked-goal').milestones[0].taskId===DECOY
        : mode.endsWith('-task') ? task(row)?.title==='Queued legitimate Task edit'
          : mode==='unrelated' ? task(row)?.title==='Accepted concurrent linked title' : row.revision>seed.revision);
      if(mode==='unrelated'){
        assert.equal(task(saved).dueDate,NEXT);
        assert.deepEqual(task(saved,DECOY),{...task(seed,DECOY),title:'Independent Task edit'});
        assert.equal(saved.data.goals.find(g=>g.id==='qa-manual-goal').title,'Independent Goal edit');
        const preservedGoal=saved.data.goals.find(g=>g.id==='qa-linked-goal');
        assert.equal(preservedGoal.milestones[0].taskId,TARGET);
        assert.equal(preservedGoal.milestones[1].id,'qa-unrelated-new-step');
        // A distinct user mutation after admission/verified local application is legal.
        await btn(p,'Retarget fixture milestone elsewhere').click();
        const later=await diskUntil(p,row=>row.data.goals.find(g=>g.id==='qa-linked-goal').milestones[0].taskId===DECOY);
        assert.deepEqual(task(later),task(saved));
      }else{
        assert.deepEqual(task(saved),mode.endsWith('-task')?{...task(seed),title:'Queued legitimate Task edit'}:task(seed),mode);
        assert.deepEqual(task(saved,DECOY),task(seed,DECOY));
        assert.equal(await p.evaluate(()=>sessionStorage.getItem('qa-forbidden-linked-autosave')),null,mode);
      }
      await noAffirmativeToast(p);
    }finally{await context.close();}
  }
  console.log('PASS actual mixed React lanes + IndexedDB: queued earlier/later parent retarget, task edits, and workspace recovery fence stale attempts without an autosave; unrelated pending and later valid changes proceed.');
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-milestone-edit-'));
  const api=[];
  try{await checkMain(root,api);await checkStale(root,api);await checkLanes(root,api);assert.deepEqual(api,[]);}
  finally{await fs.rm(root,{recursive:true,force:true});}
}
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1;});
