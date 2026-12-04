const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.WEAK_PRACTICE_ORIGIN || 'http://127.0.0.1:4893';
const red = process.env.PRACTICE_LINK_BASELINE === '1';
const quiz = 'Synthetic Chemistry assessment';
const otherQuiz = 'Chemistry OTHER_CHAPTER canary';
const launch = page => page.getByRole('button',{name:'Open Pip chat',exact:true});
const box = page => page.getByRole('textbox',{name:'Message Pip'});
const btn = (host,name) => host.getByRole('button',{name,exact:true});
const preview = page => page.locator('main > section');
const visible = (page,text) => preview(page).getByText(text,{exact:true});
const state = p => p.getByTestId('practice-link-state').textContent().then(JSON.parse);
const notice = 'Finish or exit this test before opening another.';
const disk = p => p.evaluate(()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('studyflow-browser-workspaces');
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
    const db=req.result, tx=db.transaction('account-workspaces'),
      row=tx.objectStore('account-workspaces').get('synthetic-weak-practice');
    tx.oncomplete=()=>{db.close();resolve(row.result.data.quizzes);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function until(read,check,note){
  for(let i=0;i<130;i++){
    const value=await read(); if(check(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Expected '+note);
}
async function mounted(browser,kind,test){
  const ctx=await browser.newContext({timezoneId:'UTC',viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const pending=Promise.withResolvers(), release=Promise.withResolvers();
  const calls=[];
  await ctx.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==='/api/study-assistant/status')
      return route.fulfill({json:{geminiConfigured:kind==='grading'}});
    if(!u.pathname.startsWith('/api/'))return route.fallback();
    const payload=req.postDataJSON();
    calls.push({path:u.pathname,purpose:payload?.studyGeneration});
    if(u.pathname!=='/api/study-assistant/chat'||payload?.studyGeneration!=='grading')return route.abort();
    pending.resolve(payload);
    await release.promise;
    return route.fulfill({contentType:'application/x-ndjson',
      body:JSON.stringify({type:'text',text:JSON.stringify({items:[{id:'matter',correct:true,feedback:'Fixture rubric accepted.'}]})})+
        '\n'+JSON.stringify({type:'done'})+'\n'});
  });
  const p=await ctx.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.install({time:new Date('2028-03-01T12:00:00Z')});
  await p.goto(origin+'/tests/weak-practice/fixture.html?floating-attempt='+kind);
  await p.getByTestId('practice-local').waitFor({state:'attached'});
  await btn(p,'Fixture Practice Tests').click();
  await p.clock.pauseAt(new Date('2028-03-01T12:01:30Z'));
  await launch(p).waitFor();
  try{await test(p,{pending,release,calls});}
  finally{release.resolve();await ctx.close();}
}
async function find(p,title,id){
  if(await launch(p).count())await launch(p).click();
  const panel=p.locator('.pip-panel-anchor');
  await box(p).fill('/find '+title);
  await btn(panel,'Send message').click();
  const link=panel.getByRole('article',{name:'Pip',exact:true}).last().getByRole('link',{name:title,exact:true});
  await link.waitFor();
  const href=new URL(await link.getAttribute('href'),origin);
  const [path,query]=href.hash.split('?');
  assert.equal(path,'#practice');
  assert.equal(new URLSearchParams(query).get('item'),id);
  return link;
}
async function follow(p,title,id){
  await (await find(p,title,id)).click();
  await launch(p).waitFor();
  await until(()=>state(p),value=>value.route==='practice'&&value.queued===null,'exact link consumed with no pending route');
}
async function attempt(p,title,page,answers,clock){
  await visible(p,title).waitFor();
  await visible(p,page).waitFor();
  await visible(p,answers).waitFor();
  await visible(p,clock).waitFor();
}
async function firstChoice(p,button){
  await btn(preview(p),button).click();
}
async function twoAnswers(p){
  await firstChoice(p,'A Co');
  await btn(preview(p),'Next Question').click();
  await firstChoice(p,'A Cu');
  await firstChoice(p,'B Fe');
}
async function normal(browser){
  await mounted(browser,'normal',async(p,{calls})=>{
    const before=await disk(p);
    await follow(p,quiz,'chem-target');
    await attempt(p,quiz,'Question 1 of 2','0/2 answered','10:00');
    await twoAnswers(p);
    await p.clock.runFor(249000);
    await attempt(p,quiz,'Question 2 of 2','2/2 answered','05:51');
    if(red){
      await follow(p,quiz,'chem-target');
      await attempt(p,quiz,'Question 1 of 2','0/2 answered','10:00');
      assert.deepEqual(await disk(p),before);
      await twoAnswers(p);
      await p.clock.runFor(249000);
      await follow(p,otherQuiz,'chem-other');
      await attempt(p,otherQuiz,'Question 1 of 1','0/1 answered','10:00');
      console.log('RED: real Floating Pip /find same link wipes Q2, both answers and 05:51; other link replaces it with a different quiz.');
      assert.deepEqual(calls,[]);
      return;
    }

    const originalHeader = await btn(preview(p),'Exit practice test').elementHandle();
    await follow(p,quiz,'chem-target');
    await attempt(p,quiz,'Question 2 of 2','2/2 answered','05:51');
    assert.equal(await p.getByText(notice,{exact:true}).count(),0,'self link is a silent no-op');
    await follow(p,otherQuiz,'chem-other');
    await p.getByText(notice,{exact:true}).waitFor();
    await attempt(p,quiz,'Question 2 of 2','2/2 answered','05:51');
    assert.equal(await originalHeader.evaluate(element=>element.isConnected),true,'same mounted practice view');
    await p.clock.runFor(1000);
    await attempt(p,quiz,'Question 2 of 2','2/2 answered','05:50');
    assert.deepEqual(await disk(p),before,'no attempts or grades stored by navigation');

    await btn(preview(p),'Submit Test').click();
    await btn(p,'Confirm & Submit').click();
    await visible(p,'(2/2 marks)').waitFor();
    const persisted = await until(()=>disk(p),rows=>rows.find(row=>row.id==='chem-target')?.attempts?.length===1,
      'actual objective results stored');
    const graded=persisted.find(row=>row.id==='chem-target').attempts[0];
    assert.deepEqual(graded.review.answers,{cobalt:'Co',matter:'Cu\nFe'});
    await follow(p,quiz,'chem-target');
    await attempt(p,quiz,'Question 1 of 2','0/2 answered','10:00');
    assert.deepEqual(await disk(p),persisted,'submitted link permits retake without deleting results');
    await btn(preview(p),'Exit practice test').click();
    await btn(preview(p).getByRole('group',{name:'Browse layout',exact:true}),'All').click();
    const card=preview(p).getByRole('article').filter({hasText:quiz});
    await btn(card,'1').click();
    await btn(card,'Review').click();
    await visible(p,'(2/2 marks)').waitFor();
    await follow(p,otherQuiz,'chem-other');
    await attempt(p,otherQuiz,'Question 1 of 1','0/1 answered','10:00');
    assert.deepEqual(await disk(p),persisted,'reviewed history also allows opening another without editing saved results');
    assert.deepEqual(calls,[]);
    console.log('PASS actual idle/self/different/submitted/history Floating Pip links preserve active question, both exact answers, advancing timer, single consumption and saved score; no model.');
  });
}
async function timerOnly(browser){
  await mounted(browser,'normal',async(p,{calls})=>{
    await follow(p,quiz,'chem-target');
    await p.clock.runFor(21000);
    await attempt(p,quiz,'Question 1 of 2','0/2 answered','09:39');
    await follow(p,quiz,'chem-target');
    await follow(p,otherQuiz,'chem-other');
    await attempt(p,quiz,'Question 1 of 2','0/2 answered','09:39');
    await p.getByText(notice,{exact:true}).waitFor();
    await btn(preview(p),'Exit practice test').click();
    await preview(p).getByRole('heading',{name:'Practice Tests',exact:true}).waitFor();
    await p.clock.runFor(3000);
    assert.equal(await btn(preview(p),'Exit practice test').count(),0,'declined link does not start after exiting');
    assert.equal((await state(p)).queued,null);
    await follow(p,otherQuiz,'chem-other');
    await attempt(p,otherQuiz,'Question 1 of 1','0/1 answered','10:00');
    assert.deepEqual(calls,[]);
    console.log('PASS timer-only attempt is guarded and explicit exit stays idle until a fresh actual Floating Pip link.');
  });
}
async function grading(browser){
  await mounted(browser,'grading',async(p,{pending,release,calls})=>{
    await follow(p,quiz,'chem-target');
    await firstChoice(p,'A Co');
    await btn(preview(p),'Next Question').click();
    await p.getByLabel('Type your concise answer',{exact:true}).fill('Fe');
    await p.clock.runFor(21000);
    // Keep the real Floating Pip result available. The submit dialog is above
    // it visually, so exercise the existing link by keyboard during grading.
    const laterLink=await find(p,otherQuiz,'chem-other');
    await btn(preview(p),'Submit Test').click();
    await btn(p,'Confirm & Submit').click();
    await btn(p,'Grading…').waitFor();
    const request=await pending.promise;
    assert.equal(request.studyGeneration,'grading');
    await laterLink.press('Enter');
    await launch(p).waitFor();
    await until(()=>state(p),v=>v.queued===null,'link consumed while approval stays pending');
    await btn(p,'Grading…').waitFor();
    await attempt(p,quiz,'Question 2 of 2','2/2 answered','09:39');
    assert.equal(await p.getByLabel('Type your concise answer',{exact:true}).inputValue(),'Fe');
    release.resolve();
    await visible(p,'(2/2 marks)').waitFor();
    const saved=await until(()=>disk(p),rows=>rows.find(q=>q.id==='chem-target')?.attempts?.length===1,'original grading persisted once');
    assert.deepEqual(saved.find(q=>q.id==='chem-target').attempts[0].review.answers,{cobalt:'Co',matter:'Fe'});
    assert.ok(!saved.find(q=>q.id==='chem-other').attempts?.length);
    assert.deepEqual(calls,[{path:'/api/study-assistant/chat',purpose:'grading'}]);
    console.log('PASS held existing synthetic grading completes the original answers exactly once despite a different Floating Pip link.');
  });
}
async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({args:['--no-sandbox']});
  try{
    await normal(br);
    if(!red){await timerOnly(br);await grading(br);}
  }finally{await br.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
