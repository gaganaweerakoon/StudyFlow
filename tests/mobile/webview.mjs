import {writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';

export async function attach(port){
  const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const tab=tabs.find(t=>t.type==='page'&&/tauri.localhost|appassets.androidplatform.net/.test(t.url));
  if(!tab)throw Error('Packaged app unavailable');
  const socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});
  let sequence=0;
  function call(method,params={}){
    return new Promise((ok,fail)=>{
      const id=++sequence;
      const timer=setTimeout(()=>fail(Error('Native WebView timed out')),30000);
      socket.onmessage=msg=>{
        const r=JSON.parse(msg.data);
        if(r.id!==id)return;
        clearTimeout(timer);
        if(r.error||r.result.exceptionDetails)fail(Error('Native WebView action failed '+method));
        else ok(r.result);
      };
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function run(expression){
    return (await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  }
  async function wait(expression,label){
    for(let i=0;i<60;i++){
      const answer=await run(expression);
      if(answer)return answer;
      await sleep(800);
    }
    throw Error('Missing '+label);
  }
  async function click(label){
    const name=JSON.stringify(label);
    await wait("(()=>{const b=[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.offsetWidth&&(b.ariaLabel==="+name+"||b.innerText.trim().split('\\n')[0]==="+name+"));if(!b)return false;b.scrollIntoView({block:'center'});b.click();return true})()",label);
    await sleep(800);
  }
  async function shot(name){
    await sleep(500);
    const png=port===9223?execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:12000000}):Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64');
    writeFileSync((process.env.QA_EVIDENCE||'out/paired')+'/'+name+'.png',png);
  }
  return {run,click,wait,shot,close:()=>socket.close()};
}

// The disposable profile is seeded by the caller. Require the expected
// selection and an explicit final confirmation for every reviewed transfer.
export async function confirmReview(phone,side,initial=false){
  if(initial){
    const sheet="document.querySelector('dialog[data-sync-review][open]')";
    await phone.wait(`${sheet}?.textContent.includes('Import study data')`,'first sync import summary');
    const label=await phone.wait(`${sheet}?.querySelector('.first-sync-apply:not([disabled])')?.innerText`,'batch import button');
    await phone.click(label);
    await phone.wait("!document.querySelector('dialog[data-sync-review][open]')",'first import committed');
    await phone.wait("[...document.querySelectorAll('main:not([hidden]) [role=status]')].some(e=>e.innerText==='Live')",'durable receipt');
    return;
  }
  await phone.wait("document.querySelector('dialog[data-sync-review][open] select')!==null",'review');
  await phone.wait("(()=>{const rows=[...document.querySelectorAll('dialog[data-sync-review][open] select')];return rows.length>0 && rows.every(s=>!s.disabled)})()",'review decisions enabled');
  const selected=await phone.run(`(()=>{
    const sheet=document.querySelector('dialog[data-sync-review]');
    const choices=[...sheet.querySelectorAll('select')];
    const side=${JSON.stringify(side??'')};
    if(!choices.length||choices.some(c=>c.value||c.disabled||
      (side?![...c.options].some(o=>o.value===side):c.options.length!==2)))return false;
    for(const c of choices){
      c.value=side||c.options[1].value;
      c.dispatchEvent(new Event('change',{bubbles:true}));
    }
    return true;
  })()`);
  if(!selected){
    const states=await phone.run("Array.from(document.querySelectorAll('dialog[data-sync-review] select'),s=>({disabled:s.disabled,options:Array.from(s.options,o=>o.value)}))");
    throw Error('Unexpected review options in synthetic workspace '+JSON.stringify(states));
  }
  await phone.click('Review selection');
  await phone.click('Confirm and apply');
  await phone.wait("!document.querySelector('dialog[data-sync-review][open]')",'review dismissed after commit');
  if(!await phone.run("document.body.innerText.includes('Windows companion')")){
    await phone.click('More');await phone.click('Settings');
  }
  await phone.wait("[...document.querySelectorAll('main:not([hidden]) [role=status]')].some(e=>e.innerText==='Live')",'durable receipt');
}
