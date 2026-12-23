import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

const DUMP='/data/local/tmp/studyflow-focus-qa.xml';
const APP='io.github.gaganaweerakoon.studyflow.mobilepreview4';
const MAX=1024*1024;

function adb(args,timeout=8000){
  try{
    return execFileSync('adb',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout,maxBuffer:MAX});
  }catch{
    // Never surface a raw XML dump or raw logcat in workflow output.
    throw Error('Android QA ADB command unavailable: '+args.slice(0,2).join(' '));
  }
}
function xml(value){
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,s=>{
    if(s[1]==='#'){
      const cp=Number(s[2]==='x'?'0'+s.slice(2,-1):s.slice(2,-1));
      if(cp>=0&&cp<=0x10ffff)return String.fromCodePoint(cp);
      return s;
    }
    return ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"})[s]??s;
  });
}
export function parseHierarchy(raw){
  if(raw.length>MAX||!raw.includes('<hierarchy'))throw Error('Android hierarchy unavailable');
  return [...raw.matchAll(/<node\b[^>]*>/g)].map(node=>Object.fromEntries(
    [...node[0].matchAll(/([\w:-]+)="([^"]*)"/g)].map(([,key,value])=>[key,xml(value)])
  ));
}
function hierarchy(){
  try{
    adb(['shell','uiautomator','dump','--compressed',DUMP]);
    return parseHierarchy(adb(['exec-out','cat',DUMP]));
  }finally{
    try{adb(['shell','rm','-f',DUMP],2500);}catch{}
  }
}
function affirmative(nodes,prompt,choice){
  const expected=nodes.filter(n=>n.package===APP&&n.text===prompt);
  if(expected.length!==1)return undefined;
  const button=(id,labels)=>nodes.filter(n=>n.package===APP&&n.enabled==='true'&&
    n['resource-id']===id&&labels.includes(n.text));
  const ok=button('android:id/button1',['OK','Ok']);
  const cancel=button('android:id/button2',['Cancel','CANCEL']);
  if(ok.length!==1||cancel.length!==1)return undefined;
  return choice==='accept'?ok[0]:cancel[0];
}
function handoffControl(nodes,label){
  const matches=nodes.filter(n=>n.package===APP&&n.class==='android.widget.Button'&&
    n.enabled==='true'&&(n.text===label||n['content-desc']===label));
  return matches.length===1?matches[0]:undefined;
}
async function find(select,label){
  const deadline=Date.now()+25000;
  do{
    let nodes;
    try{nodes=hierarchy();}catch{/* A changing view may not yet have a complete tree. */}
    const match=nodes&&select(nodes);
    if(match)return match;
    await sleep(350);
  }while(Date.now()<deadline);
  throw Error('Missing Android UI: '+label);
}
function tap(node){
  const match=/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds);
  if(!match)throw Error('Android control lacks tap bounds');
  const [l,t,r,b]=match.slice(1).map(Number);
  if(r<=l||b<=t)throw Error('Android control is not visible');
  adb(['shell','input','tap',String(Math.floor((l+r)/2)),String(Math.floor((t+b)/2))]);
}
function diagnostics(){
  try{
    const log=adb(['logcat','-d','-t','350','AndroidRuntime:E','ActivityManager:W','chromium:E','*:S']);
    return {appAnr:log.includes('ANR in '+APP),crash:/FATAL EXCEPTION/.test(log),
      renderer:/renderer.*(?:crash|hang|unresponsive)|RenderProcessGone/i.test(log)};
  }catch{return {unavailable:true};}
}
export async function androidConfirm(phone,label,prompt,choice){
  const emulator=['ro.boot.qemu','ro.kernel.qemu'].some(p=>adb(['shell','getprop',p]).trim()==='1');
  if(!emulator)throw Error('Run Android prompt test only on a disposable emulator');
  await phone.wait('(()=>{const label='+JSON.stringify(label)+';const b=[...document.querySelectorAll("main:not([hidden]) button")].find(b=>!b.disabled&&b.offsetWidth&&b.innerText.trim()===label);if(!b)return false;b.scrollIntoView({block:"center"});return true})()','enabled Android '+label);
  let stage='handoff button';
  try{
    tap(await find(nodes=>handoffControl(nodes,label),stage));
    stage='exact native confirmation';
    tap(await find(nodes=>affirmative(nodes,prompt,choice),stage));
    stage='native prompt dismissal';
    await find(nodes=>nodes.some(n=>n.package===APP)&&!nodes.some(n=>n.package===APP&&n.text===prompt)?{}:undefined,stage);
  }catch(error){
    // Only these fixed stage names and booleans are emitted. No hierarchy,
    // screenshots, dialogs, connection details, invitations, or tokens.
    console.error('Synthetic Android focus diagnostic:',JSON.stringify({stage,choice,...diagnostics()}));
    throw error;
  }
}

export function focusFixtureState(phone,run){
  return phone.run('new Promise((resolve,reject)=>{'+
    'const run='+JSON.stringify(run??null)+',req=indexedDB.open("studyflow-standalone",1);'+
    'req.onerror=()=>reject(Error("Cannot inspect durable focus"));'+
    'req.onsuccess=()=>{const db=req.result,tx=db.transaction("phone"),store=tx.objectStore("phone"),q=store.get("data");'+
    'let timer,log;q.onsuccess=()=>{timer=q.result?.timer;const id=run??timer?.id;'+
    'if(id){const entry=store.get("part:"+JSON.stringify(["logs",id]));entry.onsuccess=()=>{log=entry.result}}};'+
    'tx.onabort=()=>{db.close();reject(Error("Cannot inspect durable focus"))};'+
    'tx.oncomplete=()=>{db.close();resolve({timerId:timer?.id??null,owned:timer?.title==="Windows test task"&&timer?.mode==="focus",saved:!!log,offered:log?.handoff?.to==="windows"&&log.handoff.remainingMs>0})}}})',
    'durable synthetic timer and handoff');
}
