// Run the actual built android/web entry on a loopback-only static server.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER || 'playwright-core');
const {installFakePc}=require('./fakePc.cjs');
const origin=process.env.COMPANION_BINDING_ORIGIN || 'http://127.0.0.1:4173';
const start=Date.parse('2028-02-29T10:00:00.000Z');
const button=(root,name)=>root.getByRole('button',{name,exact:typeof name==='string'});
const tab=(page,name)=>button(page.getByRole('navigation',{name:'Android bottom navigation'}),name);
const timer=page=>page.getByRole('region',{name:'Focus timer',exact:true});
const read=async(page,key)=>page.evaluate(k=>localStorage.getItem(k),key);
const pair=async page=>JSON.parse(await read(page,'studyflow.companion.phone'));
const key=(kind,owner)=>'studyflow.phone.'+kind+':v2:'+(owner==='standalone'?owner:'pair:'+owner);
const active=(page,owner)=>read(page,key('localFocus',owner)).then(JSON.parse);
const queue=async(page,owner)=>JSON.parse(await read(page,key('unsyncedFocus',owner))||'[]');
const received=(page)=>page.evaluate(()=>window.fixturePc.calls());
const widget=page=>page.evaluate(()=>window.fixturePc.widget());

async function until(get, match, label) {
 const end=Date.now()+10000;
 while(Date.now()<end){
   const data=await get();
   if(match(data)) return data;
   await new Promise(resolve=>setTimeout(resolve,80));
 }
 throw Error('Timed out waiting for '+label);
}

async function sheet(page) {
 await tab(page,'Today').click();
 await button(page,/^PC connection status:/u).click();
 return page.getByRole('dialog',{name:'PC connection & sync',exact:true});
}
async function closeSheet(page) {
 await page.keyboard.press('Escape');
 await page.getByRole('dialog',{name:'PC connection & sync',exact:true}).waitFor({state:'hidden'});
}
async function sync(page) {
 const dialog=await sheet(page);
 await button(dialog,'Sync calendar now').click();
 return dialog;
}
async function offline(page,pc) {
 await page.evaluate(pc=>window.fixturePc.offline(pc,true),pc);
 const dialog=await sync(page);
 await button(dialog,'Sync calendar now').waitFor();
 await closeSheet(page);
 await button(page,/^PC connection status:.*offline/i).waitFor();
}
async function custom(page,title) {
 await tab(page,'Focus').click();
 await page.getByRole('tab',{name:'Custom',exact:true}).click();
 await page.getByLabel('Subject',{exact:true}).fill(title);
 await button(page,/^Start custom timer/u).click();
 await timer(page).getByRole('heading',{name:title,exact:true}).waitFor();
}
async function elapse(page,owner,ms) {
 const time=await page.evaluate(()=>Date.now());
 await page.clock.setFixedTime(new Date(time+ms));
 return until(()=>active(page,owner),v=>v?.focus.elapsedActiveSeconds>=Math.floor(ms/1000),'owned local timer advanced');
}
async function log(page,owner,title) {
 await custom(page,title);
 await elapse(page,owner,31_000);
 await button(timer(page),'Finish').click();
 return until(()=>queue(page,owner),q=>q.some(row=>row.title===title),'owned completion stored');
}
async function foreignStillLocal(page,path,raw) {
 assert.equal(await read(page,path),raw,'old and standalone records stay byte-for-byte local');
}

