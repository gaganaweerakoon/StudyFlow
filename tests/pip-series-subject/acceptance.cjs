// Mounted actual Pip and Planner, real disposable IndexedDB, isolated provider responses.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.PIP_SERIES_ORIGIN||'http://127.0.0.1:4562';
const TARGET='legacy-series-12-2028-02-29', MATHS='qa-series-maths', PHYS='qa-series-physics';
const prompt='Change the subject of the entire recurring Physics series "Synthetic weekly revision" to Maths.';
const literal='Synthetic weekly revision';
const args={ id:TARGET,scope:'series',subjectId:MATHS };
const action=(fields=args)=>({type:'action',action:'update_event',arguments:fields});
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const last=p=>p.getByLabel('Pip',{exact:true}).last();
const review=p=>last(p).getByRole('region',{name:'Review and approve proposed changes',exact:true});
const visibleSeries=p=>p.getByRole('region',{name:'Selected session details',exact:true});
const state=p=>p.getByTestId('series-state').textContent().then(JSON.parse);
const ndjson=events=>({contentType:'application/x-ndjson',body:[...events,{type:'done'}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('studyflow-browser-workspaces',1);
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result;
    const tx=db.transaction('account-workspaces','readonly');
    const row=tx.objectStore('account-workspaces').get('synthetic-pip-recurring-subject');
    tx.oncomplete=()=>{db.close();resolve(row.result);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
const archive=row=>row?.data.legacyArchive;
const exact=row=>archive(row)?.recurring_events.find(x=>x.id===12);
async function submit(p,words=prompt){
  await p.getByRole('textbox',{name:'Message Pip'}).fill(words);
  await btn(p,'Send message').click();
}

async function readiness(p){
  await btn(p,'Fixture Pip').click();
  await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
  await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
}
const notice=(p,text)=>p.locator('.pip-notice').getByText(text,{exact:false});
const approve=p=>btn(review(p),'Approve Selected (1)');
const receipt=p=>last(p).getByText('Changed the recurring series “'+literal+'” from Physics to Maths.',{exact:true}).first();
const unchanged=(before,after)=>assert.deepEqual(after.data,before.data);
async function noSuccess(p,text){
  await last(p).getByText(text,{exact:false}).first().waitFor();
  assert.equal(await receipt(p).count(),0);
  assert.equal(await btn(last(p),'Open Planner').count(),0);
  assert.doesNotMatch(await last(p).innerText(),/Unverified fixture claim/);
}

async function harness(root){
  const profile=await fs.mkdtemp(path.join(root,'profile-'));
  let context;
  let actions=[action()];
  const normal=[],intents=[],faults=[],allCalls=[];
  let hold;
  const launch=async()=>{
    context=await chromium.launchPersistentContext(profile,{args:['--no-sandbox'],timezoneId:'UTC',
      viewport:{width:1440,height:950},serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
      if(!url.pathname.startsWith('/api/'))return route.fallback();
      if(url.pathname!=='/api/study-assistant/chat'){faults.push(url.pathname);return route.abort();}
      const req=route.request().postDataJSON();
      allCalls.push(req);
      if(req.prompt.startsWith('Generate 2 or 3 concise') || req.prompt.startsWith('Write a crisp 3 to 6 word title'))
        return route.fulfill(ndjson([{type:'text',text:'[]'}]));
      if(req.studyGeneration==='turn_intent'){
        assert.equal(req.workspaceActions,false);
        assert.deepEqual(req.allowedTools,[]);
        intents.push(req);
        return route.fulfill(ndjson([{type:'text',text:JSON.stringify({
          routingText:req.prompt,explicitWrite:true,tool:'update_event',detailed:false,reminder:'none',
        })}]));
      }
      normal.push(req);
      if(hold){
        const waiting=hold;
        hold=undefined;
        waiting.pending.resolve();
        await waiting.release.promise;
        return route.fulfill(ndjson(waiting.events));
      }
      return route.fulfill(ndjson([{type:'text',text:'Unverified fixture claim'},...actions]));
    });
    const p=await context.newPage();
    p.setDefaultTimeout(12000);
    await p.clock.setFixedTime(new Date('2028-02-29T08:30:00Z'));
    await p.goto(origin+'/tests/pip-series-subject/fixture.html');
    await p.getByTestId('series-state').waitFor({state:'attached'});
    return p;
  };
  return {launch,normal,intents,faults,allCalls,setActions:value=>{actions=value;},
    holdNext:events=>hold={pending:Promise.withResolvers(),release:Promise.withResolvers(),events},
    async close(){await context?.close();context=undefined;}};
}

async function checkPositive(root){
  const h=await harness(root);
  try {
    let p=await h.launch();
    await readiness(p);
    const before=await disk(p), beforeProjection=await state(p);
    assert.equal(exact(before).studyflowSubjectId,PHYS);
    // Any generic welcome suggestions predate this action and are not a proposal.
    await p.waitForTimeout(250);
    const firstSeriesCall=h.allCalls.length;
    await submit(p);
    await review(p).getByText(/Synthetic weekly revision.*Physics → Maths/).waitFor();
    unchanged(before,await disk(p));
    await btn(review(p),'Cancel').click();
    await last(p).getByText(/Cancelled.*no changes were made/).waitFor();
    unchanged(before,await disk(p));
    await p.waitForTimeout(300);
    assert.deepEqual(h.allCalls.slice(firstSeriesCall).map(r=>r.prompt),
      ['Propose the provided recurring-series subject change for StudyFlow.'],
      'a first-turn series review sends one scoped request and no auxiliary chat title request');

    for(const actions of [
      [action({...args,id:'legacy-series-18-2028-02-29'})],
      [action({...args,subjectId:'qa-series-other'})],
      [action({...args,blockType:'free'})],
      [action({...args,title:'Unapproved rename'})],
      [action({...args,startHour:11})],
      [action({...args,scope:'occurrence'})],
      [action(),action()], [],
    ]) {
      h.setActions(actions);
      await submit(p);
      await noSuccess(p,'No series was changed.');
      assert.equal(await review(p).count(),0);
      unchanged(before,await disk(p));
    }
    h.setActions([action({...args,blockType:'free'})]);
    await submit(p,'Change the entire recurring series "Synthetic weekly revision" into a free block.');
    await last(p).getByText(/No change was saved/).first().waitFor();
    assert.equal(await review(p).count(),0);
    unchanged(before,await disk(p));
    assert.equal(h.intents.length,1,'unsupported field stays outside local exact grammar');

    h.setActions([action()]);
    await p.evaluate(()=>sessionStorage.setItem('qa-series-writer-fault','hold'));
    await submit(p);
    await review(p).getByText(/Synthetic weekly revision.*Physics → Maths/).waitFor();
    await approve(p).click();
    await p.waitForFunction(()=>sessionStorage.getItem('qa-series-writer-held')==='yes');
    assert.equal(await receipt(p).count(),0);
    assert.equal(await btn(last(p),'Open Planner').count(),0);
    unchanged(before,await disk(p));
    await p.evaluate(()=>{
      sessionStorage.removeItem('qa-series-writer-fault');
      document.dispatchEvent(new Event('qa-release-series-writer'));
    });
    await receipt(p).waitFor().catch(async err=>{
      console.error('Expected verified series receipt',await last(p).allTextContents(),await p.locator('.pip-notice').allTextContents(),exact(await disk(p)));
      throw err;
    });
    const written=await disk(p);
    assert.deepEqual(exact(written),{...exact(before),studyflowSubjectId:MATHS});
    assert.equal(written.revision>before.revision,true);
    assert.deepEqual(archive(written).recurring_events.find(x=>x.id===18),archive(before).recurring_events.find(x=>x.id===18));
    assert.deepEqual(archive(written).recurrence_exceptions,archive(before).recurrence_exceptions);
    assert.deepEqual(archive(written).recurrence_overrides,archive(before).recurrence_overrides);
    assert.deepEqual(written.data.sessions,before.data.sessions);
    assert.deepEqual(written.data.focusHistory,before.data.focusHistory);
    await btn(last(p),'Open Planner').click();
    await visibleSeries(p).getByText('MATHS · Maths',{exact:true}).first().waitFor();
    const newProjection=await state(p);
    assert.deepEqual(newProjection.sessions.find(x=>x.id===TARGET),
      {...beforeProjection.sessions.find(x=>x.id===TARGET),subjectId:MATHS});
    assert.equal(newProjection.sessions.some(x=>x.id==='legacy-series-12-2028-03-07'),false);
    assert.ok(newProjection.sessions.some(x=>x.id==='legacy-series-12-2028-03-10' && x.date==='2028-03-11' && x.startHour===17));

    for(const req of h.normal.filter(r=>r.prompt==='Propose the provided recurring-series subject change for StudyFlow.')){
      assert.deepEqual(req.allowedTools,['update_event']);
      assert.deepEqual(req.history,[]);
      assert.equal(req.workspaceActions,true);
      assert.deepEqual(JSON.parse(req.context),args);
      assert.equal(req.documents,undefined);
      assert.equal(req.image,undefined);
      assert.doesNotMatch(JSON.stringify(req),/qa-series-other|legacy-series-18|Saved individual adjustment/);
    }
    await h.close();
    p=await h.launch();
    assert.deepEqual(archive(await disk(p)),archive(written));
    await btn(p,'Inspect target in Planner').click();
    await visibleSeries(p).getByText('MATHS · Maths',{exact:true}).first().waitFor();
    await readiness(p);
    const n=h.normal.length;
    await submit(p,'Change the subject of the entire recurring Maths series "Synthetic weekly revision" to Maths.');
    await notice(p,'Nothing changed.').waitFor();
    assert.equal(h.normal.length,n);
    assert.equal(await review(p).count(),0);
    assert.deepEqual(archive(await disk(p)),archive(written));
    assert.deepEqual(h.faults,[]);
    assert.ok(!h.allCalls.some(r=>r.prompt.startsWith('Write a crisp 3 to 6 word title') && r.prompt.includes(literal)));
  } finally {await h.close();}
  console.log('PASS actual Pip + Planner: exact reviewed series subject only; cancel and malformed proposals unchanged; success after held storage and exact cold reopen.');
}

async function checkStale(root){
  const h=await harness(root);
  try{
    const p=await h.launch();
    await readiness(p);
    const before=await disk(p);
    await submit(p);
    await review(p).waitFor();
    await btn(p,'Archive target subject').click();
    await approve(p).click();
    await noSuccess(p,'The reviewed series, subject, or workspace changed.');
    assert.deepEqual(archive(await disk(p)),archive(before));
  } finally {await h.close();}
  const manual=await harness(root);
  try{
    const p=await manual.launch();
    await readiness(p);
    await submit(p);
    await review(p).waitFor();
    await btn(p,'Inspect target in Planner').click();
    await btn(visibleSeries(p),'Edit').click();
    const dialog=p.getByRole('dialog',{name:'Edit Scheduled Block',exact:true});
    await dialog.locator('select[name="scope"]').selectOption('series');
    await dialog.getByLabel('Title',{exact:true}).fill('Manual template edit while review remains open');
    await btn(dialog,'Save Changes').click();
    await visibleSeries(p).getByRole('heading',{name:'Manual template edit while review remains open'}).waitFor();
    await btn(p,'Fixture Pip').click();
    await review(p).waitFor();
    await approve(p).click();
    await noSuccess(p,'The reviewed series, subject, or workspace changed.');
    const current=await disk(p);
    assert.equal(exact(current).title,'Manual template edit while review remains open');
    assert.equal(exact(current).studyflowSubjectId,PHYS);
  } finally {await manual.close();}
  console.log('PASS stale approval after live target subject archive or exact manual series edit has no effect.');
}

async function checkUnverified(root){
  for(const fault of ['throw','no-write','read-fail']){
    const h=await harness(root);
    try{
      let p=await h.launch();
      await readiness(p);
      const before=await disk(p);
      await p.evaluate(fault=>sessionStorage.setItem('qa-series-writer-fault',fault),fault);
      await submit(p);
      await review(p).waitFor();
      await approve(p).click();
      await noSuccess(p,'Pip could not verify that the series subject was saved.');
      assert.equal(await last(p).getByRole('button',{name:/retry saving/i}).count(),0);
      const expected=fault==='read-fail'?MATHS:PHYS;
      assert.equal(exact(await disk(p)).studyflowSubjectId,expected);
      await h.close();
      p=await h.launch();
      assert.equal(exact(await disk(p)).studyflowSubjectId,expected);
      await btn(p,'Inspect target in Planner').click();
      await visibleSeries(p).getByText(fault==='read-fail'?'MATHS · Maths':'PHYSICS · Physics',{exact:true}).first().waitFor();
      assert.equal(archive(await disk(p)).recurring_events.find(x=>x.id===18).studyflowSubjectId,
        archive(before).recurring_events.find(x=>x.id===18).studyflowSubjectId);
    } finally {await h.close();}
  }
  console.log('PASS no success/retry for thrown save, fulfilled-but-no-write, or committed save with lost readback; checked by cold reopen.');
}

async function checkRevokedWeb(root){
  const h=await harness(root);
  try{
    const p=await h.launch();
    await readiness(p);
    const before=await disk(p);
    const gate=h.holdNext([{type:'error',status:503,message:'Synthetic temporarily unavailable',retryAfter:'1'}]);
    try {
      await submit(p);
      await Promise.race([gate.pending.promise,p.waitForTimeout(5000).then(()=>{throw new Error('No held series proposal');})]);
      const toggle=btn(p,'Toggle series Workspace');
      await toggle.click();
      await toggle.click();
    } finally {gate.release.resolve();}
    await p.getByText('Synthetic temporarily unavailable',{exact:false}).first().waitFor();
    await p.waitForTimeout(1400); // surpass the exact existing 503 retry window
    assert.equal(h.normal.length,1,'this scoped turn must never dispatch a second proposal');
    assert.deepEqual(JSON.parse(h.normal[0].context),args);
    assert.equal(await review(p).count(),0);
    unchanged(before,await disk(p));
    assert.ok(!h.allCalls.some(r=>r.prompt.startsWith('Write a crisp 3 to 6 word title') && r.prompt.includes(literal)));
  } finally {await h.close();}
  console.log('PASS mounted held 503: toggling Workspace off and back on admits no retry or title call, review, or series mutation.');
}

async function checkSites(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({args:['--no-sandbox']});
  const reached=Promise.withResolvers(),release=Promise.withResolvers();
  let loads=0;
  const unexpected=[];
  try{
    const context=await browser.newContext({timezoneId:'UTC',viewport:{width:1440,height:950},serviceWorkers:'block'});
    const p=await context.newPage();
    p.setDefaultTimeout(12000);
    await p.clock.setFixedTime(new Date('2028-02-29T08:30:00Z'));
    await p.addInitScript(()=>{window.qaDirectSeriesCalls=[];});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin){if(/googleapis.*generative|generativelanguage/.test(url.href)) unexpected.push(url.origin);return route.abort();}
      if(url.pathname==='/server/studyAssistantProviders.ts'){
        loads++;
        reached.resolve();
        await release.promise;
        return route.fulfill({contentType:'text/javascript',body:`
          export async function* streamProvider(request) {
            window.qaDirectSeriesCalls.push(request);
            yield {type:'action',action:'update_event',arguments:JSON.parse(request.context)};
            yield {type:'done'};
          }
        `});
      }
      if(url.pathname.startsWith('/api/')){unexpected.push(url.pathname);return route.abort();}
      return route.fallback();
    });
    await p.goto(origin+'/tests/pip-series-subject/fixture.html');
    await p.getByTestId('series-state').waitFor({state:'attached'});
    // The actual composer remains mounted via the fixture without starting
    // unrelated Welcome suggestions on the dashboard route.
    await btn(p,'Configure synthetic transport').click();
    await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
    const before=await disk(p);
    await submit(p);
    await Promise.race([reached.promise,p.waitForTimeout(5000).then(()=>{throw new Error('Actual Sites lazy provider was not requested');})]);
    const toggle=btn(p,'Toggle series Workspace');
    await toggle.click();
    await toggle.click();
    release.resolve();
    await p.getByText(/No series was changed.*reviewed series, subject, or workspace changed/).first().waitFor();
    assert.equal(loads,1);
    assert.deepEqual(await p.evaluate(()=>window.qaDirectSeriesCalls),[]);
    assert.equal(await review(p).count(),0);
    unchanged(before,await disk(p));

    await submit(p);
    await review(p).waitFor();
    const requests=await p.evaluate(()=>window.qaDirectSeriesCalls);
    assert.equal(requests.length,1,'fresh authorized send can work; no secondary title call');
    assert.equal(requests[0].prompt,'Propose the provided recurring-series subject change for StudyFlow.');
    assert.deepEqual(JSON.parse(requests[0].context),args);
    assert.deepEqual(requests[0].history,[]);
    assert.doesNotMatch(JSON.stringify(requests[0]),/Synthetic weekly revision|Physics|Maths|Saved individual adjustment/);
    await btn(review(p),'Cancel').click();
    unchanged(before,await disk(p));
    assert.deepEqual(unexpected,[]);
  } finally {release.resolve();await browser.close();}
  console.log('PASS actual mounted Sites composer: held lazy provider honors irrevocable scope off/on; zero first dispatch, one fresh authorized exact IDs-only dispatch, no title call.');
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-pip-series-'));
  try {await checkPositive(root);await checkStale(root);await checkUnverified(root);await checkRevokedWeb(root);}
  finally {await fs.rm(root,{recursive:true,force:true});}
}
if(require.main===module)(process.env.PIP_SERIES_SITES==='1'?checkSites():main()).catch(e=>{console.error(e);process.exitCode=1;});
