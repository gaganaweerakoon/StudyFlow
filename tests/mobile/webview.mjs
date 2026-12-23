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
  function call(method,params={},label=method,timeoutMs=30000){
    return new Promise((ok,fail)=>{
      const id=++sequence;
      const finish=(error,result)=>{
        clearTimeout(timer);
        socket.removeEventListener('message',onMessage);
        socket.removeEventListener('close',onClose);
        if(error)fail(error);else ok(result);
      };
      const onMessage=msg=>{
        const r=JSON.parse(msg.data);
        if(r.id!==id)return;
        if(r.error||r.result.exceptionDetails)finish(Error(`Native WebView action failed: ${label} (${method})`));
        else finish(null,r.result);
      };
      const onClose=()=>finish(Error(`Native WebView closed: ${label} (${method})`));
      const timer=setTimeout(()=>finish(Error(`Native WebView timed out: ${label} (${method})`)),timeoutMs);
      socket.addEventListener('message',onMessage);
      socket.addEventListener('close',onClose);
      try{socket.send(JSON.stringify({id,method,params}));}
      catch{onClose();}
    });
  }
  async function run(expression,label='runtime evaluation'){
    return (await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},label)).result.value;
  }
  async function wait(expression,label){
    for(let i=0;i<60;i++){
      const answer=await run(expression,label);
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
  // Permit only the exact synchronous dialog on this synthetic button click.
  async function clickWithConfirm(label,expected){
    const result=await wait(`(()=>{
      const name=${JSON.stringify(label)},expected=${JSON.stringify(expected)};
      const b=[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.offsetWidth&&
        (b.ariaLabel===name||b.innerText.trim().split('\\n')[0]===name));
      if(!b)return false;
      b.scrollIntoView({block:'center'});
      const original=window.confirm;
      let calls=0,exact=true;
      const confirm=message=>{
        calls++;
        exact=exact&&message===expected;
        return calls===1&&exact;
      };
      window.confirm=confirm;
      if(window.confirm!==confirm)throw Error('Could not install the scoped confirmation handler');
      try{b.click();}
      finally{window.confirm=original;}
      return {calls,exact};
    })()`,'confirm '+label);
    if(result.calls!==1||!result.exact)throw Error('Expected exactly one matching confirmation: '+label);
    await sleep(800);
  }
  // Send trusted touch input at a verified DOM point, not a script-generated click.
  async function touchButton(label){
    const point=await wait(`(()=>{
      const name=${JSON.stringify(label)};
      const buttons=[...document.querySelectorAll('main:not([hidden]) button')].filter(b=>
        !b.disabled&&b.getClientRects().length&&b.innerText.trim()===name);
      if(buttons.length!==1)return false;
      const b=buttons[0];
      b.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      const viewport=window.visualViewport;
      if(viewport&&(viewport.scale!==1||viewport.offsetLeft!==0||viewport.offsetTop!==0))return false;
      const r=b.getBoundingClientRect(),x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,
        y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
      if(!(x>0&&x<innerWidth&&y>0&&y<innerHeight&&x>r.left&&x<r.right&&y>r.top&&y<r.bottom))return false;
      return b.contains(document.elementFromPoint(x,y))?{x,y}:false;
    })()`,'visible hit-tested '+label);
    await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]},'start touch '+label);
    // A native confirm can pause the renderer. Do not wait for touchEnd until
    // Android UI Automation has found and dismissed the exact native dialog.
    const ended=call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]},'end touch '+label,50000)
      .then(()=>null,error=>error);
    return {finish:async()=>{const error=await ended;if(error)throw error;}};
  }
  async function shot(name){
    await sleep(500);
    const png=port===9223?execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:12000000}):Buffer.from((await call('Page.captureScreenshot',{format:'png'},'screenshot '+name)).data,'base64');
    writeFileSync((process.env.QA_EVIDENCE||'out/paired')+'/'+name+'.png',png);
  }
  return {run,click,clickWithConfirm,touchButton,wait,shot,close:()=>socket.close()};
}

// Inspect only counts/flags in the disposable synthetic IndexedDB, never records or tokens.
async function receiptState(phone){
  return phone.run(`new Promise((resolve,reject)=>{
    const open=indexedDB.open('studyflow-standalone',1);
    open.onerror=()=>reject(Error('Cannot inspect synthetic journal'));
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('phone'),q=tx.objectStore('phone').get('sync-v2');
      tx.onabort=()=>{db.close();reject(Error('Cannot read synthetic journal'))};
      tx.oncomplete=()=>{
        db.close();
        const j=q.result;
        resolve(j?{revision:j.rev,baseline:!!j.baseline,receipt:!!j.receipt,stage:!!j.stage,
          pending:j.pending?.length??0}:null);
      };
    };
  })`);
}
async function expectReceipt(phone,before){
  try{
    await phone.wait("[...document.querySelectorAll('main:not([hidden]) [role=status]')].some(e=>e.innerText==='Live')",'durable receipt');
    const after=await receiptState(phone);
    if(!after?.baseline||after.receipt||after.stage||after.revision<=before?.revision)
      throw Error('Sync status did not match a newer acknowledged IndexedDB revision');
  }catch(error){
    const journal=await receiptState(phone).catch(()=>null);
    const ui=await phone.run(`(()=>{
      const visible=[...document.querySelectorAll('main:not([hidden]) [role=status],main:not([hidden]) [role=alert]')].map(x=>x.innerText);
      const keywords=['Live','Offline','Awaiting review','Review pending changes','Checking pending changes',
        'Commit uncertain','Windows did not respond','Preparing','Approval','Pairing changed','Restart transfer',
        'Invalid','Review expired','Windows changed','Finish the active editor','Interrupted','checksum',
        'Missing prepared files','Missing staged file','Pending edits','Approved phone record changed','Deferred record changed'];
      return {statuses:keywords.filter(k=>visible.some(v=>v.toLowerCase().includes(k.toLowerCase()))),
        dialog:!!document.querySelector('dialog[data-sync-review][open]')};
    })()`).catch(()=>null);
    console.error('Synthetic receipt diagnostics:',JSON.stringify({before,journal,ui}));
    throw error;
  }
}

// The disposable profile is seeded by the caller. Require the expected
// selection and an explicit final confirmation for every reviewed transfer.
export async function confirmReview(phone,side,initial=false){
  if(initial){
    const sheet="document.querySelector('dialog[data-sync-review][open]')";
    await phone.wait(`${sheet}?.getAttribute('aria-label')==='Import from Windows'`,'first Windows import summary');
    await phone.wait(`${sheet}?.querySelector('.first-sync-apply:not([disabled])')?.innerText==='Back up and import'`,'verified recovery copy and import button');
    if(await phone.run(`!!${sheet}?.querySelector('select')`))throw Error('First import must not offer per-record merge choices');
    const label='Back up and import';
    const before=await receiptState(phone);
    await phone.click(label);
    await phone.wait("!document.querySelector('dialog[data-sync-review][open]')",'first import committed');
    await expectReceipt(phone,before);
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
  const before=await receiptState(phone);
  await phone.click('Confirm and apply');
  await phone.wait("!document.querySelector('dialog[data-sync-review][open]')",'review dismissed after commit');
  if(!await phone.run("document.body.innerText.includes('Windows companion')")){
    await phone.click('More');await phone.click('Settings');
  }
  await expectReceipt(phone,before);
}
