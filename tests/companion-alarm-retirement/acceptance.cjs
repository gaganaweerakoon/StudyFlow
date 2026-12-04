const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const {installFakePc}=require('../companion-binding/fakePc.cjs');
const desktopOrigin=process.env.ALARM_DESKTOP_ORIGIN||'http://127.0.0.1:4653';
const phoneOrigin=process.env.ALARM_PHONE_ORIGIN||'http://127.0.0.1:4654';
const baseline=process.env.ALARM_RETIREMENT_BASELINE==='1';
const time=new Date('2028-02-29T12:30:00+05:30');
const title='Planned study with alerts';
const target='recent-study';
const own=['heads-up:'+target,'start:'+target];
const unaffected=['bedtime:sleep','heads-up:other-study','start:other-study','wake:sleep'];
const oldMissed=['heads-up:legacy-missed','start:legacy-missed'];
const btn=(host,name)=>host.getByRole('button',{name,exact:typeof name==='string'});
const record=(events,id=target)=>events.find(row=>row.id===id);
const noAlarms=({alarms:_alarms,...row})=>row;
const begins=(values,expected)=>assert.deepEqual(values.slice().sort(),expected.slice().sort());
const wire=p=>p.evaluate(()=>window.fixtureDesktopPublishes().at(-1));
const pcDisk=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('synthetic-companion-alarm-workspace')).data);
const phoneDisk=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('studyflow.companion.phone')||'null'));
const replacements=p=>p.evaluate(()=>window.fixtureAlarmReplacements.slice());
const nativeArmed=p=>p.evaluate(()=>window.fixtureAlarmReplacements.at(-1)?.armed??[]);
async function until(get,match,label){
  for(let i=0;i<150;i++){
    const value=await get();
    if(match(value))return value;
    await new Promise(r=>setTimeout(r,45));
  }
  assert.fail('Timed out: '+label);
}
async function protect(context,origin){
  await context.route('**/*',route=>{
    const request=route.request();
    const url=new URL(request.url());
    return url.origin===origin&&request.method()==='GET'&&!url.pathname.startsWith('/api/')
      ? route.fallback() : route.abort();
  });
}
async function mountDesktop(pc){
  const p=await pc.newPage();
  p.setDefaultTimeout(12000);
  await p.clock.setFixedTime(time);
  await p.addInitScript(()=>{
    const publications=[];
    const state=()=>JSON.parse(localStorage.getItem('synthetic-companion-alarm-workspace')||'null')?.data;
    window.isTauri=true;
    window.fixtureDesktopPublishes=()=>publications.slice();
    window.__TAURI_INTERNALS__={invoke:async(command,payload)=>{
      if(command!=='local_companion')throw Error('Nonfixture desktop IPC');
      if(payload.action==='focus_commands')return [];
      if(payload.action==='publish'){
        // Capture serialized wire bytes and the durable local status for which
        // the mounted production publisher made the request.
        publications.push({events:JSON.parse(JSON.stringify(payload.events)),
          status:state().sessions.find(row=>row.id==='recent-study').status});
        return null;
      }
      throw Error('Nonfixture companion action');
    }};
  });
  await p.goto(desktopOrigin+'/tests/companion-alarm-retirement/fixture.html');
  await p.getByRole('button',{name:new RegExp('^'+title+',','u')}).waitFor({state:'attached'});
  return p;
}
async function mountPhone(phone,events){
  const p=await phone.newPage();
  p.setDefaultTimeout(12000);
  await p.clock.setFixedTime(time);
  await p.addInitScript({content:`
    (${installFakePc.toString()})();
    window.fixtureCalendarEvents=${JSON.stringify(events)};
    window.fixtureCalendarRevision=1;
    window.addEventListener('studyflow-pairing-result', e=>{
      if(e.detail.calendar){
        e.detail.calendar.events=window.fixtureCalendarEvents;
        e.detail.calendar.revision=window.fixtureCalendarRevision;
      }
    });
    window.fixtureAlarmReplacements=[];
    window.StudyFlowAlarms={
      status(){return JSON.stringify({exact:true,notifications:true});},
      replace(raw){
        const old=window.fixtureAlarmReplacements.at(-1)?.armed??[];
        const next=JSON.parse(raw).map(row=>row.id);
        window.fixtureAlarmReplacements.push({armed:next,withdrawn:old.filter(id=>!next.includes(id))});
        return next.length;
      },
      enableExact(){},enableNotifications(){},
    };
  `});
  await p.goto(phoneOrigin);
  await p.evaluate(()=>window.fixturePc.select('A'));
  await btn(p,'Scan QR code').click();
  await btn(p.getByRole('dialog',{name:'StudyFlow permission setup'}),'Continue for now').click();
  await until(()=>phoneDisk(p),record=>record?.userName==='Fixture PC A','synthetic W-Fi pairing established');
  return p;
}
const lastSync=phone=>phone.evaluate(()=>{
  const pair=JSON.parse(localStorage.getItem('studyflow.companion.phone')||'null');
  return Number(localStorage.getItem('studyflow.phone.lastSync:v2:pair:'+pair.focusBinding)||0);
});
async function transfer(phone,events,expectFailure=false){
  const previous=await lastSync(phone);
  const count=await phone.evaluate(()=>window.fixturePc.calls().length);
  const now=await phone.evaluate(()=>Date.now());
  await phone.clock.setFixedTime(new Date(now+1000));
  await phone.evaluate(({events,expectFailure})=>{
    window.fixtureCalendarEvents=events;
    window.fixtureCalendarRevision++;
    window.fixturePc.offline('A',expectFailure);
  },{events,expectFailure});
  await btn(phone.getByRole('navigation',{name:'Android bottom navigation'}),'Today').click();
  await btn(phone,/^PC connection status:/u).click();
  const sheet=phone.getByRole('dialog',{name:'PC connection & sync',exact:true});
  await btn(sheet,'Sync calendar now').click();
  await until(()=>phone.evaluate(()=>window.fixturePc.calls().length),current=>current===count+1,'explicit authenticated sync requested');
  if(!expectFailure){
    await until(()=>lastSync(phone),value=>value>previous,'actual app acknowledged successful sync');
    await until(()=>phoneDisk(phone),row=>JSON.stringify(row?.calendar.events)===JSON.stringify(events),'exact desktop wire snapshot adopted');
  }
  await phone.keyboard.press('Escape');
  await sheet.waitFor({state:'hidden'});
  if(expectFailure){
    await btn(phone,/^PC connection status:.*offline/iu).waitFor();
    assert.equal(await lastSync(phone),previous,'failed sync has no successful marker');
  }
}
async function main(){
  assert.match(desktopOrigin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  assert.match(phoneOrigin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({args:['--no-sandbox']});
  try{
    const pc=await browser.newContext({timezoneId:'Asia/Colombo',viewport:{width:1400,height:1050},serviceWorkers:'block'});
    const phone=await browser.newContext({timezoneId:'Asia/Colombo',viewport:{width:390,height:844},serviceWorkers:'block'});
    await protect(pc,desktopOrigin);
    await protect(phone,phoneOrigin);
    const desktop=await mountDesktop(pc);
    const first=await until(()=>wire(desktop),data=>data?.status==='upcoming','mounted initial publisher');
    const initialWorkspace=await pcDisk(desktop);
    assert.deepEqual(record(first.events).alarms,record(initialWorkspace.sessions).alarms);
    assert.equal(record(first.events,'free').type,'free');
    assert.equal(record(first.events,'legacy-missed').type,'study');
    const android=await mountPhone(phone,first.events);
    const allPending=[...own,...unaffected,...(baseline?oldMissed:[])];
    const has=(set,id)=>set.includes(id);
    await until(()=>nativeArmed(android),ids=>allPending.every(id=>has(ids,id)),'approved mock native initial alarms');
    begins(await nativeArmed(android),allPending);

    await btn(desktop,new RegExp('^'+title+',','u')).click();
    await btn(desktop,'Complete').click();
    const done=await until(()=>wire(desktop),data=>data?.status==='completed','actual Planner Complete published on desktop');
    const durableCompleted=await pcDisk(desktop);
    assert.deepEqual(noAlarms(record(done.events)),noAlarms(record(first.events)),'same calendar row/identity/fields');
    assert.deepEqual(record(durableCompleted.sessions).alarms,record(initialWorkspace.sessions).alarms);
    assert.deepEqual(durableCompleted.focusHistory,initialWorkspace.focusHistory);
    assert.deepEqual(done.events.filter(row=>row.id!==target),first.events.filter(row=>row.id!==target));
    begins(await nativeArmed(android),allPending);
    if(baseline){
      assert.deepEqual(done.events,first.events,'old payload ignores Complete');
      await transfer(android,done.events);
      begins(await nativeArmed(android),allPending);
      console.log('RED: actual Planner Complete durably changed status, but Android retained both pending target alarms after sync');
      return;
    }
    assert.equal(Object.hasOwn(record(done.events),'alarms'),false);
    assert.equal(Object.hasOwn(record(done.events,'legacy-missed'),'alarms'),false);
    assert.deepEqual(record(done.events,'free').alarms,record(first.events,'free').alarms);
    await transfer(android,done.events,true);
    begins(await nativeArmed(android),allPending);
    await transfer(android,done.events);
    const removed=await until(()=>replacements(android),rows=>rows.at(-1)?.armed.length===unaffected.length,'replacement contains only unaffected alarms');
    begins(removed.at(-1).armed,unaffected);
    begins(removed.at(-1).withdrawn,own);
    await btn(android.getByRole('navigation',{name:'Android bottom navigation'}),'Calendar').click();
    await btn(android,new RegExp('^'+title+', study,','u')).waitFor({state:'attached'});
    assert.equal(record((await phoneDisk(android)).calendar.events).id,target);

    await btn(desktop,'Reopen').click();
    const reopened=await until(()=>wire(desktop),data=>data?.status==='upcoming'&&Boolean(record(data.events).alarms),'real Planner Reopen published');
    assert.deepEqual(reopened.events,first.events);
    await transfer(android,reopened.events);
    begins(await until(()=>nativeArmed(android),ids=>ids.length===allPending.length,'Reopen rearms same future IDs'),allPending);

    await btn(desktop,'Fixture set existing study record missed').click();
    const missed=await until(()=>wire(desktop),data=>data?.status==='missed','persisted missed update reaches real publisher');
    assert.deepEqual(missed.events,done.events,'missed preserves same row and suppresses same alarms');
    await transfer(android,missed.events);
    begins(await until(()=>nativeArmed(android),ids=>ids.length===unaffected.length,'missed withdraws pending targets'),unaffected);
    begins((await replacements(android)).at(-1).withdrawn,own);
    assert.ok((await android.evaluate(()=>window.fixturePc.calls())).every(call=>!['control','upload'].includes(call.type)));

    await android.reload();
    begins(await until(()=>nativeArmed(android),ids=>ids.length===unaffected.length,'cold Android reconstructs safe schedule from cached successful sync'),unaffected);
    assert.equal(record((await phoneDisk(android)).calendar.events).id,target);
    await desktop.close();
    const reopenedPc=await mountDesktop(pc);
    assert.equal(record((await pcDisk(reopenedPc)).sessions).status,'missed');
    assert.deepEqual(record((await pcDisk(reopenedPc)).sessions).alarms,record(initialWorkspace.sessions).alarms);
    assert.deepEqual((await pcDisk(reopenedPc)).focusHistory,initialWorkspace.focusHistory);
    console.log('PASS: actual Planner Complete/Reopen + built Android successful sync withdraw/rearm exact IDs; missed, failed sync, cold persistence, unchanged sleep/other alarms and study history');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
