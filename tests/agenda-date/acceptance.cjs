const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.AGENDA_DATE_ORIGIN||'http://127.0.0.1:4669';
const baseline=process.env.AGENDA_DATE_BASELINE==='1';
const day='2028-06-05',next='2028-06-06',today='2028-02-29';
const seriesId=number=>'legacy-series-'+number+'-'+day;
const btn=(host,name)=>host.getByRole('button',{name,exact:typeof name==='string'});
const state=p=>p.getByTestId('agenda-date-state').textContent().then(JSON.parse);
const domain=({sessions,tasks,legacyArchive,removedOccurrences})=>({sessions,tasks,legacyArchive,removedOccurrences});
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('studyflow-browser-workspaces',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result;const transaction=db.transaction('account-workspaces');
    const row=transaction.objectStore('account-workspaces').get('synthetic-pip-explicit-agenda');
    transaction.onabort=()=>{db.close();reject(transaction.error);};
    transaction.oncomplete=()=>{db.close();resolve(row.result.data);};
  };
}));
async function until(fn,check,label){
  for(let i=0;i<125;i++){
    const value=await fn();
    if(check(value))return value;
    await new Promise(r=>setTimeout(r,50));
  }
  assert.fail('Timed out waiting for '+label);
}
function reply(p){return p.getByRole('article',{name:'Pip',exact:true}).last();}
function link(parent,label){return parent.getByRole('link',{name:label,exact:true});}
async function send(p,text,heading){
  const box=p.getByRole('textbox',{name:'Message Pip'});
  const before=await p.locator('article').count();
  await box.fill(text);
  await btn(p,'Send message').click();
  if(heading){
    await until(()=>p.locator('article').count(),count=>count===before+2,'local turn appended');
    await reply(p).getByText(heading,{exact:true}).waitFor();
  }
  return {before,box};
}
function dated(parent,label,id,date){
  return link(parent,label).getAttribute('href').then(raw=>{
    const parameters=new URLSearchParams(raw.split('?')[1]);
    assert.equal(parameters.get('item'),id);
    assert.equal(parameters.get('date'),date);
  });
}
async function details(p,title,date,clock){
  const view=p.getByRole('region',{name:'Selected session details',exact:true});
  await view.getByRole('heading',{name:title,exact:true}).waitFor();
  await view.getByText(date,{exact:false}).first().waitFor();
  if(clock)await view.getByText(clock,{exact:false}).first().waitFor();
  assert.equal((await state(p)).route,'planner');
}
async function back(p){
  await btn(p,'Fixture back to Pip').click();
  await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
  await until(()=>state(p),data=>!data.projected.some(([id,d])=>id===seriesId(1)&&d===day),'far month is not mounted after return');
}
async function blockStale(p,label){
  await link(p,label).last().click();
  await until(()=>state(p),data=>JSON.stringify(data.toasts).includes('This session is no longer available'), 'stale row rejected');
  assert.notEqual((await state(p)).route,'planner');
  await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({args:['--no-sandbox']});
  try{
    const context=await browser.newContext({timezoneId:'America/New_York',locale:'en-US',viewport:{width:1450,height:1000},
      reducedMotion:'reduce',serviceWorkers:'block'});
    const requests=[];
    await context.route('**/*',route=>{
      const request=route.request();
      const url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:false}});
      if(url.pathname.startsWith('/api/')){requests.push(url.pathname);return route.abort();}
      return route.fallback();
    });
    const p=await context.newPage();
    p.setDefaultTimeout(12000);
    await p.clock.setFixedTime(new Date('2028-02-29T16:00:00Z'));
    await p.goto(origin+'/tests/agenda-date/fixture.html');
    await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
    const initial=domain(await disk(p));
    assert.ok(!(await state(p)).projected.some(([id,d])=>id===seriesId(1)&&d===day));
    await send(p,'/agenda @Chemistry '+day,'Agenda · '+day+' · Chemistry');
    if(baseline){
      assert.deepEqual(await reply(p).getByRole('link').allTextContents(),[
        'Persisted same-day override','Plain June one-off','June chemistry deadline',
      ]);
      assert.deepEqual(domain(await disk(p)),initial);
      assert.deepEqual(requests,[]);
      console.log('RED: literal June agenda via actual Pip missed the recurring 09:00 row and same-day archive override while Planner projected only February/April window');
      return;
    }

    const farText=await reply(p).innerText();
    assert.match(farText,/09:00[^\n]*Recurring June chemistry/u);
    assert.match(farText,/10:00[^\n]*Persisted same-day override/u);
    assert.match(farText,/12:00[^\n]*Archive same-day override/u);
    assert.doesNotMatch(farText,/Original overridden|Original moved|Deleted captured|Cancelled captured|outside subject|Other subject|Archive other date move/u);
    assert.deepEqual(await reply(p).getByRole('link').allTextContents(),[
      'Recurring June chemistry','Persisted same-day override','Plain June one-off',
      'Archive same-day override','June chemistry deadline',
    ]);
    await dated(reply(p),'Recurring June chemistry',seriesId(1),day);
    await dated(reply(p),'Archive same-day override',seriesId(7),day);
    assert.ok(!(await state(p)).projected.some(([id,d])=>id===seriesId(1)&&d===day),'read did not move the Planner projection');
    assert.deepEqual(domain(await disk(p)),initial,'read did not write calendar/tasks');
    await link(reply(p),'Recurring June chemistry').click();
    await details(p,'Recurring June chemistry',/Mon, Jun 5, 2028/u,/9:00 AM/u);
    assert.deepEqual(domain(await disk(p)),initial,'opening dated Planner item did not edit calendar/tasks');
    await back(p);
    await p.reload();
    await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
    const history=p.locator('.pip-history-list button.pip-history-thread');
    if(!await history.count())await btn(p,'Toggle chat history').click();
    // The app intentionally opens a fresh chat after reload. Reopen the saved
    // synthetic conversation using its ordinary sidebar control.
    await history.nth(1).click();
    await dated(reply(p),'Persisted same-day override',seriesId(2),day);
    assert.ok(!(await state(p)).projected.some(([id,d])=>id===seriesId(1)&&d===day),'cold composer does not extend Planner projection');

    await btn(p,'Fixture rename same-day override').click();
    await until(()=>disk(p),data=>data.sessions.some(row=>row.title==='Renamed June override'),'actual rename saved');
    const renamed=domain(await disk(p));
    await link(p,'Persisted same-day override').last().click();
    await details(p,'Renamed June override',/Mon, Jun 5, 2028/u,/10:00 AM/u);
    assert.deepEqual(domain(await disk(p)),renamed);
    await back(p);

    await btn(p,'Fixture move plain June row').click();
    await until(()=>disk(p),d=>d.sessions.some(row=>row.id==='plain-june'&&row.date===next),'actual move saved');
    const moved=domain(await disk(p));
    await blockStale(p,'Plain June one-off');
    assert.deepEqual(domain(await disk(p)),moved);

    await btn(p,'Fixture delete virtual June row').click();
    await until(()=>disk(p),d=>d.removedOccurrences.includes(seriesId(7)),'actual tombstone saved');
    const deleted=domain(await disk(p));
    await blockStale(p,'Archive same-day override');
    assert.deepEqual(domain(await disk(p)),deleted);

    await send(p,'/agenda @Chemistry '+next,'Agenda · '+next+' · Chemistry');
    assert.doesNotMatch(await reply(p).innerText(),/Archive same-day override/u);
    await dated(reply(p),'Moved persisted override',seriesId(3),next);
    await dated(reply(p),'Archive other date move',seriesId(8),next);
    await dated(reply(p),'Plain June one-off','plain-june',next);
    const child=await send(p,'/agenda @Chemistry @{redox} '+day);
    await p.locator('.pip-notice').getByText(/supports subject filters only, not units or chapters/u).waitFor();
    assert.equal(await p.locator('article').count(),child.before);
    assert.match(await child.box.inputValue(),/@\{redox\}/u);
    const invalid=await send(p,'/agenda @Chemistry 2028-02-30');
    await p.locator('.pip-notice').getByText(/Use a real date in YYYY-MM-DD format/u).waitFor();
    assert.equal(await p.locator('article').count(),invalid.before);

    await send(p,'/agenda @Chemistry today','Agenda · '+today+' · Chemistry');
    assert.equal(new URLSearchParams((await link(reply(p),'Current Tuesday chemistry').getAttribute('href')).split('?')[1]).get('date'),null);
    await link(reply(p),'Current Tuesday chemistry').click();
    await details(p,'Current Tuesday chemistry',/Tue, Feb 29, 2028/u,/11:00 AM/u);
    assert.deepEqual(domain(await disk(p)),deleted);
    assert.deepEqual(requests,[],'local date reads and navigation never send provider requests');
    console.log('PASS: exact far /agenda with override/move/cancel/subject/DST, actual dated Planner link, stale move/deletion refusal, same-day rename success, cold saved link and original today/legacy link policy');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
