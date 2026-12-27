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
async function wait(expression, label) {
  for(let i=0;i<40;i++) {
    const value=await evaluate(expression);
    if(value)return value;
    await sleep(250);
  }
  throw Error('Missing '+label);
}
async function click(selector) {
  const query='document.querySelector('+JSON.stringify(selector)+')';
  await wait(query+'?.offsetWidth',selector);
  await evaluate(query+'.click()');
  await sleep(450);
}
async function settings(){
  await click('.sf-icon[aria-label=Settings]');
}
async function section(title){
  // Back closes one expanded disclosure before leaving the settings section.
  for(let i=0;i<10;i++){
    if(await evaluate("!!document.querySelector('main:not([hidden]) .st-menu')"))break;
    await click('.phone-back');
  }
  await click('main:not([hidden]) .st-menu button[aria-label="'+title+'"]');
}
async function waitActivity(name) {
  let current;
  for(let i=0;i<24;i++) {
    current=adb('shell','dumpsys','window').toString().split('\n').find(line=>line.includes('mCurrentFocus='));
    if(current?.includes(pkg)&&current.includes(name))return;
    await sleep(300);
  }
  throw Error('Android input focus never reached '+name+'; last window '+current);
}
async function exitSaver() {
  // Window focus can change before the transition accepts touch input.
  await sleep(1000);
  const [w,h]=adb('shell','wm','size').toString().match(/(\d+)x(\d+)/).slice(1).map(Number);
  adb('shell','input','swipe',String(w>>1),String(Math.floor(h*.75)),String(w>>1),String(h>>2),'350');
  await waitActivity('MainActivity');
  await wait('!document.hidden','visible WebView');
}
async function verifyBreakSaver() {
  await click('nav [data-route=Focus]');
  await click('main:not([hidden]) .ft-main .sf-solid');
  const secondary='main:not([hidden]) .ft-controls .ft-outline';
  const dial="document.querySelector('main:not([hidden]) .ft-dial strong')";
  const focused="document.querySelector('main:not([hidden]) .ft-running p').textContent.split(' ')[0]";
  assert.equal(await evaluate('document.querySelector('+JSON.stringify(secondary)+').textContent.trim()'),'5 min break');
  // Leave the running timer untouched for the real inactivity interval.
  await sleep(15000);
  await waitActivity('FocusSaverActivity');
  await exitSaver();
  await sleep(1800);
  assert.equal(await evaluate("!!document.querySelector('dialog.sf-night[open]')"),false,
    'Returning from the native saver must cancel the in-app fallback');
  await click(secondary);
  await wait(dial+".textContent.startsWith('04:')",'break ticking below five minutes');
  await click(secondary);
  await wait(dial+".ariaLabel.startsWith('Break paused')",'paused break');
  const frozen=await evaluate(dial+'.textContent');
  const study=await evaluate(focused);
  assert.match(frozen,/^04:\d\d$/);
  assert.notEqual(study,'00:00');
  await shot('break-paused');

  // Open the actual native activity via a three-second hold. Its window is
  // secure, so compare the debug Canvas clock with the WebView instead of capturing pixels.
  await evaluate("document.querySelector('main:not([hidden]) .ft-dial').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,button:0}))");
  await sleep(3000);
  await waitActivity('FocusSaverActivity');
  await sleep(900);
  const expected='BREAK PAUSED '+frozen+', FOCUSED '+study;
  const pid=adb('shell','pidof',pkg).toString().trim();
  const face=adb('logcat','-d','--pid='+pid,'-v','raw','StudyFlowSaver:D','*:S').toString().trim().split('\n').at(-1);
  assert.equal(face,expected,'Native display must match both frozen clocks');
  await exitSaver();
  await click('main:not([hidden]) .ft-end button.ft-outline');
  await waitActivity('FocusSaverActivity');
  await exitSaver();
  assert.equal(await evaluate(dial+'.textContent'),frozen);
  assert.equal(await evaluate(focused),study);
  await click(secondary);
  await wait(dial+'.textContent < '+JSON.stringify(frozen),'resumed break countdown');
  assert.equal(await evaluate(focused),study);
  await shot('break-resumed');
  await evaluate(`(()=>{const original=window.confirm;
    window.confirm=message=>message==='Discard the current session without saving time?';
    try{document.querySelector('main:not([hidden]) .ft-discard').click()}finally{window.confirm=original}
  })()`);
  await wait(dial+".ariaLabel.startsWith('Ready')",'idle focus after discard');
  await click('nav [data-route=Today]');
  console.log('Verified 5-minute break, paused native screensaver, swipe to exit and resume with frozen focus',frozen,study);
}
await connect();
await verifyBreakSaver();
assert.equal(await evaluate("document.querySelector('.phone').dataset.density"),'Compact');
await shot('compact-home');
await settings();
for(const [name,title] of Object.entries({general:'General',appearance:'Appearance',notifications:'Notifications',pip:'Pip',backup:'Data & Backup',updates:'Updates & About'})){
  await section(title);
  if(name==='notifications')assert.ok(await evaluate("document.body.innerText.includes('Focus screensaver')"));
  await shot('settings-'+name);
}
async function expand(title,name){
  const label=JSON.stringify(title);
  await evaluate(`(()=>{const s=[...document.querySelectorAll('main:not([hidden]) summary')].find(x=>x.textContent.startsWith(${label}));s.parentElement.open=true;s.scrollIntoView({block:'start'})})()`);
  await shot(name);
}
await evaluate("document.querySelector('main:not([hidden]) .st-news').scrollIntoView()");
await shot('updates-changelog');
await section('Data & Backup');
await expand('Portable SQLite database','backup-sqlite');
await expand('Reset data','backup-reset');
assert.ok(await evaluate("document.body.innerText.includes('Calendar (0)')"));
await section('Pip');
await expand('Usage & rate limits','pip-limits');
await expand('View usage','pip-usage');
const toneSelector="main:not([hidden]) [role=combobox]";
await click(toneSelector);
await evaluate("[...document.querySelectorAll('[role=option]')].find(n=>n.textContent==='Formal and precise').click()");
await sleep(550);
await section('General');
await expand('Keyboard shortcuts','general-shortcuts');
await section('Sync & pairing');
await shot('pairing-entry');
await section('Appearance');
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
await section('Pip');
assert.equal(await evaluate("document.querySelector("+JSON.stringify(toneSelector)+").textContent.trim()"),"Formal and precise");
console.log('New Pip tone persisted and nested Settings opened on Android');
await section('Data & Backup');
await evaluate("[...document.querySelectorAll('button')].find(b=>b.innerText==='Back up now').click()");
await sleep(1200);
assert.ok(await evaluate("document.body.innerText.includes('Saved a local recovery copy')"));
await shot('manual-backup');
await section('General');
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
