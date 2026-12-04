const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.MICRO_REVIEW_ORIGIN||'http://127.0.0.1:4645';
const uid='flashcard-micro-review-fixture';
const baseline=process.env.MICRO_REVIEW_BASELINE==='1';
const day='2026-12-05';
const clock=new Date('2026-12-05T15:14:00Z'); // 20:44 local, Asia/Colombo.
const later=new Date('2026-12-05T15:16:00Z');
const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const state=p=>p.getByTestId('micro-review-state').textContent().then(JSON.parse);
const micros=rows=>rows.filter(row=>row.title.startsWith('Micro-Review:'));
const toastContains=(state,text)=>JSON.stringify(state.toasts).includes(text);
async function durable(p){
  return p.evaluate(uid=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('studyflow-browser-workspaces',1);
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const transaction=db.transaction('account-workspaces');
      const row=transaction.objectStore('account-workspaces').get(uid);
      transaction.onabort=()=>{db.close();reject(transaction.error);};
      transaction.oncomplete=()=>{db.close();resolve(row.result.data);};
    };
  }),uid);
}
async function until(get,test,label){
  for(let i=0;i<110;i++){
    const found=await get();
    if(test(found))return found;
    await new Promise(r=>setTimeout(r,50));
  }
  assert.fail('Timed out: '+label);
}
async function mount(dir,requests){
  const context=await chromium.launchPersistentContext(dir,{viewport:{width:1450,height:1050},
    timezoneId:'Asia/Colombo',serviceWorkers:'block',reducedMotion:'reduce',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin!==origin)return route.abort();
    if(target.pathname.endsWith('/status')&&route.request().method()==='GET')return route.fulfill({json:{geminiConfigured:false}});
    if(target.pathname.startsWith('/api/')){requests.push(target.pathname);return route.abort();}
    return route.fallback();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(clock);
  await page.goto(origin+'/tests/micro-review/fixture.html');
  await btn(page,'Fixture Flashcards').waitFor();
  return {context,page};
}
async function propose(p){
  await btn(p,'Retention Intelligence').click();
  await btn(p,'Schedule Micro-Reviews').click();
  await p.getByText('Review & Approve Micro-Review Blocks',{exact:true}).waitFor();
  const alpha=p.getByRole('checkbox',{name:/Micro-Review: Deck Alpha/u});
  const beta=p.getByRole('checkbox',{name:/Micro-Review: Deck Beta/u});
  assert.equal(await alpha.isChecked(),true);
  assert.equal(await beta.isChecked(),true);
  return {alpha,beta};
}
async function waitReject(p){
  await until(()=>state(p),s=>toastContains(s,'Nothing added'), 'stale approval feedback');
  const live=await state(p);
  assert.equal(micros(live.sessions).length,0);
  assert.doesNotMatch(JSON.stringify(live.toasts),/(?:Added|Scheduled) (?:\d+ )?micro-review|Scheduled[^"]*Micro-Review:/iu);
  assert.equal(micros((await durable(p)).sessions).length,0);
  assert.equal(await p.evaluate(()=>window.fixtureOfferedReviewBatches()),0,'no transient review rows were offered to storage');
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const requests=[];
  for(const scenario of (baseline?['past','protected']:['past','protected','recurring','deck','earlier-one-off','earlier-recurrence','earlier-deck','positive','all','failure'])){
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-micro-review-'));
    let f;
    try{
      f=await mount(dir,requests);
      let p=f.page;
      const selection=await propose(p);
      if(scenario==='past'){
        await selection.beta.uncheck();
        await p.clock.setFixedTime(later);
      }
      if(scenario==='protected')await btn(p,'Add protected overlap').click();
      if(scenario==='recurring')await btn(p,'Add protected recurring overlap').click();
      if(scenario==='deck')await btn(p,'Move reviewed deck').click();
      if(baseline){
        await btn(p,/^Approve Selected/u).click();
        await until(()=>state(p),s=>toastContains(s,'Scheduled')&&micros(s.sessions).length>0,'old false scheduled');
        const current=await until(()=>durable(p),d=>micros(d.sessions).length>0,'old approval durably wrote');
        if(scenario==='past')assert.equal(micros(current.sessions)[0].startHour,20.75);
        else {
          assert.equal(micros(current.sessions).length,2);
          assert.ok(current.sessions.some(row=>row.title==='Protected late block'&&row.startHour===21));
          assert.ok(micros(current.sessions).some(row=>row.startHour===21));
        }
        console.log('RED: exact old mounted approval wrote '+scenario+' micro-review and said Scheduled');
        continue;
      }
      if(scenario==='positive'){
        assert.equal(await p.getByRole('checkbox',{name:/Deck Alpha.*8:45 PM to 9:00 PM.*Fixture Physics/u}).count(),1,'visible review identifies exact time and subject');
        await btn(p,'Cancel').click();
        assert.equal(micros((await durable(p)).sessions).length,0,'cancellation does not write');
        const next=await propose(p);
        await next.beta.uncheck();
        await btn(p,'Approve Selected (1)').evaluate(el=>{el.click();el.click();});
        const saved=await until(()=>durable(p),d=>micros(d.sessions).length===1,'one exact block persisted');
        const row=micros(saved.sessions)[0];
        assert.equal(row.title,'Micro-Review: Deck Alpha');
        assert.equal(row.date,day);
        assert.equal(row.subjectId,'fixture-physics');
        assert.equal(row.startHour,20.75);
        assert.equal(row.durationHours,0.25);
        assert.equal(saved.sessions.find(s=>s.id==='fixture-adjacent').durationHours,0.25);
        await f.context.close();
        f=await mount(dir,requests);p=f.page;
        await btn(p,'Fixture Planner').click();
        await p.getByText('Micro-Review: Deck Alpha',{exact:true}).first().waitFor();
        assert.deepEqual(micros((await durable(p)).sessions),[row]);
      } else if(scenario==='all'){
        await btn(p,'Approve Selected (2)').evaluate(el=>{el.click();el.click();});
        const saved=await until(()=>durable(p),d=>micros(d.sessions).length>=2,'complete selected pair persisted');
        const rows=micros(saved.sessions);
        assert.deepEqual(rows.map(row=>[row.title,row.date,row.startHour,row.durationHours,row.subjectId]),[
          ['Micro-Review: Deck Alpha',day,20.75,0.25,'fixture-physics'],
          ['Micro-Review: Deck Beta',day,21,0.25,'fixture-physics'],
        ]);
      } else if(scenario==='failure'){
        await selection.beta.uncheck();
        await p.evaluate(()=>sessionStorage.setItem('fixture-reject-micro','true'));
        await btn(p,'Approve Selected (1)').click();
        await p.getByRole('alert').getByText(/StudyFlow could not save workspace changes/iu).waitFor();
        assert.equal(micros((await durable(p)).sessions).length,0);
        assert.doesNotMatch(JSON.stringify((await state(p)).toasts),/saved|scheduled/iu);
      } else {
        switch(scenario){
          case 'earlier-one-off':
            await btn(p,'Earlier protected one-off then Approve').click();
            await until(()=>durable(p),d=>d.sessions.some(row=>row.title==='Protected late block'),'earlier protected block persisted');
            break;
          case 'earlier-recurrence':
            await btn(p,'Earlier recurrence then Approve').click();
            await until(()=>durable(p),d=>d.legacyArchive?.recurring_events.some(row=>row.title==='Protected recurring sleep'),'earlier recurring block persisted');
            break;
          case 'earlier-deck':
            await btn(p,'Earlier deck move then Approve').click();
            await until(()=>durable(p),d=>d.decks.find(row=>row.id==='fixture-deck-Alpha')?.subjectId==='','earlier target move persisted');
            break;
          default: await btn(p,/^Approve Selected/u).click();
        }
        await waitReject(p);
      }
      assert.deepEqual(requests,[]);
      console.log('PASS: mounted Flashcards → Planner '+scenario);
    } finally {
      if(f)await f.context.close();
      await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});
    }
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
