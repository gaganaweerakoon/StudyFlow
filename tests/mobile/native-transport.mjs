// Real APK + native Rust LAN host. Desktop storage is disposable and in memory.
// The camera result is injected after decoding the PC QR, never the phone credential.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {Resvg} from '@resvg/resvg-js';
import decode from 'jsqr';
import {attach,confirmReview} from './webview.mjs';
import {serveWorkspace} from '../../src/companion/desktopExchange.ts';
const pc=spawn(process.env.LAN_FIXTURE||'src-tauri/target/debug/examples/lan_fixture',[],{stdio:['pipe','pipe','inherit']});
const pending=[];
createInterface({input:pc.stdout}).on('line',s=>pending.shift()?.(JSON.parse(s)));
function call(action,events){
 return new Promise((ok,fail)=>{
   pending.push(r=>r?.error?fail(Error(r.error)):ok(r));
   pc.stdin.write(JSON.stringify({action,events})+'\n');
 });
}
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8'}).trim();
const pkg='io.github.gaganaweerakoon.studyflow.mobilepreview4';
let hostData={subjects:[],goals:[],exams:[],tasks:[{id:'test-pc-1',title:'Rust fixture',description:'',priority:'medium',subjectId:'',dueDate:new Date().toISOString().slice(0,10),estimatedMinutes:30,subtasks:[],status:'todo'}],sessions:[],folders:[],notes:[],flashcards:[],decks:[],quizzes:[],focusHistory:[]};
let safety,revision=1,serial=0,state={};
function update(events){
  if(events.serial!==undefined)assert.equal(events.serial,serial);
  state=structuredClone(events.state);
  serial++;
}
globalThis.window={__TAURI_INTERNALS__:{invoke:async(cmd,{action,events})=>{
  assert.equal(cmd,'local_companion');
  if(action==='lan_state')return {pc:'pc-1',pcRev:revision,revision,epoch:0,serial,state:structuredClone(state),changes:[]};
  if(action==='lan_update'){update(events);return {serial,revision}}
  if(action==='safety_copy'){safety=structuredClone(hostData);return}
  return call(action,events);
}}};
globalThis.FileReader=class {
 async readAsDataURL(blob){
   this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
   this.onload();
 }
};
const host=()=>({snapshot:hostData,revision,apply:next=>{hostData=next},save:async()=>{},
  commit:async(next,events,valid)=>{
    valid();
    const data=structuredClone(next);
    update(events);
    hostData=data;
    revision++;
    return {revision,serial};
  }
});
async function invite(){
 const {qr}=await call('invite');
 const image=new Resvg(Buffer.from(qr.split(',')[1],'base64'),{fitTo:{mode:'width',value:800}}).render();
 const code=decode(new Uint8ClampedArray(image.pixels),image.width,image.height);
 assert.ok(code,'QR decoder');
 const value=JSON.parse(code.data);
 value.hosts=['10.0.2.2'];
 return JSON.stringify(value);
}
async function open(){
 adb('shell','am','force-stop',pkg);
 adb('shell','am','start','-W','-n',pkg+'/io.github.gaganaweerakoon.studyflow.MainActivity');
 await sleep(2600);
 adb('forward','tcp:9223','localabstract:webview_devtools_remote_'+adb('shell','pidof',pkg));
 const phone=await attach(9223);
 const reviewOpen=await phone.run("!!document.querySelector('dialog[data-sync-review][open]')");
 if(!reviewOpen){await phone.click('Home');await phone.click('Settings');await phone.click('Sync & pairing')}
 return phone;
}
const serve=setInterval(()=>void serveWorkspace(host),100);
let phone;
try{
 const invitation=await invite();
 if(process.env.LOOPBACK){
   await (await import('./loopback.mjs')).loopback(invitation,call,host,(title='Windows edit')=>{
     hostData={...hostData,tasks:hostData.tasks.map(t=>t.id==='test-pc-1'?{...t,title}:t)};
     revision++;
   });
 }else if(process.env.HOST_ONLY){
   console.log('Verified native claim QR encoding and decoding.');
 }else{
   assert.ok(['ro.boot.qemu', 'ro.kernel.qemu'].some(property =>
     adb('shell', 'getprop', property).toString().trim() === '1'
   ), 'Run only on a disposable Android emulator');
   // Seed through the installed editor, independent of UIAutomator's
   // ability to expose a WebView input or scroll its save button into view.
   const title='QApersistence-'+Date.now();
   phone=await open();
   await phone.click('Tasks');
   await phone.click('Add task');
   await phone.wait("!!document.querySelector('main[data-page=Task]:not([hidden]) input')",'task editor');
   await phone.run(`(()=>{
     const e=document.querySelector('main[data-page=Task]:not([hidden]) input');
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(title)});
     e.dispatchEvent(new Event('input',{bubbles:true}));
   })()`);
   await phone.click('Save task');
   const persisted="document.body.innerText.includes("+JSON.stringify(title)+")";
   await phone.wait(persisted,'saved task');
   phone.close();
   phone=await open();
   await phone.click('Tasks');
   await phone.wait(persisted,'same task after offline process restart');
   await phone.shot('verified-local-task');
   phone.close();
   console.log('Offline synthetic task verified after Android force-stop');
   adb('shell','cmd','connectivity','airplane-mode','disable');
   adb('shell','svc','wifi','enable');
   await sleep(2500);
   phone=await open();
   await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'pairing');
   await phone.run("window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:"+JSON.stringify(invitation)+"}}))");
   await phone.wait("document.body.innerText.includes('Waiting for Windows to allow this phone.')",'Windows approval');
   const {candidate}=await call('status');
   assert.match(candidate.code,/^[0-9]{6}$/,'Internal approval is bound to the pending invitation');
   assert.ok(await phone.run("document.querySelector('[data-pairing-code]')?.textContent")===(candidate.code),'Phone and PC confirmation digits differ');
   const oldHost=structuredClone(hostData),oldRevision=revision;
   await call('approve',candidate.code);
   await confirmReview(phone,undefined,true);
   assert.deepEqual(hostData,oldHost,'First import must not edit Windows');
   assert.equal(revision,oldRevision,'First import must not advance the Windows workspace revision');
   assert.equal(safety,undefined,'Only Android needs a first-import recovery copy');
   assert.ok(await phone.run(`new Promise((ok,fail)=>{
     const req=indexedDB.open('studyflow-standalone',1);
     req.onerror=()=>fail(req.error);
     req.onsuccess=()=>{
       const db=req.result,tx=db.transaction('phone');
       const copies=tx.objectStore('phone').getAll(IDBKeyRange.bound('copy:','copy;',true,true));
       tx.oncomplete=()=>{db.close();ok(copies.result.some(copy=>copy.tasks.some(t=>t.title===${JSON.stringify(title)})));};
       tx.onabort=()=>{db.close();fail(tx.error);};
     };
   })`),'Prior Android task survived in a recovery copy');
   await phone.shot('android-lan');
   await phone.click('Tasks');
   await phone.wait("document.body.innerText.includes('Rust fixture')&&!document.body.innerText.includes("+JSON.stringify(title)+")",
     'Windows task replaced the unpaired Android task');
   await phone.shot('pc-task-on-phone');
   const postImportTitle='QAlive-'+Date.now();
   await phone.click('Add task');
   await phone.run(`(()=>{
     const e=document.querySelector('main[data-page=Task]:not([hidden]) input');
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(postImportTitle)});
     e.dispatchEvent(new Event('input',{bubbles:true}));
   })()`);
   await phone.click('Save task');
   for(let attempt=0;attempt<80&&!hostData.tasks.some(t=>t.title===postImportTitle);attempt++)await sleep(250);
   assert.equal(hostData.tasks.filter(t=>t.title===postImportTitle).length,1,'One post-import Android task reached the PC');
   console.log('First Windows-only import, recovery and later Android-to-Rust task passed');
   phone.close();
   hostData={...hostData,tasks:hostData.tasks.map(t=>t.id==='test-pc-1'?{...t,title:'LAN change after restart'}:t)};
   revision++;
   phone=await open();
   await phone.wait("document.body.innerText.includes('Live')",'safe reconnect');
   await phone.click('Tasks');
   await phone.wait("document.body.innerText.includes('LAN change after restart')",'edited task');
   console.log('Rust to Android edit and Keystore restart passed');
   await phone.click('Home');await phone.click('Settings');await phone.click('Sync & pairing');await phone.click('Unpair both devices');await phone.click('Unpair');
   await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
   assert.equal((await call('status')).phone,null);
   console.log('Phone initiated revocation passed');
 }
}finally{
 clearInterval(serve);
 if(phone){await phone.shot('android-lan-last').catch(()=>{});phone.close()}
 pc.stdin.end('{"action":"quit"}\n');
}
