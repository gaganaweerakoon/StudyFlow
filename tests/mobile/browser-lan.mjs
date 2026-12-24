import firstLaunch from '../lan/first-launch.cjs';
import readPhone from './perf/read-phone.cjs';
// Exercise the production Android web bundle with real IndexedDB. The bridge
// invokes the disposable loopback fixture instead of Android's Keystore.
import assert from 'node:assert/strict';
import {reviews} from '../../src/companion/desktopExchange.ts';
export async function browserLan(send,confirm,approve,host,edit){
  let pairId;
  const {chromium}=await import(process.env.PLAYWRIGHT_CORE||'playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'});
  try{
    const page=await browser.newPage({viewport:{width:360,height:740}});
    page.setDefaultTimeout(30000);
    page.on('pageerror',error=>console.error(error.message));
    let packets=0;
    let hold=false,release,arrived;
    const blocked=new Promise(ok=>{arrived=ok});
    const gate=new Promise(ok=>{release=ok});
    await page.exposeFunction('qaRequest',async raw=>{
      const {action,...fields}=JSON.parse(raw);
      if(action!=='status')packets++;
      if(process.env.TRACE_SYNC&&action==='put'&&fields.final&&!fields.offset){
        const msg=JSON.parse(Buffer.from(fields.chunk,'base64').toString());
        console.log(Math.floor(performance.now()),msg.action,msg.phoneRev,reviews.read().state);
      }
      if(hold&&action==='get'){
        const result=await send(action,fields);
        if(result.final&&JSON.parse(Buffer.from(result.chunk,'base64').toString()).action==='live'){
          hold=false;
          arrived();
          await gate;
        }
        return result;
      }
      if(action==='status')return {pc:'Synthetic PC',pin:'test-pin',pairId,confirm:pairId?undefined:confirm};
      if(!['put','get','ping'].includes(action))throw Error('Unexpected bridge request');
      return send(action,fields);
    });
    await page.addInitScript(()=>{
      window.StudyFlowLan={request:async(id,raw)=>{
        const reply=await window.qaRequest(raw);
        dispatchEvent(new CustomEvent('studyflow-workspace',{detail:{...reply,id}}));
      }};
    });
    await page.addInitScript('window.readPhone = ' + readPhone);
    async function until(probe){
      const end=Date.now()+30000;
      while(Date.now()<end){
        if(await page.evaluate(probe))return;
        await page.waitForTimeout(50);
      }
      throw Error('Timed out during '+reviews.read().state+' '+(reviews.read().message??''));
    }
    await page.goto('http://127.0.0.1:'+(process.env.QA_PORT||4180)+'/');
    await firstLaunch(page);
    await page.getByRole('button',{name:'Home',exact:true}).first().click();
    await page.getByRole('button',{name:'Settings',exact:true}).first().click();
    await page.getByRole('button',{name:'Sync & pairing',exact:true}).click();
    const digits=page.locator('[data-pairing-code]');
    await digits.waitFor();
    assert.ok(await digits.textContent()===confirm,'Phone must show the pending Windows code');
    assert.equal(await page.locator('dialog[data-sync-review][open]').count(),0);
    pairId=await approve();
    await digits.waitFor({state:'hidden'});


    if(process.env.TRACE_SYNC)reviews.subscribe(()=>console.log(Math.floor(performance.now()),reviews.read().state,reviews.read().message));
    const sheet=page.locator('dialog[data-sync-review]');
    await sheet.waitFor();
    assert.equal(await page.evaluate(async()=> (await window.readPhone('data')).tasks.length),0);
    const before=structuredClone(host().snapshot),revision=host().revision;
    assert.equal(await sheet.getAttribute('aria-label'),'Import from Windows');
    assert.equal(reviews.read().plan,undefined,'Windows offers no review on first import');
    await sheet.getByRole('button',{name:'Not now',exact:true}).click();
    await page.waitForTimeout(1100);
    assert.equal(await sheet.isVisible(),false);
    assert.equal(await page.evaluate(async()=> (await window.readPhone('data')).tasks.length),0);
    assert.deepEqual(host().snapshot,before);
    await page.getByRole('button',{name:'Import from Windows',exact:true}).click();
    await sheet.getByRole('button',{name:'Back up and import',exact:true}).click();
    await until(async()=> (await window.readPhone('sync-v2')).baseline&&!(await window.readPhone('sync-v2')).receipt);
    assert.deepEqual(host().snapshot,before);
    assert.equal(host().revision,revision);
    assert.equal(await page.evaluate(async()=> (await window.readPhone('data')).tasks[0]?.title),'Rust fixture');
    const start=performance.now();
    edit();
    await until(async()=> (await window.readPhone('data')).tasks.some(t=>t.title==='Windows edit'));
    const elapsed=Math.round(performance.now()-start);
    await until(async()=>!(await window.readPhone('sync-v2')).receipt);
    await page.getByRole('button',{name:'Tasks',exact:true}).first().click();
    await page.getByRole('button',{name:'Add task',exact:true}).first().click();
    await page.locator('main:not([hidden]) input').first().fill('From Android');
    hold=true;
    await Promise.race([blocked,page.waitForTimeout(5000).then(()=>{throw Error('Missing foreground poll')})]);
    const sent=performance.now();
    await page.getByRole('button',{name:'Save task',exact:true}).click();
    await until(async()=> (await window.readPhone('data')).tasks.some(t=>t.title==='From Android'));
    release();
    while(!host().snapshot.tasks.some(t=>t.title==='From Android')){
      if(performance.now()-sent>10000)throw Error('Phone edit stalled in '+reviews.read().state);
      await page.waitForTimeout(50);
    }
    const outgoing=Math.round(performance.now()-sent);
    await until(async()=>!(await window.readPhone('sync-v2')).pending.length);
    await page.reload();
    await until(async()=> (await window.readPhone('data')).tasks.some(t=>t.title==='Windows edit'));
    await page.waitForTimeout(1500);
    assert.equal(await sheet.isVisible(),false);
    assert.equal(host().snapshot.tasks.length,2);
    const click=name=>page.getByRole('button',{name,exact:true}).first().click();
    async function settings(){
      await click('Home');
      await click('Settings');
      await click('Sync & pairing');
    }
    await settings();
    await click('Pause live sync');
    await until(async()=> (await window.readPhone('data')).lan?.paused);
    await page.reload();
    await settings();
    await page.getByRole('button',{name:'Resume live sync'}).waitFor();
    const pausedPackets=packets;
    edit('Changed while paused');
    await page.waitForTimeout(2200);
    assert.equal(packets,pausedPackets,'Paused client continued exchanging packets');
    const titles=()=>page.evaluate(async()=> (await window.readPhone('data')).tasks.map(t=>t.title).sort());
    assert.deepEqual(await titles(),['From Android','Windows edit']);
    await click('Resume live sync');
    await until(async()=> (await window.readPhone('data')).tasks.some(t=>t.title==='Changed while paused'));
    assert.deepEqual(await titles(),['Changed while paused','From Android']);
    assert.equal(await sheet.isVisible(),false);
    console.log('Pause persisted across reload, blocked traffic and synced a safe edit on resume');
    console.log('Chromium IndexedDB, deferred Android-only first import, live edit and reload passed (ms)',elapsed,outgoing);
  }finally{await browser.close()}
}