async function main() {
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'UTC',serviceWorkers:'block'});
 const external=[];
 try{
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin===origin) return r.fallback();
    external.push(r.request().url());
    return r.abort();
  });
  await page.addInitScript(installFakePc);
  await page.clock.setFixedTime(new Date(start));
  await page.goto(origin);

  const legacyKeys=['studyflow.phone.localFocus','studyflow.phone.unsyncedFocus'];
  const legacy=await Promise.all(legacyKeys.map(path=>read(page,path)));
  assert.ok(legacy.every(Boolean));
  await button(page,'Use offline').click();
  await button(page.getByRole('dialog',{name:'StudyFlow permission setup',exact:true}),'Continue for now').click();
  const standalone='standalone';
  await log(page,standalone,'Standalone completed');
  await custom(page,'Standalone active');
  await timer(page).getByText('Local timer · stays on this phone',{exact:true}).waitFor();

  await page.evaluate(()=>window.fixturePc.select('A'));
  await button(await sheet(page),'Scan pairing QR code').click();
  await until(()=>pair(page),p=>p?.userName==='Fixture PC A','first PC pairing');
  const a=(await pair(page)).focusBinding;
  assert.match(a,/^[0-9a-f-]{36}$/u);
  assert.equal(await page.getByText('Standalone active',{exact:true}).count(),0);
  assert.equal(await active(page,a),null);
  assert.deepEqual(await queue(page,a),[]);
  await offline(page,'A');
  const doneA=(await log(page,a,'A first completion'))[0];
  await custom(page,'A continuing active');
  const continuing=await elapse(page,a,32_000);
  const continuingId=continuing.focus.localRunId;
  await page.reload();

  assert.equal((await pair(page)).focusBinding,a);
  await button(page,'Open focus').click();
  await timer(page).getByRole('heading',{name:'A continuing active',exact:true}).waitFor();
  assert.equal((await active(page,a)).focus.localRunId,continuingId);
  assert.equal((await queue(page,a))[0].id,doneA.id);

  await page.evaluate(()=>{
    window.fixturePc.offline('A',false);
    window.fixturePc.select('A','192.0.2.39',true);
  });
  await button(await sheet(page),'Reconnect this PC').click();
  await until(()=>pair(page),p=>p?.endpoint.includes('192.0.2.39'),'authenticated address change');
  assert.equal((await pair(page)).focusBinding,a,'same authenticated pairing preserves its binding');
  assert.ok((await received(page)).some(call=>call.type==='authenticated'&&call.pc==='A'&&call.host==='192.0.2.39'));
  await sync(page);
  await until(()=>received(page),calls=>calls.some(c=>c.type==='upload'&&c.pc==='A'&&c.record.id===continuingId),'A active sent only to A');
  await closeSheet(page);
  await page.evaluate(id=>{
    window.fixturePc.receipt('A',id,'adopted');
    window.fixturePc.timer('A',{mobileRunId:id,taskTitle:'A continuing active',running:true});
  },continuingId);
  await sync(page);
  await until(()=>received(page),calls=>calls.some(c=>c.type==='upload'&&c.pc==='A'&&c.record.id===doneA.id),'A completion sent only to A');
  await until(()=>active(page,a),row=>row===null,'A active acknowledged by A');
  await closeSheet(page);
  await page.evaluate(id=>{
    window.fixturePc.receipt('A',id,'imported');
    window.fixturePc.timer('A',null);
  },doneA.id);
  await sync(page);
  await until(()=>queue(page,a),rows=>rows.length===0,'A completion acknowledged by A');
  await closeSheet(page);

  await offline(page,'A');
  const strandedA=(await log(page,a,'A retained completion'))[0];
  await custom(page,'A retained active');
  const activeA=(await elapse(page,a,33_000)).focus.localRunId;
  await page.evaluate(()=>{
    window.fixturePc.offline('A',false);
    window.fixturePc.armHold('A');
  });
  const aSheet=await sync(page);
  await page.waitForFunction(()=>window.fixturePc.held('A'));
  const retainedKeys=[key('localFocus',a),key('unsyncedFocus',a),
    key('localFocus',standalone),key('unsyncedFocus',standalone),...legacyKeys];
  const retained=await Promise.all(retainedKeys.map(k=>read(page,k)));
  assert.ok(retained.every(Boolean));
  await button(aSheet,'Forget this PC').click();
  const confirmation=aSheet.getByRole('region',{name:'Forget PC confirmation',exact:true});
  await confirmation.getByText(/not sent to a new pairing/u).waitFor();
  await button(confirmation,'Cancel').click();
  assert.equal((await pair(page)).focusBinding,a);
  await button(aSheet,'Forget this PC').click();
  await button(confirmation,'Forget pairing').click();
  await button(page,'Scan QR code').waitFor();
  assert.equal(await pair(page),null);
  const cleared=await widget(page);
  assert.equal(cleared.focus.phase,'idle');
  assert.deepEqual(cleared.events,[]);
  assert.equal(cleared.profileName,'');

  await page.evaluate(({activeA,queueA})=>{
    window.fixturePc.select('B');
    window.fixturePc.receipt('B',activeA,'pc-wins');
    window.fixturePc.receipt('B',queueA,'imported');
  },{activeA,queueA:strandedA.id});
  await button(page,'Scan QR code').click();
  const bPair=await until(()=>pair(page),p=>p?.userName==='Fixture PC B','second PC pairing while A callback is held');
  const b=bPair.focusBinding;
  assert.notEqual(b,a);
  assert.equal(await active(page,b),null);
  assert.deepEqual(await queue(page,b),[]);
  await tab(page,'Focus').click();
  await timer(page).getByRole('heading',{name:'Fixture B idle',exact:true}).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(),/A retained|Standalone|Legacy quarantine/u);

  await offline(page,'B');
  const doneB=(await log(page,b,'B own completion'))[0];
  await page.evaluate(()=>{
    window.fixturePc.offline('B',false);
    window.fixturePc.armHold('B');
  });
  const bSheet=await sync(page);
  await page.waitForFunction(()=>window.fixturePc.held('B'));
  const syncKey='studyflow.phone.lastSync:v2:pair:'+b;
  const beforeLate={sync:await read(page,syncKey),pair:await pair(page),queue:await queue(page,b)};
  await page.clock.setFixedTime(new Date((await page.evaluate(()=>Date.now()))+5000));
  await page.evaluate(()=>window.fixturePc.release('A'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await button(bSheet,'Syncing…').isDisabled(),true,'late A must not clear B busy state');
  assert.deepEqual({sync:await read(page,syncKey),pair:await pair(page),queue:await queue(page,b)},beforeLate);
  assert.doesNotMatch(await page.locator('body').innerText(),/LATE A|A retained|Standalone|Legacy quarantine/u);
  const currentWidget=await widget(page);
  assert.equal(currentWidget.profileName,'Fixture PC B');
  assert.ok(currentWidget.events.some(item=>item.title==='Fixture B calendar'));
  assert.doesNotMatch(JSON.stringify(currentWidget),/LATE A|A retained|Standalone|Legacy quarantine/u);

  await page.evaluate(()=>window.fixturePc.release('B'));
  await button(bSheet,'Sync calendar now').waitFor();
  await closeSheet(page);
  assert.deepEqual((await received(page)).filter(c=>c.type==='upload'&&c.pc==='B').map(c=>c.record.id),[doneB.id]);
  await page.evaluate(id=>window.fixturePc.receipt('B',id,'imported'),doneB.id);
  await sync(page);
  await until(()=>queue(page,b),rows=>rows.length===0,'B acknowledgment clears only B');
  for(let i=0;i<retainedKeys.length;i++) await foreignStillLocal(page,retainedKeys[i],retained[i]);

  // Re-pairing the same physical fixture PC after forgetting is not reconnect.
  await closeSheet(page);
  const oldB=await sheet(page);
  await button(oldB,'Forget this PC').click();
  await button(oldB.getByRole('region',{name:'Forget PC confirmation',exact:true}),'Forget pairing').click();
  await page.evaluate(()=>window.fixturePc.select('A','192.0.2.39',false));
  await button(page,'Scan QR code').click();
  const repairedA=await until(()=>pair(page),p=>p?.userName==='Fixture PC A','fresh re-pair with same physical PC');
  assert.notEqual(repairedA.focusBinding,a);
  assert.notEqual(repairedA.focusBinding,b);
  assert.equal(await active(page,repairedA.focusBinding),null);
  assert.deepEqual(await queue(page,repairedA.focusBinding),[]);
  for(let i=0;i<retainedKeys.length;i++) await foreignStillLocal(page,retainedKeys[i],retained[i]);

  for(const call of (await received(page)).filter(c=>c.type==='upload')) {
    assert.doesNotMatch(JSON.stringify(call.record),/focusBinding|fixture-token|fixture-pin|Standalone|Legacy quarantine/u);
  }
  assert.ok(external.every(url=>/^https:\/\/fonts[.]googleapis[.]com\//u.test(url)),external.join(', '));
  console.log('PASS: built Android web entry uses a durable exact pairing namespace, retains standalone/legacy and forgotten records, rejects late A updates, and sends/acks only the matching PC’s offline records.');
 } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
