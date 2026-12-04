// Built production Android web entry against one synthetic pairing; no external network.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const { installFakePc } = require('../companion-binding/fakePc.cjs');

const origin = process.env.COMPANION_CALENDAR_ORIGIN || 'http://127.0.0.1:4597';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const baseline = process.env.COMPANION_CALENDAR_BASELINE === '1';
const initialDate = text => new Date(text + '+05:30');
const nav = p => p.getByRole('navigation',{name:'Android bottom navigation'});
const button = (p, name) => p.getByRole('button',{name,exact:typeof name==='string'});
const hero = p => p.getByRole('region',{name:'Current or next study session'});
const studyLine = p => p.getByText(/study scheduled · Asia\/Colombo/);
const scheduled = p => studyLine(p).innerText();
const event = (id,title,type,start,durationMinutes) => ({id,title,type,subjectId:'subject-A',
  startAt:initialDate(start).toISOString(),durationMinutes});
const select = (p, day) => p.getByRole('tab', {name:new RegExp('^'+day+'\\b')}).click();
const stored=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('studyflow.companion.phone')||'null'));
const calls=p=>p.evaluate(()=>window.fixturePc.calls());

async function mount(browser,date,events,timer) {
  const context = await browser.newContext({viewport:{width:390,height:844}, timezoneId:'Asia/Colombo', locale:'en-US',
    serviceWorkers:'block',reducedMotion:'reduce'});
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  const blocked=[];
  await p.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin===origin)return route.fallback();
    blocked.push(target.host);
    return route.abort();
  });
  await p.clock.install({time:initialDate(date)});
  await p.clock.pauseAt(new Date(initialDate(date).getTime()+1000));
  await p.addInitScript({content:
    `(${installFakePc.toString()})(); window.addEventListener('studyflow-pairing-result', event => {
      if (event.detail.calendar) event.detail.calendar.events = ${JSON.stringify(events)};
    });`});
  await p.goto(origin);
  await p.evaluate(value=>{ window.fixturePc.select('A'); if(value)window.fixturePc.timer('A',value); },timer);
  await button(p,'Scan QR code').click();
  await button(p.getByRole('dialog',{name:'StudyFlow permission setup'}),'Continue for now').click();
  await p.waitForFunction(()=>JSON.parse(localStorage.getItem('studyflow.companion.phone')||'null')?.userName==='Fixture PC A');
  assert.deepEqual((await stored(p)).calendar.events, events);
  return {p,context,blocked};
}

async function ordinary(browser) {
  const block=event('ordinary-overnight','Ordinary overnight study','study','2028-02-29T23:30:00',90);
  const next=event('tomorrow-session','Later Wednesday study','study','2028-03-01T09:00:00',60);
  const earlySleep=event('non-counting-sleep','Saved sleep','sleep','2028-02-29T22:00:00',180);
  const earlyFree=event('non-counting-free','Saved free time','free','2028-03-01T01:00:00',60);
  const {p,context,blocked}=await mount(browser,'2028-03-01T00:30:00',[block,next,earlySleep,earlyFree]);
  try {
    if (baseline) {
      await hero(p).getByText(next.title,{exact:true}).waitFor();
      assert.equal(await hero(p).getByText(block.title,{exact:true}).count(),0);
    } else {
      await hero(p).getByText(block.title,{exact:true}).waitFor();
      await hero(p).getByText('In progress · ends at 1:00 AM',{exact:true}).waitFor();
      await p.getByText(next.title,{exact:true}).waitFor();
    }
    await button(nav(p),'Calendar').click();
    await select(p,'Tue');
    await button(p,'Ordinary overnight study, study, 11:30 PM to 12:00 AM').waitFor({state:'attached'});
    assert.match(await scheduled(p),baseline?/^1h 30m /:/^30 min /);
    await select(p,'Wed');
    await button(p,'Ordinary overnight study, study, 12:00 AM to 1:00 AM').waitFor({state:'attached'});
    await button(p,'Saved sleep, sleep, 12:00 AM to 1:00 AM').waitFor({state:'attached'});
    await button(p,'Saved free time, free, 1:00 AM to 2:00 AM').waitFor({state:'attached'});
    assert.match(await scheduled(p),baseline?/^1h /:/^2h /);
    assert.ok(blocked.every(h=>h==='fonts.googleapis.com'));
    if(!baseline){
      await p.clock.fastForward(30*60*1000);
      await button(nav(p),'Today').click();
      await hero(p).getByText(next.title,{exact:true}).waitFor();
      assert.equal(await hero(p).getByText(block.title,{exact:true}).count(),0);
    }
  } finally { await context.close(); }
}

