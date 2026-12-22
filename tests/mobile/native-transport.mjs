// Real APK + native Rust LAN host. Desktop storage is disposable and in memory.
// The camera result is injected after decoding the PC QR, never the phone credential.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {Resvg} from '@resvg/resvg-js';
import decode from 'jsqr';
import {attach} from './webview.mjs';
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
async function review(phone){
  await phone.wait("document.querySelector('dialog[data-sync-review][open] select')!==null",'review');
  assert.ok(await phone.run(`(()=>{
    const sheet=document.querySelector('dialog[data-sync-review]');
    const choices=[...sheet.querySelectorAll('select')];
    if(!choices.length||choices.some(c=>c.value||c.options.length!==2))return false;
    for(const c of choices){c.selectedIndex=1;c.dispatchEvent(new Event('change',{bubbles:true}))}
    return true;
  })()`),'Only unambiguous synthetic rows may be approved');
  await phone.click('Review selection');
  await phone.click('Confirm and apply');
  await phone.wait("!document.querySelector('dialog[data-sync-review][open]')",'confirmed sync');
  if(!await phone.run("document.body.innerText.includes('Windows companion')")){
    await phone.click('More');await phone.click('Settings');
  }
  await phone.wait("document.body.innerText.includes('Live')",'durable receipt');
}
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
 if(!reviewOpen){await phone.click('More');await phone.click('Settings')}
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
   assert.equal(adb('shell','getprop','ro.boot.qemu'),'1');
   adb('shell','cmd','connectivity','airplane-mode','disable');
   adb('shell','svc','wifi','enable');
   await sleep(2500);
   phone=await open();
   await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'pairing');
   await phone.run("window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:"+JSON.stringify(invitation)+"}}))");
   await phone.click('Confirm PC');
   const challenge=await phone.wait("document.body.innerText.match(/matches · (\\d{6})/)?.[1]",'matching code');
   const {candidate}=await call('status');
   assert.ok(challenge===candidate.code,'Device identity');
   await call('approve',challenge);
   await review(phone);
   assert.ok(safety&&hostData.tasks.some(t=>t.title.startsWith('QApersistence')),'Phone task');
   await phone.shot('android-lan');
   console.log('First merge and Android to Rust task passed');
   await phone.click('Tasks');
   await phone.wait("document.body.innerText.includes('Rust fixture')",'Rust task');
   await phone.shot('pc-task-on-phone');
   phone.close();
   hostData={...hostData,tasks:hostData.tasks.map(t=>t.id==='test-pc-1'?{...t,title:'LAN change after restart'}:t)};
   revision++;
   phone=await open();
   await review(phone);
   await phone.click('Tasks');
   await phone.wait("document.body.innerText.includes('LAN change after restart')",'edited task');
   console.log('Rust to Android edit and Keystore restart passed');
   await phone.click('More');await phone.click('Settings');await phone.click('Unpair both devices');
   await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
   assert.equal((await call('status')).phone,null);
   console.log('Phone initiated revocation passed');
 }
}finally{
 clearInterval(serve);
 if(phone){await phone.shot('android-lan-last').catch(()=>{});phone.close()}
 pc.stdin.end('{"action":"quit"}\n');
}
