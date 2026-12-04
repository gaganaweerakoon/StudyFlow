const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.DASH_UPCOMING_ORIGIN||'http://127.0.0.1:4780';
const baseline=process.env.CHECK_UPCOMING_BASELINE==='1';
const epoch=Date.parse('2028-02-28T18:40:00Z'); // Feb 29 00:10 in Colombo.
const empty='No upcoming study sessions today or in the next 13 days.';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:typeof n==='string'});
const heading=(p,n)=>p.getByRole('heading',{name:n,exact:true});
const upcoming=p=>heading(p,'Upcoming Sessions').locator('xpath=ancestor::section[1]');
const quick=p=>heading(p,'Quick-Start Focus').locator('xpath=ancestor::section[1]');
const state=p=>p.getByTestId('fixture-upcoming-state').textContent().then(JSON.parse);
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('studyflow-browser-workspaces');req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{
  const db=req.result, tx=db.transaction('account-workspaces','readonly');
  const row=tx.objectStore('account-workspaces').get('synthetic-dashboard-upcoming');
  tx.oncomplete=()=>{db.close();resolve(row.result);};tx.onabort=()=>{db.close();reject(tx.error);};
 };
}));
async function mount(browser,scenario,body){
 const ctx=await browser.newContext({viewport:{width:1440,height:1040},timezoneId:'Asia/Colombo',
  locale:'en-US',serviceWorkers:'block',reducedMotion:'reduce'});
 const provider=[];
 try{
  await ctx.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!==origin)return r.abort();
   if(u.pathname==='/api/study-assistant/status')return r.fulfill({json:{geminiConfigured:false}});
   if(u.pathname.startsWith('/api/')){provider.push(u.pathname);return r.abort();}
   return r.fallback();
  });
  const p=await ctx.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.install({time:new Date(epoch-1000)});
  await p.clock.pauseAt(epoch);
  await p.goto(origin+'/tests/dashboard-upcoming/fixture.html?scenario='+scenario);
  await heading(p,'Upcoming Sessions').waitFor();
  const starting=await disk(p);
  await body(p);
  assert.equal(await p.evaluate(()=>window.fixtureDashboardWrites()),0,'rendering, clock and Planner navigation never write workspace');
  assert.deepEqual(await disk(p),starting);
  assert.deepEqual(provider,[]);
 }finally{await ctx.close();}
}
async function activeOnly(p,title){
 const card=quick(p);
 await card.getByText(title,{exact:true}).waitFor();
 assert.equal(await card.getByText(title,{exact:true}).count(),1);
 assert.equal(await btn(card,'Start quick focus timer').isEnabled(),true);
 assert.equal((await state(p)).timer.running,false);
}
async function shows(p,title,label){
 const name=upcoming(p).getByText(title,{exact:true});
 await name.waitFor();
 assert.equal(await name.count(),1);
 assert.match(await name.locator('..').innerText(),label);
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({args:['--no-sandbox']});
 try{
  for(const [scenario,title] of [
   ['past','Stale past study'],['overnight','Active overnight study'],['exact','Active at the exact start'],['far','Far scheduled study'],
  ]) await mount(browser,scenario,async p=>{
   if(scenario==='overnight'||scenario==='exact')await activeOnly(p,title);
   if(baseline){
    await shows(p,title,/· Today ·/u);
    console.log('BASELINE '+scenario+': outside the qualifying Upcoming window but relabelled Today.');
    return;
   }
   await upcoming(p).getByText(empty,{exact:true}).waitFor();
   assert.equal(await upcoming(p).getByText(title,{exact:true}).count(),0);
   if(scenario==='far'){
    await btn(upcoming(p),'Open planner').click();
    await p.getByRole('tab',{name:/^week$/iu}).click();
    await btn(p,'Next week').click();
    await btn(p,'Next week').click();
    await btn(p,new RegExp('^'+title+',','u')).waitFor();
    assert.equal((await state(p)).route,'planner');
   }
   console.log('PASS '+scenario+': exact scope and honest empty state'+(scenario==='far'?'; existing Planner still opens and shows the far row':''));
  });
  await mount(browser,'mixed',async p=>{
   await shows(p,'Later today crosses midnight',/· Today · 11:30 PM · 90 min/u);
   await shows(p,'Tomorrow morning study',/· Tomorrow · 8:00 AM/u);
   await shows(p,'Tomorrow midday study',/· Tomorrow · 12:00 PM/u);
   await shows(p,'Last eligible date',/· Mon, Mar 13 · 9:00 AM/u);
   const listed=await upcoming(p).getByText(/^(?:Later today crosses midnight|Tomorrow morning study|Tomorrow midday study|Last eligible date)$/u).allTextContents();
   assert.deepEqual(listed,['Later today crosses midnight','Tomorrow morning study','Tomorrow midday study','Last eligible date']);
   assert.doesNotMatch(await upcoming(p).innerText(),/Fifth eligible|Too far to show|Completed non-upcoming|Missed non-upcoming|Sleep non-study|Free non-study|count switched off/u);
   console.log('PASS local dates, four rows, overnight de-duplication, +13 inclusive and +14 excluded, non-study and completed/missed excluded');
  });
  if(!baseline) await mount(browser,'transition',async p=>{
   await shows(p,'Becomes active in one minute',/· Today ·/u);
   assert.equal(await quick(p).getByText('Becomes active in one minute',{exact:true}).count(),0);
   await p.clock.fastForward(60_000);
   await upcoming(p).getByText(empty,{exact:true}).waitFor();
   await activeOnly(p,'Becomes active in one minute');
   assert.equal(await upcoming(p).getByText('Becomes active in one minute',{exact:true}).count(),0);
   console.log('PASS running Dashboard local clock advances Upcoming → active Quick Focus without a duplicate');
  });
  await mount(browser,'desktop',async p=>{
   assert.equal((await state(p)).legacy,true);
   await shows(p,'Saved recurrence override',/· Today · 3:00 AM/u);
   await shows(p,'One normalized recurrence',/· Today · 8:00 AM/u);
   assert.doesNotMatch(await upcoming(p).innerText(),/Hidden original recurrence|Desktop row outside window/u);
   assert.equal((await state(p)).ids.filter(id=>id==='legacy-series-1-2028-02-29').length,1);
   console.log('PASS desktop-shaped legacy projection stays exact and de-duplicated (no native installation claim)');
  });
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
