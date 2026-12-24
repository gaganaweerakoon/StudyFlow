// Mounted review with the real packet driver and a synthetic Tauri boundary.
const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {chromium}=require(process.env.PIP_DRIVER||'playwright');
(async()=>{
 const {outputFiles}=await build({bundle:true,write:false,jsx:'automatic',stdin:{
   loader:'tsx',resolveDir:process.cwd(),contents:`
    import {createRoot} from 'react-dom/client';
    import {ReviewSurface} from './src/companion/Review';
    import {serveWorkspace} from './src/companion/desktopExchange';
    import {pack,unpack,pick,encodeRecords} from './src/companion/records';
    import {empty,freshTask} from './src/mobile/standalone/model';
    const desktop={tasks:[],subjects:[],sessions:[],notes:[],folders:[],goals:[],decks:[],flashcards:[],quizzes:[],exams:[],focusHistory:[]};
    const db={pc:'pc',pcRev:1,revision:1,serial:0,state:{},changes:[],epoch:0};
    let seq=0,session=null,packet,response;
    window.commits=0;
    window.__TAURI_INTERNALS__={invoke:async(_, {action,events})=>{
      if(action==='receive')return {peer:'pair',generation:'generation',packet};
      if(action==='respond')response=JSON.parse(unpack(events.packet));
      if(action==='status')return {phone:'Phone fixture',pc:'PC fixture'};
      if(action==='lan_state')return structuredClone(db);
      if(action==='lan_update'){db.state=events.state;db.serial++;}
    }};
    const host=()=>({snapshot:desktop,save:async()=>{},commit:async()=>{window.commits++}});
    async function send(action,extra={}){
      packet=pack(JSON.stringify({action,v:2,seq,requestId:'id'+seq++,phone:'phone',pc:'pc',phoneRev:1,session,baseline:null,...extra}));
      await serveWorkspace(host);
      return response;
    }
    createRoot(document.getElementById('root')).render(<ReviewSurface/>);
    window.testReview=async()=>{
      session=(await send('hello',{history:true,capabilities:['review','receipts','tombstones']})).session;
      const phone=empty();
      phone.tasks=[{...freshTask('සිංහල'),id:'x'},{...freshTask('Second'),id:'y'}];
      return send('snapshot',{raw:await encodeRecords(pick(phone)),deleted:[]});
    };
    window.poll=()=>send('poll');
   `}});
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
   const page=await browser.newPage();
   await page.route('http://127.0.0.1:4177/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}));
   await page.goto('http://127.0.0.1:4177/');
   // This UI fixture has no background heartbeat. Session expiry is covered in session.test.mjs.
   await page.clock.setFixedTime(new Date('2026-04-15T09:00:00Z'));
   await page.addScriptTag({content:outputFiles[0].text});
   assert.equal((await page.evaluate(()=>testReview())).action,'review');
   const click=name=>page.getByRole('button',{name,exact:true}).click();
   await page.getByRole('heading',{name:'සිංහල',exact:true}).waitFor();
   await click('Review later');
   assert.equal((await page.evaluate(()=>poll())).action,'pending');
   await click('Review sync (2)');
   const select=page.getByLabel('Decision for tasks/x');
   assert.equal(await select.locator('[aria-pressed=true]').count(),0);
   await select.locator('[data-side=phone]').click();
   await click('Review selection');
   assert.equal((await page.evaluate(()=>poll())).action,'pending');
   await click('Cancel');
   await click('Review sync (2)');
   assert.equal(await select.locator('[aria-pressed=true]').count(),0);
   await select.locator('[data-side=phone]').click();
   await click('Review selection');
   await click('Approve selected changes');
   const prepare=await page.evaluate(()=>poll());
   assert.equal(prepare.action,'prepare');
   assert.deepEqual(prepare.choices,{'tasks/x':'phone'});
   assert.equal(await page.evaluate(()=>window.commits),0);
   console.log('Mounted review, defer, cancel, explicit partial confirmation and no premature write passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