async function rollover(browser) {
  const block=event('sun-overnight','Sunday overnight study','study','2028-03-05T23:30:00',90);
  const {p,context,blocked}=await mount(browser,'2028-03-05T23:45:00',[block]);
  try {
    await hero(p).getByText(block.title,{exact:true}).waitFor();
    await button(nav(p),'Calendar').click();
    await select(p,'Sun');
    await p.getByRole('heading',{name:'Sunday, Mar 5'}).waitFor();
    assert.match(await scheduled(p),baseline?/^1h 30m /:/^30 min /);
    const initial = await stored(p);
    const requests = await calls(p);
    await p.evaluate(()=>window.fixturePc.offline('A',true));
    await p.clock.fastForward(45*60*1000);
    if (baseline) {
      await p.getByRole('heading',{name:'Sunday, Mar 5'}).waitFor();
      await button(nav(p),'Today').click();
      assert.equal(await hero(p).getByText(block.title,{exact:true}).count(),0);
      console.log('RED: stale week and missing overnight Today hero after real local Monday rollover');
      return;
    }
    await p.getByRole('heading',{name:'Monday, Mar 6'}).waitFor();
    assert.match(await scheduled(p),/^1h /);
    await button(p,'Sunday overnight study, study, 12:00 AM to 1:00 AM').click();
    await p.getByText('Sunday, Mar 5',{exact:true}).waitFor();
    await p.keyboard.press('Escape');
    await button(nav(p),'Today').click();
    await hero(p).getByText(block.title,{exact:true}).waitFor();
    await hero(p).getByText('In progress · ends at 1:00 AM',{exact:true}).waitFor();
    assert.deepEqual(await calls(p),requests,'week rebases without a PC sync');
    assert.deepEqual(await stored(p),initial,'same cached authoritative record');
    await p.reload();
    await hero(p).getByText(block.title,{exact:true}).waitFor();
    await button(nav(p),'Calendar').click();
    await p.getByRole('heading',{name:'Monday, Mar 6'}).waitFor();
    assert.match(await scheduled(p),/^1h /);
    assert.deepEqual(await stored(p),initial);
    assert.ok((await calls(p)).every(x=>!['control','upload'].includes(x.type)));
    assert.ok(blocked.every(h=>h==='fonts.googleapis.com'));
  } finally {await context.close();}
}

async function long(browser) {
  const block=event('long-overnight','Multi-day study block','study','2028-03-04T23:30:00',1560);
  const free=event('long-free','Weekend free time','free','2028-03-06T01:30:00',30);
  const {p,context}=await mount(browser,'2028-03-06T00:30:00',[block,free]);
  try {
    if(baseline)assert.equal(await hero(p).getByText(block.title,{exact:true}).count(),0);
    else await hero(p).getByText(block.title,{exact:true}).waitFor();
    await button(nav(p),'Calendar').click();
    await select(p,'Mon');
    assert.match(await scheduled(p),baseline?/^0 min /:/^1h 30m /);
    if(!baseline)await button(p,'Multi-day study block, study, 12:00 AM to 1:30 AM').waitFor({state:'attached'});
    await button(p,'Weekend free time, free, 1:30 AM to 2:00 AM').waitFor({state:'attached'});
  } finally {await context.close();}
}

async function noRepeatedSwitchBanner(browser) {
  const planned=event('alert-overnight','One overnight alert','study','2028-03-05T23:30:00',90);
  const {p,context}=await mount(browser,'2028-03-05T23:45:00',[planned],{
    taskTitle:'Still-owned PC timer',calendarSessionId:'actual-pc-owner',phase:'focus',running:true,
    mode:'Custom',secondsLeft:4800,totalSeconds:5400,elapsedSeconds:600,
    startedAtMs:initialDate('2028-03-05T23:35:00').getTime(),
  });
  try {
    const prompt=p.getByRole('alert').filter({hasText:'Planned session starting'});
    await prompt.getByText(planned.title,{exact:true}).waitFor();
    await prompt.getByText('Switch on your PC',{exact:false}).first().waitFor();
    await button(prompt,'Dismiss session alert').click();
    await prompt.waitFor({state:'hidden'});
    const before=await calls(p);
    await p.clock.fastForward(45*60*1000);
    await button(nav(p),'Calendar').click();
    await p.getByRole('heading',{name:'Monday, Mar 6'}).waitFor();
    await p.clock.runFor(1200);
    assert.equal(await prompt.count(),0,'same occurrence is not announced twice on rollover');
    assert.deepEqual(await calls(p),before,'rollover does not send any switch command');
    assert.match(await scheduled(p),/^1h /);
  } finally {await context.close();}
}

(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox']});
  try {
    await ordinary(browser);
    console.log(baseline?'RED: Tuesday carries all 90 minutes and Wednesday misses 60 and active hero':'PASS: ordinary overnight Today and Calendar, sleep/free visible but excluded');
    await rollover(browser);
    await long(browser);
    if(!baseline)await noRepeatedSwitchBanner(browser);
    console.log(baseline?'RED: prior-Saturday long block disappears on Monday':'PASS: in-place Monday rollover, exact source date, offline cached reload, long block overlap');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
