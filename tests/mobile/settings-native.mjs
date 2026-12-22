// Drive the installed debug app in the Android emulator. All images come from adb.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
const pkg='io.github.gaganaweerakoon.studyflow.mobilepreview4';
const out='out/android-qa/';
const adb=(...args)=>execFileSync('adb',['-s',process.env.ANDROID_SERIAL,...args],{maxBuffer:12e6});
assert.equal(adb('shell','getprop','ro.boot.qemu').toString().trim(),'1');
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
  await evaluate("[...document.querySelectorAll('nav button')].find(b=>b.innerText.includes('More')||b.ariaLabel==='More').click()");
  await sleep(500);
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.offsetWidth&&b.innerText.trim()==='Settings').click()");
  await sleep(500);
}
async function select(selector,value){
  await evaluate('(()=>{const s=document.querySelector('+JSON.stringify(selector)+');s.value='+JSON.stringify(value)+';s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await sleep(400);
}
const section='select[aria-label="Settings section"]';
await connect();
assert.equal(await evaluate("document.querySelector('.phone').dataset.density"),'Compact');
await shot('compact-home');
await settings();
for(const [i,name] of ['general','appearance','notifications','pip','backup','updates'].entries()){
  await select(section,String(i));
  await shot('settings-'+name);
}
await select(section,'0');
await evaluate("document.querySelector('main:not([hidden]) [data-page],main:not([hidden]) section:last-child').scrollIntoView({block:'end'})");
await shot('pairing-entry');
await select(section,'1');
const theme='main:not([hidden]) select:not([aria-label])';
await select(theme,'midnight');
await sleep(1500);
socket.close();
adb('shell','am','force-stop',pkg);
adb('shell','am','start','-W','-n',pkg+'/io.github.gaganaweerakoon.studyflow.MainActivity');
await connect();
assert.equal(await evaluate("document.querySelector('.phone').dataset.theme"),'midnight');
await shot('theme-after-restart');
console.log('Installed Android WebView verified Compact, six Settings sections and midnight theme after process restart');
socket.close();
await settings();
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
