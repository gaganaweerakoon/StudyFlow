const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.EXAM_READINESS_ORIGIN||'http://127.0.0.1:4700';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true});
const forecast=p=>p.getByRole('heading',{name:'SRS Forgetting-Curve Forecast',exact:true}).locator('..');
const row=(p,n)=>p.getByRole('row').filter({hasText:n});
const table=p=>p.locator('table').filter({hasText:'At Exam'});
const field=async(r,index)=>(await r.getByRole('cell').nth(index).innerText()).trim();
const pLong=offset=>Math.round(100*Math.exp(-(4+offset)/61.56));

async function mounted(browser,scenario){
 const context=await browser.newContext({viewport:{width:1390,height:980},timezoneId:'Asia/Colombo',serviceWorkers:'block'});
 const p=await context.newPage();
 p.setDefaultTimeout(12000);
 const api=[];
 await context.route('**/*',r=>{
  const url=new URL(r.request().url());
  if(url.origin!==origin)return r.abort();
  if(url.pathname==='/api/study-assistant/status')return r.fulfill({json:{geminiConfigured:false}});
  if(url.pathname.startsWith('/api/')){api.push(url.pathname);return r.abort();}
  return r.fallback();
 });
 await p.clock.setFixedTime(new Date('2028-02-29T03:00:00.000Z'));
 await p.goto(origin+'/tests/exam-readiness/fixture.html?scenario='+scenario);
 await forecast(p).waitFor();
 return {p,context,api};
}
async function analytics(p,subject){
 await p.getByRole('combobox',{name:'Filter analytics by subject'}).selectOption(subject);
 return forecast(p).innerText();
}
async function flashcards(p){
 await btn(p,'Fixture Flashcards').click();
 await btn(p,'Retention Intelligence').click();
 try{
  await p.getByRole('heading',{name:'Deck Readiness & Exam-Day Forecast',exact:true}).waitFor();
  await table(p).waitFor({state:'attached'});
 }catch(err){
  console.error((await p.locator('body').innerText()).slice(0,5000));
  throw err;
 }
}
async function noSideEffects(page,api){
 assert.deepEqual(api,[]);
 assert.equal(await page.evaluate(()=>window.examReadinessFixtureWrites()),0);
}
async function baseline(browser) {
 for(const scenario of ['maths','none','far']){
  const {p,context,api}=await mounted(browser,scenario);
  try {
   const analyticsText=await analytics(p,'synthetic-chem');
   await flashcards(p);
   const r=row(p,'Chemistry long interval');
   if(scenario==='maths') {
    assert.match(await field(r,1),/Maths Paper Exact/);
    assert.match(analyticsText,/\d+% at exam/);
   } else if(scenario==='none') {
    assert.equal(await field(r,1),'7-day horizon');
    assert.match(analyticsText,/\d+% at exam/);
   } else {
    assert.match(await field(r,1),/Chemistry June Exact[\s\S]*120d/);
    assert.equal(await field(r,3),pLong(30)+'%');
    assert.notEqual(await field(r,3),pLong(120)+'%');
   }
   await noSideEffects(p,api);
   console.log('baseline actual Analytics and Flashcards exhibit incorrect at-exam attribution or horizon:',scenario,await field(r,3));
  }finally{await context.close();}
 }
}
const examKpi=p=>p.getByText('Exam-Day Recall Forecast',{exact:true}).locator('..');
async function candidate(browser){
 for(const scenario of ['maths','none','far']){
  const {p,context,api}=await mounted(browser,scenario);
  try {
   const analyticsText=await analytics(p,'synthetic-chem');
   assert.match(analyticsText,/at risk in 7 days/);
   if(scenario==='far'){
    const average=Math.round(pLong(120)/2);
    assert.match(analyticsText,new RegExp(average+'% at matched exams'));
    assert.match(analyticsText,/2 of 2 cards covered/);
   } else {
    assert.match(analyticsText,/No exam forecast/);
    assert.match(analyticsText,/0 of 2 cards covered/);
    assert.doesNotMatch(analyticsText,/\d+% at (?:matched )?exam/);
   }
   const whole=await analytics(p,'all');
   const covered=scenario==='none'?0:scenario==='maths'?1:3;
   assert.match(whole,new RegExp(covered+' of 6 cards covered'));
   await flashcards(p);
   const intel=await examKpi(p).innerText();
   assert.match(intel,new RegExp(covered+' of 6 cards covered'));
   if(scenario==='none'){
    assert.match(intel,/No forecast/);
    assert.doesNotMatch(intel,/\d+%/u);
   } else assert.match(intel,new RegExp(
    (scenario==='maths'?pLong(2):Math.round((pLong(2)+pLong(120))/3))+'%'));
   await p.getByText('7-Day Review Risk',{exact:true}).waitFor();
   await p.getByText('Below 65% projected recall in 7 days',{exact:true}).waitFor();
   await p.getByRole('heading',{name:'14-Day Forgetting Curve Forecast'}).waitFor();
   const r=row(p,'Chemistry long interval');
   const short=row(p,'Chemistry short interval');
   const empty=row(p,'Chemistry empty deck');
   for(const label of ['Physics vectors','Unassigned canary','Archived Biology deck']){
    const nonEligible=row(p,label);
    assert.equal(await field(nonEligible,3),'—');
    assert.doesNotMatch(await field(nonEligible,1),/Maths Paper|Archived Exam Canary|Chemistry June Exact/);
   }
   assert.equal(await field(empty,3),'—');
   if(scenario==='far'){
    assert.match(await field(r,1),/Chemistry June Exact[\s\S]*2028-06-28.*120d/);
    assert.equal(await field(r,3),pLong(120)+'%');
    assert.equal(await field(short,3),'0%');
    assert.notEqual(await field(r,3),pLong(30)+'%');
   } else {
    assert.equal(await field(r,1),'No upcoming exam');
    assert.equal(await field(r,3),'—');
    assert.equal(await field(short,3),'—');
    assert.doesNotMatch(await r.innerText(),/Maths Paper/);
   }
   if(scenario==='none') assert.equal(await field(row(p,'Maths proofs'),3),'—');
   else {
    assert.match(await field(row(p,'Maths proofs'),1),/Maths Paper Exact/);
    assert.equal(await field(row(p,'Maths proofs'),3),pLong(2)+'%');
   }
   await noSideEffects(p,api);
   console.log('mounted exact scope, coverage, no/zero distinction and separate near-term risk:',scenario,await field(r,3));
  }finally{await context.close();}
 }
}
async function checkAmbiguousOwners(browser){
 const {p,context,api}=await mounted(browser,'ambiguous');
 try {
  const all=await analytics(p,'all');
  const chemistry=await analytics(p,'synthetic-chem');
  const maths=await analytics(p,'synthetic-math');
  assert.match(all,/3 of 7 cards covered/);
  assert.match(chemistry,/2 of 3 cards covered/, 'subject filter must not manufacture ownership of a globally ambiguous deck ID');
  assert.match(maths,/1 of 2 cards covered/);
  assert.match(chemistry,new RegExp(Math.round(pLong(120)/2)+'% at matched exams'));
  assert.match(maths,new RegExp(pLong(2)+'% at matched exams'));
  assert.match(await analytics(p,'all'),/3 of 7 cards covered/);
  await noSideEffects(p,api);
  console.log('globally ambiguous deck stays uncovered in Analytics All, Chemistry and Maths (3/7, 2/3, 1/2); no write or provider request');
 }finally{await context.close();}
}
async function main(){
 assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
 const browser=await chromium.launch({args:['--no-sandbox']});
 try{
  if(process.env.CHECK_EXAM_BASELINE==='1') await baseline(browser);
  else if(process.env.EXAM_DUPLICATE_ONLY==='1') await checkAmbiguousOwners(browser);
  else {
   await candidate(browser);
   await checkAmbiguousOwners(browser);
  }
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
