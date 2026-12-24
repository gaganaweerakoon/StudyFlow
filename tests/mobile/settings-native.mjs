// Drive the installed debug app in the Android emulator. All images come from adb.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const pkg='io.github.gaganaweerakoon.studyflow.mobilepreview4';
const out='out/android-qa/';
const adb=(...args)=>execFileSync('adb',['-s',process.env.ANDROID_SERIAL,...args],{maxBuffer:12e6});
assert.ok(['ro.boot.qemu', 'ro.kernel.qemu'].some(property =>
  adb('shell', 'getprop', property).toString().trim() === '1'
), 'Run only on a disposable Android emulator');
let socket,n=0;
async function connect(){
  for(let retry=0;retry<30;retry++){
    try{
      const pid=adb('shell','pidof',pkg).toString().trim();
      adb('forward','tcp:9223','localabstract:webview_devtools_remote_'+pid);
      const pages=await (await fetch('http://127.0.0.1:9223/json/list')).json();
      const page=pages.find(p=>p.url.includes('appassets.androidplatform.net'));
      if(!page)throw Error('No packaged page');
      socket=new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});
      if(await evaluate("!!document.querySelector('.phone nav')"))return;
      socket.close();
    }catch{}
    await sleep(1000);
  }
  throw Error('No installed WebView');
}
function evaluate(expression){
  return new Promise((ok,fail)=>{
    const id=++n;
    const timeout=setTimeout(()=>fail(Error('WebView timeout')),8000);
    socket.onmessage=msg=>{
      const r=JSON.parse(msg.data);
      if(r.id!==id)return;
      clearTimeout(timeout);
      if(r.error||r.result.exceptionDetails)fail(Error('WebView action failed '+expression.slice(0,100)));
      else ok(r.result.result.value);
    };
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true}}));
  });
}
async function shot(name){
  await sleep(600);
  writeFileSync(out+name+'.png',adb('exec-out','screencap','-p'));
}
async function settings(){
  await evaluate("document.querySelector('.sf-icon[aria-label=Settings]').click()");
  await sleep(700);
}
const section=['General','Appearance','Notifications','Pip','Data & Backup','Updates & About','Sync & pairing'];
async function select(_,index){
  // Back closes one expanded disclosure before leaving the page.
  for(let i=0;i<10;i++){
    if(await evaluate("!!document.querySelector('main:not([hidden]) .st-menu')"))break;
    await evaluate("document.querySelector('.phone-back').click()");
    await sleep(600);
  }
  assert.ok(await evaluate("!!document.querySelector('main:not([hidden]) .st-menu')"),'Settings overview did not reopen');
  const title=JSON.stringify(section[Number(index)]);
  await evaluate(`[...document.querySelectorAll('main:not([hidden]) .st-menu button')].find(b=>b.ariaLabel===${title}).click()`);
  await sleep(650);
}
// Exercise only the disposable guest and preview package. No paired profile or notification content is exported.
async function checkFocusAndAlarm() {
  const shell=(...args)=>adb('shell',...args).toString();
  shell('pm','grant',pkg,'android.permission.POST_NOTIFICATIONS');
  shell('appops','set',pkg,'SCHEDULE_EXACT_ALARM','allow');
  if(!await evaluate("JSON.parse(StudyFlowAlarms.status()).exact"))throw Error('Missing exact alarm access on emulator');
  const wake=await evaluate(`(()=>{const time=new Date(Date.now()+3600000);
    return StudyWake.save(JSON.stringify({enabled:true,time:String(time.getHours()).padStart(2,'0')+':'+String(time.getMinutes()).padStart(2,'0'),days:127,skip:0,snooze:5,vibrate:false}))})()`);
  assert.ok(wake>0);
  assert.ok(shell('dumpsys','alarm').includes('studyflow.wake.RING'));
  assert.equal(await evaluate("StudyWake.save(JSON.stringify({enabled:false,time:'07:00',days:127,skip:0,snooze:5,vibrate:true}))"),0);
  console.log('Scheduled a future Android wake-up using AlarmManager and disabled it');
  await evaluate("document.querySelector('nav [data-route=Focus]').click()");
  await sleep(1200);
  await evaluate("document.querySelector('main:not([hidden]) .ft-main .sf-solid').click()");
  await sleep(1800);
  assert.match(await evaluate("document.querySelector('.ft-dial strong').textContent"),/^\d\d:\d\d:\d\d$/);
  const live=()=>shell('dumpsys','notification','--noredact').split('NotificationRecord(').some(x=>x.includes(pkg)&&x.includes('id=7301')&&x.includes('studyflow_current_status')&&/android\.chronometerCountDown=[^\n]*true/.test(x));
  assert.ok(live(),'Android must receive a live countdown');
  await evaluate("document.querySelector('.ft-dial').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,button:0}))");
  const waitActivity=async name=>{
    for(let i=0;i<24;i++){
      const current=shell('dumpsys','window').split('\n').find(x=>x.includes('mCurrentFocus='));
      if(current?.includes(pkg)&&current.includes(name))return;
      await sleep(300);
    }
    throw Error('Android input focus never reached '+name);
  };
  await sleep(3000);
  await waitActivity('FocusSaverActivity');
  // Wait for the window to finish drawing before delivering the one swipe.
  await sleep(900);
  const [w,h]=shell('wm','size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  shell('input','swipe',String(w>>1),String(Math.floor(h*.75)),String(w>>1),String(h>>2),'350');
  await waitActivity('MainActivity');
  await sleep(900);
  await evaluate("(()=>{const ok=window.confirm;window.confirm=()=>true;document.querySelector('.ft-discard').click();window.confirm=ok})()");
  await sleep(1000);
  assert.ok(!live(),'Ended focus must remove the clock');
  await evaluate("document.querySelector('nav [data-route=Today]').click()");
  await sleep(600);
  console.log('Verified countdown, three-second hold, native display, swipe and cleanup');
}
await connect();
await checkFocusAndAlarm();
assert.equal(await evaluate("document.querySelector('.phone').dataset.density"),'Compact');
await shot('compact-home');
await settings();
for(const [i,name] of ['general','appearance','notifications','pip','backup','updates'].entries()){
  await select(section,String(i));
  if(name==='notifications'){
    assert.ok(await evaluate("['Focus screensaver','Wake-up alarm','Four hours without a break'].every(x=>document.body.innerText.includes(x))"));
    assert.ok(await evaluate("window.StudyWake && window.FocusDisplay && typeof window.StudyWake.audible()==='boolean'"));
  }
  await shot('settings-'+name);
}
async function expand(title,name){
  const label=JSON.stringify(title);
  await evaluate(`(()=>{const s=[...document.querySelectorAll('main:not([hidden]) summary')].find(x=>x.textContent.startsWith(${label}));s.parentElement.open=true;s.scrollIntoView({block:'start'})})()`);
  await shot(name);
}
await evaluate("document.querySelector('main:not([hidden]) .st-news').scrollIntoView()");
await shot('updates-changelog');
await select(section,'4');
await expand('Portable SQLite database','backup-sqlite');
await expand('Reset data','backup-reset');
assert.ok(await evaluate("document.body.innerText.includes('Calendar (0)')"));
await select(section,'3');
await expand('Usage & rate limits','pip-limits');
await expand('View usage','pip-usage');
const toneSelector="main:not([hidden]) [role=combobox]";
await evaluate("document.querySelector("+JSON.stringify(toneSelector)+").click()");
await sleep(450);
await evaluate("[...document.querySelectorAll('[role=option]')].find(n=>n.textContent==='Formal and precise').click()");
await sleep(550);
await select(section,'0');
await expand('Keyboard shortcuts','general-shortcuts');
await select(section,'6');
await shot('pairing-entry');
await select(section,'1');
await evaluate("[...document.querySelectorAll('main:not([hidden]) .st-themes button')].find(b=>b.textContent==='Midnight').click()");
await sleep(1500);
socket.close();
adb('shell','am','force-stop',pkg);
adb('shell','am','start','-W','-n',pkg+'/io.github.gaganaweerakoon.studyflow.MainActivity');
await connect();
assert.equal(await evaluate("document.querySelector('.phone').dataset.theme"),'midnight');
await shot('theme-after-restart');
console.log('Installed Android WebView verified Compact, seven Settings sections and midnight theme after process restart');
await settings();
await select(section,'3');
assert.equal(await evaluate("document.querySelector("+JSON.stringify(toneSelector)+").textContent.trim()"),"Formal and precise");
console.log('New Pip tone persisted and nested Settings opened on Android');
await select(section,'4');
await evaluate("[...document.querySelectorAll('button')].find(b=>b.innerText==='Back up now').click()");
await sleep(1200);
assert.ok(await evaluate("document.body.innerText.includes('Saved a local recovery copy')"));
await shot('manual-backup');
await select(section,'0');
await evaluate("(()=>{const e=document.querySelector('main:not([hidden]) input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'සිංහල');e.dispatchEvent(new Event('input',{bubbles:true}))})()");
await sleep(800);
await shot('sinhala-profile');
socket.close();
adb('shell','settings','put','system','accelerometer_rotation','0');
adb('shell','settings','put','system','user_rotation','1');
await sleep(3500);
await connect();
await shot('landscape');
assert.ok(await evaluate("innerWidth>innerHeight && document.documentElement.scrollWidth<=innerWidth+1"));
adb('shell','settings','put','system','user_rotation','0');
await sleep(2500);
socket.close();
console.log('Manual backup, Sinhala profile entry and landscape rendered in Android');
