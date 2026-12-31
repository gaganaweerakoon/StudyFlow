// Real composer and local persisted workspace. No provider is allowed to run.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const fixture = process.env.PIP_SCOPE_URL || 'http://127.0.0.1:4882/tests/pip/scope-fixture.html';
const baseline = process.env.STALE_SCOPE_BASELINE === '1';
const commands = ['/tasks', '/due', '/agenda'];
const historyKey = 'studyflow.assistant.conversations.v1.scope-acceptance';
const maths = 'සංයුක්ත ගණිතය';
const localCanaries = /Maths Integration|Physics Mechanics|Physics Kinematics|Maths Overdue/u;
const btn = (p,n) => p.getByRole('button',{name:n,exact:true});
const box = p => p.getByRole('textbox',{name:'Message Pip'});
const chips = p => p.getByLabel('Included workspace mentions and channels', {exact:true});
const unavailable = p => chips(p).getByText('Remembered scope unavailable',{exact:true});
const skipped = p => chips(p).getByText('Scope skipped for this message',{exact:true});
const articles = p => p.locator('article');
const readHistory = p => p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),historyKey);
const workspace = p => p.evaluate(()=>JSON.parse(localStorage.getItem('scope_disposable')));
const counts = p => p.evaluate(()=>window.scopeFixtureWrites());
async function openContext(p){
  const trigger = btn(p,'Context and privacy controls');
  if(await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
}
async function until(get,test,label){
  for(let i=0;i<140;i++){
    const value=await get();
    if(test(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out: '+label);
}
async function mount(browser,test){
  const context=await browser.newContext({timezoneId:'UTC',locale:'en-US',viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const requests=[];
  await context.addInitScript(key=>{
    const writes={workspace:0,history:0},old=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(this===localStorage&&k===key)writes.history++;
      if(this===localStorage&&k==='scope_disposable')writes.workspace++;
      return old.call(this,k,v);
    };
    window.scopeFixtureWrites=()=>({...writes});
  },historyKey);
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==new URL(fixture).origin)return route.abort();
    if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
    if(url.pathname.startsWith('/api/')){requests.push(url.pathname); return route.abort();}
    return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(new Date('2028-02-29T10:00:00Z'));
  await p.goto(fixture);
  await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
  try{await test(p,requests); assert.deepEqual(requests,[]);}
  finally{await context.close();}
}
async function send(p,text){
  const before=await articles(p).count();
  if(text!==undefined)await box(p).fill(text);
  await btn(p,'Send message').click();
  await until(()=>articles(p).count(),count=>count===before+2,'local reply: '+text);
  assert.equal(await box(p).inputValue(),'');
  return articles(p).last().innerText();
}
async function archive(p){
  await p.evaluate(()=>window.__scopeFixture.setPhysicsArchived(true));
  await until(()=>workspace(p),s=>s?.subjects.some(subject=>subject.id==='sub-phys'&&subject.archived),'actual archive persisted');
}
async function seed(p,older=true){
  if(older)assert.match(await send(p,'/tasks @{sub-cmaths}'),/Maths Integration Sheet/u);
  assert.match(await send(p,'/tasks @Physics'),/Physics Kinematics Set/u);
  return until(async()=>(await readHistory(p)).find(chat=>chat.messages.some(row=>row.turnContext?.scope?.subjectId==='sub-phys')),
    Boolean,'persisted Physics scope');
}
async function dismissSyllabus(p,command){
  await box(p).fill(command+' #syllabus');
  await box(p).press('Escape'); // Existing picker may overlap the request-context controls.
  await openContext(p);
  await btn(p,'Remove #syllabus from this request').click();
  assert.equal((await box(p).inputValue()).trim(),command);
}
async function toggleWorkspace(p,enabled){
  await btn(p,'Chat options').click();
  const toggle=btn(p,'Workspace access');
  if((await toggle.getAttribute('aria-pressed'))!==String(enabled))await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'),String(enabled));
  await p.keyboard.press('Escape');
}
async function blocked(p,requests,text){
  if(text!==undefined)await box(p).fill(text);
  const literal=await box(p).inputValue();
  await openContext(p);
  await unavailable(p).waitFor();
  assert.equal(await p.locator('.pip-context-details summary').filter({hasText:/Inline context preview/u}).count(),0);
  assert.doesNotMatch(await chips(p).innerText(),new RegExp(maths+'|භෞතික විද්‍යාව','u'));
  const before={history:await readHistory(p),workspace:await workspace(p),counts:await counts(p),messages:await articles(p).allTextContents(),requests:requests.length};
  await btn(p,'Send message').click();
  const notice=p.locator('.pip-notice').filter({hasText:/conversation scope is no longer available/u});
  await notice.waitFor();
  assert.doesNotMatch(await notice.innerText(),localCanaries);
  assert.equal(await box(p).inputValue(),literal);
  assert.deepEqual({history:await readHistory(p),workspace:await workspace(p),counts:await counts(p),messages:await articles(p).allTextContents(),requests:requests.length},before);
}
async function reopen(p){
  await p.reload();
  await box(p).waitFor();
  const threads=p.locator('.pip-history-list button.pip-history-thread');
  if(!await threads.count())await btn(p,'Toggle chat history').click();
  await threads.filter({hasText:'turn'}).click();
}
async function main() {
  assert.match(fixture,/^http:\/\/127[.]0[.]0[.]1:\d+\/tests\/pip\/scope-fixture[.]html$/u);
  const browser=await chromium.launch({args:['--no-sandbox']});
  try{
    if(baseline){
      for(const older of [true,false])await mount(browser,async p=>{
        await seed(p,older);
        await archive(p);
        for(const command of commands){
          const reply=await send(p,command);
          assert.match(reply,/Maths Integration/u);
          if(older)assert.doesNotMatch(reply,/Physics Mechanics|Physics Kinematics/u);
          else assert.match(reply,/Physics Mechanics|Physics Kinematics/u);
        }
        console.log('RED: each of /tasks, /due and /agenda silently '+(older?'resurrected older Maths':'expanded to all and included archived Physics')+'.');
      });
      return;
    }
    await mount(browser,async(p,requests)=>{
      await seed(p);
      await toggleWorkspace(p,false);
      const validOff=await send(p,'/tasks');
      assert.match(validOff,/Maths Integration Sheet[\s\S]*Physics Kinematics Set|Physics Kinematics Set[\s\S]*Maths Integration Sheet/u);
      await toggleWorkspace(p,true);
      await dismissSyllabus(p,'/tasks');
      const validDismissed=await send(p);
      assert.match(validDismissed,/Maths Integration Sheet[\s\S]*Physics Kinematics Set|Physics Kinematics Set[\s\S]*Maths Integration Sheet/u);
      await archive(p);
      assert.equal(await unavailable(p).count(),0,'empty composer keeps its prior ordinary policy');
      await box(p).fill('General tutor text that is not a slash read');
      assert.equal(await unavailable(p).count(),0,'ordinary drafts untouched');
      for(const draft of ['/explain something','/plan something','/syllabus']) {
        await box(p).fill(draft);
        assert.equal(await unavailable(p).count(),0,'other slash drafts untouched');
      }
      for(const command of commands)await blocked(p,requests,command);
      // This unrelated read is allowed and still records its old inherited
      // fallback. That inferred row cannot authorize a future subject switch.
      await send(p,'/syllabus');
      const ordinary=await until(async()=>(await readHistory(p)).flatMap(chat=>chat.messages)
        .find(row=>row.commandInput==='/syllabus'),Boolean,'allowed bare syllabus was recorded');
      assert.equal(ordinary.turnContext.scope.subjectId,'sub-cmaths');
      for(const command of commands)await blocked(p,requests,command);
      await toggleWorkspace(p,false);
      for(const command of commands)await blocked(p,requests,command);
      await toggleWorkspace(p,true);
      for(const command of commands){
        await dismissSyllabus(p,command);
        await blocked(p,requests);
      }
      await reopen(p);
      for(const command of commands)await blocked(p,requests,command);
      await btn(p,'Skip conversation scope for this message').click();
      await skipped(p).waitFor();
      assert.doesNotMatch(await chips(p).innerText(), /සංයුක්ත ගණිතය|භෞතික විද්‍යාව/u);
      assert.doesNotMatch(await chips(p).locator('[title]').first().getAttribute('title')??'', /සංයුක්ත ගණිතය|භෞතික විද්‍යාව/u);
      assert.match(await send(p),/Maths Integration Drill/u);
      await blocked(p,requests,'/due'); // Skip was transient and did not re-pin.
      await btn(p,'Clear conversation scope').click();
      assert.equal(await unavailable(p).count(),0);
      assert.match(await send(p),/Maths Integration Sheet/u);
      await reopen(p);
      assert.match(await send(p,'/due'),/Maths Integration Sheet/u);
      console.log('PASS prior decoy cannot reappear even after bare syllabus records its old fallback; valid vs stale Workspace-off/dismissed, cold stale, explicit Skip once and durable Clear remain separate.');
    });
    await mount(browser,async(p,requests)=>{
      await seed(p,false);
      await archive(p);
      for(const command of commands)await blocked(p,requests,command);
      const explicit=await send(p,'/tasks @{sub-cmaths}');
      assert.match(explicit,/Maths Integration Sheet/u);
      assert.doesNotMatch(explicit,/Physics Kinematics/u);
      assert.doesNotMatch(await send(p,'/agenda'),/Physics Mechanics/u);
      await p.evaluate(()=>window.__scopeFixture.setPhysicsArchived(false));
      await until(()=>workspace(p),state=>state.subjects.some(s=>s.id==='sub-phys'&&!s.archived),'Physics made current again');
      assert.match(await send(p,'/tasks @Physics'),/Physics Kinematics Set/u);
      await archive(p);
      await blocked(p,requests,'/agenda');
      await send(p,'/syllabus @{sub-cmaths}');
      const afterExplicit=await send(p,'/due');
      assert.match(afterExplicit,/Maths Integration Sheet/u);
      assert.doesNotMatch(afterExplicit,/Physics Kinematics/u);
      await btn(p,'New chat').click();
      assert.match(await send(p,'/due'),/Maths Integration Sheet/u);
      assert.equal(await unavailable(p).count(),0);
      console.log('PASS stale-only chat never expands; explicit current subject and explicit syllabus re-pin, fresh chat unaffected; no provider or workspace writes on rejection.');
    });
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
