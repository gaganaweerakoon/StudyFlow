// Serve the standalone Android web build on loopback port 4179. Synthetic bridge only.
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_CORE||'playwright-core');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'});
try{
  const page=await browser.newPage({viewport:{width:320,height:568}});
  page.setDefaultTimeout(60000);
  page.on('pageerror',error=>console.error(error));
  await page.addInitScript(()=>{
    localStorage.setItem('phone.welcome','1');
    window.actions=[];
    window.cancelled=[];
    let reply='';

    window.StudyFlowLan={cancel(id){window.cancelled.push(id)},request(id,raw){
      const q=JSON.parse(raw);
      let result={pc:'Test PC',pin:'pin',pairId:'pair',connected:true};
      if(q.action==='put'){
        const p=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(q.chunk),c=>c.charCodeAt(0))));
        window.actions.push(p);

        const plan={id:'plan',pcRev:1,phoneRev:p.phoneRev,rows:Array.from({length:120},(_,i)=>({
          id:'tasks/'+i,key:'tasks/'+i,kind:'conflict',phone:{title:'පාඩම '+i},pc:null,options:['pc','phone']
        }))};
        const response={...p,pc:'workspace',pcRev:1,session:'session',capabilities:['review','receipts','tombstones'],
          action:p.action==='hello'?'review':'pending',plan};
        reply=btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(response))));
        result={accepted:true};
      }
      if(q.action==='get'){
        result={chunk:reply,final:true};
        if(window.hold&& !window.lateReply){window.lateReply={id,...result};return}
      }
      queueMicrotask(()=>dispatchEvent(new CustomEvent('studyflow-workspace',{detail:{id,...result}})));
    }};
  });
  await page.goto('http://127.0.0.1:4179/');
  const dialog=page.locator('dialog[data-sync-review]');
  await page.waitForFunction(()=>window.actions.some(p=>p.action==='poll'));
  assert.equal(await dialog.count(),0,'A remote plan must not create a phone review');
  assert.equal(await page.getByText(/Review sync/).count(),0);
  const decisions=()=>page.evaluate(()=>window.actions.filter(p=>p.action==='decide'));
  assert.deepEqual(await decisions(),[]);
  await page.evaluate(()=>{window.hold=true});
  await page.waitForFunction(()=>window.lateReply);
  await page.evaluate(()=>dispatchEvent(new Event('studyflow-lan-pause')));
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.cancelled.includes(window.lateReply.id)),true);
  await page.evaluate(()=>{
    dispatchEvent(new CustomEvent('studyflow-workspace',{detail:window.lateReply}));
    dispatchEvent(new Event('studyflow-lan-network'));
  });
  const paused=await page.evaluate(()=>window.actions.length);
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(()=>window.actions.length),paused);
  await page.evaluate(()=>dispatchEvent(new Event('studyflow-lan-reset')));
  await page.waitForFunction(()=>window.actions.filter(p=>p.action==='hello').length>=2);
  assert.equal(await page.evaluate(i=>window.actions[i].action,paused),'hello');
  assert.equal((await decisions()).length,0);
  console.log('Chromium synthetic review passed',browser.version());
}finally{await browser.close()}
