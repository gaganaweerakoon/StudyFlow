const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');

const origin = process.env.OBJECTIVE_QUIZ_ORIGIN || 'http://127.0.0.1:4581';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const title = 'Synthetic objective chemistry';
const valid = [
  {type:'mcq',prompt:'Which is cobalt?',options:['Co','CO','Cu','Cr'],answer:'Co',explanation:'Cobalt is Co.'},
  {type:'multi',prompt:'Select the elements.',options:['CO','O₂','Co','NaCl'],answer:'Co\nO₂',
    explanation:'Co and O₂ are forms of elements.'},
];
const invalid = [valid[0],{...valid[1], answer:'Co\nUnknown choice'}];
const ndjson = (route,events) => route.fulfill({ contentType:'application/x-ndjson',
  body:[...events,{type:'done'}].map(event=>JSON.stringify(event)).join('\n')+'\n' });
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const state=async p=>JSON.parse(await p.getByTestId('quiz-state').textContent());
const disk=async p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const dbReq=indexedDB.open('studyflow-browser-workspaces');
  dbReq.onerror=()=>reject(dbReq.error);
  dbReq.onsuccess=()=>{
    const db=dbReq.result;
    const req=db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-objective-quiz');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{ db.close();resolve(req.result?.data?.quizzes); };
  };
}));
async function saved(p,predicate){
  for(let i=0;i<50;i++){
    const quizzes=await disk(p);
    if(predicate(quizzes))return quizzes;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.fail('Expected exact quiz state in disposable IndexedDB');
}

async function launch(profile, transport){
  const context=await chromium.launchPersistentContext(profile,{args:['--no-sandbox'],timezoneId:'UTC',
    locale:'en-US', viewport:{width:1200,height:960},serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
    if(u.pathname==='/api/study-assistant/chat'){
      const req=route.request().postDataJSON();
      if(req.studyGeneration==='turn_intent')return ndjson(route,[{type:'text',text:JSON.stringify({
        routingText:req.prompt,explicitWrite:true,tool:'create_practice_test',detailed:false,reminder:'none',
      })}]);
      if(req.prompt.startsWith('Write a crisp 3 to 6 word title') || req.prompt.startsWith('Generate 2 or 3 concise'))
        return ndjson(route,[{type:'text',text:'[]'}]);
      transport.calls.push({tools:req.allowedTools,generation:req.studyGeneration});
      return ndjson(route,[{type:'text',text:'Local fixture response.'},{type:'action',action:'create_practice_test',
        arguments:{title,subjectId:'qa-chem',questions:transport.questions}}]);
    }
    if(u.pathname.startsWith('/api/')){transport.faults.push(u.pathname);return route.abort();}
    return route.fallback();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(origin+'/tests/objective-quiz/fixture.html');
  await page.getByTestId('quiz-state').waitFor({state:'attached'});
  return {context,page};
}

async function propose(p, marker){
  await btn(p,'Fixture Pip').click();
  const box=p.getByRole('textbox',{name:'Message Pip'});
  await box.fill('Create a practice test for Chemistry on elements and compounds. '+marker);
  const replies=p.getByLabel('Pip',{exact:true});
  const prior=await replies.count();
  await btn(p,'Send message').click();
  await replies.nth(prior).waitFor();
  await btn(p,'Send message').waitFor();
  return p.getByRole('region',{name:'Review and approve proposed changes'});
}

async function grade(p, {cobalt,multi,marks}){
  await p.getByText('Which is cobalt?',{exact:true}).waitFor();
  await btn(p,cobalt==='Co'?'A Co':'B CO').click();
  await btn(p,'Next Question').click();
  await p.getByText('Select the elements.',{exact:true}).waitFor();
  for(const choice of multi)await btn(p,choice).click();
  await btn(p,'Submit Test').click();
  await btn(p,'Confirm & Submit').click();
  await p.getByText('('+marks+'/2 marks)',{exact:true}).waitFor();
}

const quizCard=(p,name)=>p.getByRole('article').filter({has:p.getByRole('heading',{name,exact:true})});
async function history(p,name,marks,score,index=0){
  const card=quizCard(p,name);
  const toggle=card.getByRole('button',{name:/^[123]$/,exact:true});
  if(await toggle.getAttribute('aria-expanded')!=='true') await toggle.click();
  await card.getByRole('button',{name:'Review',exact:true}).nth(index).click();
  const total=p.getByText('('+marks+' marks)',{exact:true});
  await total.waitFor();
  await total.locator('..').getByText(score+'%',{exact:true}).waitFor();
  await btn(p,'Back to Practice Tests').click();
}

async function main(){
  const root=await mkdtemp(join(tmpdir(),'studyflow-objective-quiz-'));
  const transport={questions:invalid,calls:[],faults:[]};
  let fixture;
  try{
    fixture=await launch(root,transport);
    let p=fixture.page;
    const legacy=await disk(p);
    assert.equal(legacy.length,1);
    if(process.env.OBJECTIVE_BASELINE==='score'){
      transport.questions=valid;
      const review=await propose(p,'Score red proof.');
      await review.getByRole('button',{name:'Approve Selected (2)',exact:true}).click();
      await btn(p,'Fixture Practice Tests').click();
      await quizCard(p,title).getByRole('button',{name:'Start Quiz',exact:true}).click();
      await grade(p,{cobalt:'CO',multi:['C Co','B O₂'],marks:2});
      console.log('RED: baseline scored wrong-case CO as right alongside correctly selected multi');
      return;
    }
    const review=await propose(p,'First draft.');
    assert.equal(transport.calls.length,1);
    assert.deepEqual(transport.calls[0].tools,['create_practice_test']);
    if(process.env.OBJECTIVE_BASELINE==='parser'){
      await review.getByText('Select the elements.',{exact:true}).waitFor();
      await review.getByRole('button',{name:'Approve Selected (2)',exact:true}).click();
      const persisted=await saved(p,q=>q?.length===2);
      assert.equal(persisted.find(q=>q.title===title).questions[1].correctAnswer,'Co');
      console.log('RED: baseline saved the malformed multi key as one choice and dropped Unknown choice');
      return;
    }
    await p.getByText('No change was saved.',{exact:false}).waitFor().catch(async error=>{
      console.error(await p.locator('main').innerText());
      throw error;
    });
    assert.equal(await review.count(),0);
    assert.deepEqual(await state(p),legacy);
    assert.deepEqual(await disk(p),legacy);
    transport.questions=valid;
    const approved=await propose(p,'Fresh draft.');
    await approved.getByText('Select the elements.',{exact:true}).waitFor();
    assert.deepEqual(await disk(p),legacy);
    await approved.getByRole('button',{name:'Approve Selected (2)',exact:true}).click();
    const created=await saved(p,q=>q?.length===2);
    const generated=quizzes=>quizzes?.find(q=>q.title===title);
    assert.equal(generated(created).questions[0].correctAnswer,'Co');
    assert.equal(generated(created).questions[1].correctAnswer,'Co\nO₂');
    await btn(p,'Fixture Practice Tests').click();
    await quizCard(p,title).getByRole('button',{name:'Start Quiz',exact:true}).click();
    await grade(p,{cobalt:'CO',multi:['C Co','B O₂'],marks:1});
    await btn(p,'Retake Quiz').click();
    await grade(p,{cobalt:'Co',multi:['C Co'],marks:1});
    await btn(p,'Retake Quiz').click();
    await grade(p,{cobalt:'Co',multi:['B O₂','C Co'],marks:2});
    const persisted=await saved(p,q=>generated(q)?.attempts?.length===3);
    assert.deepEqual(generated(persisted).attempts.map(a=>a.score),[50,50,100]);
    assert.deepEqual(generated(persisted).attempts.map(a=>a.review.objectiveScoring),['exact-v1','exact-v1','exact-v1']);
    assert.deepEqual(persisted.find(q=>q.id===legacy[0].id),legacy[0]);
    await fixture.context.close();
    fixture=await launch(root,transport);
    p=fixture.page;
    assert.deepEqual(await state(p),JSON.parse(JSON.stringify(persisted)));
    assert.deepEqual(await disk(p),persisted);
    await btn(p,'Fixture Practice Tests').click();
    await history(p,'Legacy objective history','1/1',100);
    await history(p,title,'2/2',100);
    await history(p,title,'1/2',50,2);
    assert.equal(transport.calls.length,2);
    assert.deepEqual(transport.faults,[]);
    console.log('PASS: invalid key rejected; exact MCQ/multi full and partial scores; new and legacy history after cold reopen');
  } finally {
    if(fixture)await fixture.context.close();
    await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  }
}
main().catch(error=>{ console.error(error);process.exitCode=1; });
