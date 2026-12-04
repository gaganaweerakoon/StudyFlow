const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.GOAL_TARGET_ORIGIN||'http://127.0.0.1:4662';
const baseline=process.env.GOAL_TARGET_BASELINE==='1';
const now=new Date('2028-02-29T10:00:00Z');
const name='Hours from linked tasks';
const btn=(host,label)=>host.getByRole('button',{name:label,exact:typeof label==='string'});
const card=(p,title)=>p.getByRole('heading',{name:title,exact:true}).locator('xpath=../../..');
const history=p=>p.getByRole('heading',{name:'Goal Achievement History',exact:true}).locator('xpath=../..');
const edit=p=>p.getByRole('dialog',{name:'Edit Goal',exact:true});
const consent=p=>edit(p).getByRole('checkbox',{name:/^Scale recorded progress from/u});
const goal=(data,id='target-auto')=>data.goals.find(item=>item.id===id);
const tasks=data=>data.tasks.map(row=>[row.id,row.status]);
const bits=g=>g.milestones.map(row=>[row.id,row.taskId,row.done]);
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('studyflow-browser-workspaces',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result;const transaction=db.transaction('account-workspaces');
    const row=transaction.objectStore('account-workspaces').get('synthetic-goal-target-lifecycle');
    transaction.onabort=()=>{db.close();reject(transaction.error);};
    transaction.oncomplete=()=>{db.close();resolve(row.result.data);};
  };
}));
async function until(p,check,label){
  for(let i=0;i<130;i++){
    const row=await disk(p);
    if(check(row))return row;
    await new Promise(r=>setTimeout(r,60));
  }
  assert.fail('Timed out: '+label);
}
async function go(p,route){
  await btn(p,'Fixture '+route).click();
  if(route==='Goals'){
    const cards=btn(p.getByRole('group',{name:'Goals view mode'}),'Cards');
    if(await cards.getAttribute('aria-pressed')!=='true')await cards.click();
    await card(p,name).waitFor();
  } else await p.getByRole('heading',{name:'Tasks',exact:true}).first().waitFor();
}
async function startEdit(p,title,next){
  await btn(p,'Edit goal '+title).click();
  await edit(p).getByRole('spinbutton').fill(String(next));
}
async function patch(p,title,next){
  await startEdit(p,title,next);
  await btn(edit(p),'Save Changes').click();
  await edit(p).waitFor({state:'hidden'});
}
function toggle(p,part){return btn(p,'Toggle completion for "Study segment '+part+'"').click();}
async function visible(p,current,target,status,title=name,unit='hrs'){
  await card(p,title).getByText(new RegExp('^'+current+'\\s*/\\s*'+target+'\\s+'+unit+'$','u')).waitFor();
  await card(p,title).getByText(status,{exact:true}).waitFor();
}
async function launch(dir,api){
  const context=await chromium.launchPersistentContext(dir,{viewport:{width:1440,height:1000},
    timezoneId:'UTC',reducedMotion:'reduce',serviceWorkers:'block',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.startsWith('/api/')){api.push(url.pathname);return route.abort();}
    return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(11000);
  await p.clock.setFixedTime(now);
  await p.goto(origin+'/tests/goal-target/fixture.html');
  await btn(p,'Fixture Goals').waitFor();
  return {context,p};
}
async function run(scenario){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-goal-target-'));
  const api=[];let f;
  try{
    f=await launch(dir,api);let p=f.p;
    const seed=await disk(p);
    if(scenario==='pending'){
      await go(p,'Tasks');
      await toggle(p,'A');
      await until(p,d=>goal(d).current===2,'starting partial credit');
      await go(p,'Goals');
      await startEdit(p,name,8);
      await consent(p).check();
      await btn(p,'Fixture queue Task A then submit visible Goal').evaluate(el=>el.click());
      await edit(p).waitFor({state:'hidden'});
      const row=await until(p,d=>goal(d).target===8&&d.tasks[0].status!=='done','earlier Task reopen and actual target edit both persisted');
      assert.equal(goal(row).current,0);
      assert.deepEqual(bits(goal(row)),[['target-ms-a','target-task-a',false],['target-ms-b','target-task-b',false]]);
      await visible(p,0,8,'Not started');
      const offered=await p.evaluate(()=>window.fixtureGoalCreditOffered());
      assert.ok(offered.some(row=>row.target===8));
      assert.ok(offered.filter(row=>row.target===8).every(row=>row.current===0),'stale checked preview offered no temporary scaled credit to storage');
      assert.deepEqual(api,[]);
      console.log('PASS: stale opted-in preview after same-event earlier Task reopen keeps live progress, no scaled writer row');
      return;
    }
    if(scenario==='decline'){
      await go(p,'Tasks');
      await toggle(p,'A');
      await until(p,d=>goal(d).current===2,'starting partial credit');
      await go(p,'Goals');
      await startEdit(p,name,8);
      await edit(p).getByText(/Leave unchecked to keep your recorded progress/).waitFor();
      assert.equal(await consent(p).isChecked(),false);
      await btn(edit(p),'Save Changes').click();
      assert.equal(goal(await until(p,d=>goal(d).target===8,'ordinary default target edit saved')).current,2);
      await visible(p,2,8,'In progress');

      // A real manual + Log produces the same numeric total as one milestone.
      // The dialog may offer scaling, but automatic/inferred consent is forbidden.
      const manual='Manually logged matching credit',id='target-matching-manual';
      await btn(card(p,manual),'+ Log').click();
      await until(p,d=>goal(d,id).current===2,'explicit manual credit raised total to the automatic match');
      await startEdit(p,manual,8);
      assert.equal(await consent(p).isChecked(),false);
      await btn(edit(p),'Save Changes').click();
      assert.equal(goal(await until(p,d=>goal(d,id).target===8,'default manual matching target edit saved'),id).current,2);
      await visible(p,2,8,'In progress',manual);

      await startEdit(p,manual,8);
      assert.equal(await consent(p).count(),0,'no scaling control when target is unchanged');
      await edit(p).getByRole('textbox').first().fill('Renamed manually logged credit');
      await btn(edit(p),'Save Changes').click();
      await until(p,d=>goal(d,id).title==='Renamed manually logged credit'&&goal(d,id).current===2,'unchanged target ordinary edit preserves credit');
      assert.deepEqual(api,[]);
      console.log('PASS: default-off keeps exact matching credit, actual manual + Log at the same numeric match, and unchanged-target rename');
      return;
    }
    await go(p,'Tasks');
    await toggle(p,'A');
    const half=await until(p,d=>goal(d).current===2,'Task A contributes 2 on the original target');
    await go(p,'Goals');
    await visible(p,2,4,'In progress');
    await startEdit(p,name,12);
    await btn(edit(p),'Cancel').click();
    await edit(p).waitFor({state:'hidden'});
    assert.deepEqual(goal(await disk(p)),goal(half));
    if(!baseline){
      await startEdit(p,name,8);
      await edit(p).getByText(/Scale recorded progress from 2 \/ 4 to 4 \/ 8 hrs/u).waitFor();
      assert.equal(await consent(p).isChecked(),false);
      await consent(p).check();
      await edit(p).getByRole('spinbutton').fill('10');
      assert.equal(await consent(p).isChecked(),false,'different proposed target requires renewed consent');
      await edit(p).getByRole('spinbutton').fill('8');
      assert.equal(await consent(p).isChecked(),false,'reverting the field still requires renewed consent');
      await consent(p).check();
      await btn(edit(p),'Save Changes').click();
    }else await patch(p,name,8);
    const changed=await until(p,d=>goal(d).target===8,'actual edit target saved');
    const expected=baseline?2:4;
    assert.equal(goal(changed).current,expected);
    assert.deepEqual(bits(goal(changed)),[['target-ms-a','target-task-a',true],['target-ms-b','target-task-b',false]]);
    await visible(p,expected,8,'In progress');
    if(!baseline){
      for(const [title,id,next,current,status,unit] of [
        ['Mixed manual credit','target-manual',8,3,'In progress','hrs'],
        ['Discrete milestone count','target-discrete',4,1,'In progress','tasks'],
        ['Overdue proportional goal','target-overdue',8,2,'Overdue','hrs'],
      ]){
        await patch(p,title,next);
        const edited=await until(p,d=>goal(d,id).target===next,'edited non-eligible '+title);
        assert.equal(goal(edited,id).current,current);
        assert.deepEqual(goal(edited,id).milestones,goal(seed,id).milestones);
        await visible(p,current,next,status,title,unit);
      }
      await btn(card(p,'Mixed manual credit'),'+ Log').click();
      await until(p,d=>goal(d,'target-manual').current===3.5,'manual + Log still works');
    }
    await go(p,'Tasks');
    await toggle(p,'B');
    const both=await until(p,d=>bits(goal(d)).every(m=>m[2]),'Task B contributes under new target');
    if(baseline){
      assert.equal(goal(both).current,6);
      assert.equal(goal(both).completedAt,undefined);
      await go(p,'Goals');
      await visible(p,6,8,'In progress');
      console.log('RED: 2/4 → edit target 8 leaves 2/8 → both linked Tasks complete but only 6/8');
      return;
    }
    assert.equal(goal(both).current,8);
    assert.equal(goal(both).completedAt,now.toISOString());
    assert.deepEqual(goal(both,'target-unrelated'),goal(seed,'target-unrelated'));
    await f.context.close();f=await launch(dir,api);p=f.p;
    await go(p,'Goals');
    await visible(p,8,8,'Completed');
    await history(p).getByText(name,{exact:true}).waitFor();
    assert.deepEqual(tasks(await disk(p)),[['target-task-a','done'],['target-task-b','done']]);
    await go(p,'Tasks');
    await toggle(p,'B');
    const reopened=await until(p,d=>d.tasks[1].status!=='done'&&goal(d).current===4,'reopen B removes only its revised share');
    assert.equal(goal(reopened).completedAt,undefined);
    assert.deepEqual(bits(goal(reopened)),[['target-ms-a','target-task-a',true],['target-ms-b','target-task-b',false]]);
    assert.deepEqual(goal(reopened,'target-unrelated'),goal(seed,'target-unrelated'));
    await f.context.close();f=await launch(dir,api);p=f.p;
    await go(p,'Goals');
    await visible(p,4,8,'In progress');
    assert.equal(await history(p).getByText(name,{exact:true}).count(),0);
    assert.equal(goal(await disk(p),'target-manual').current,3.5);
    assert.deepEqual(api,[]);
    console.log('PASS: actual Task A 2/4 → Goal edit 4/8 → Task B 8/8 Completed → cold reload → reopen B 4/8; manual/discrete/overdue/prior history preserved');
  } finally {
    if(f)await f.context.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  }
}
(async()=>{
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  await run('ordinary');
  if(!baseline){await run('decline');await run('pending');}
})().catch(error=>{console.error(error);process.exitCode=1;});
