const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.WEAK_PRACTICE_ORIGIN||'http://127.0.0.1:4710';
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true});
const stat=p=>p.getByTestId('practice-local').textContent().then(JSON.parse);
const mock='Synthetic loopback practice reply.';
const ndjson=(route,events)=>route.fulfill({contentType:'application/x-ndjson',
 body:[...events,{type:'done'}].map(x=>JSON.stringify(x)).join('\n')+'\n'});
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('studyflow-browser-workspaces');
 req.onerror=()=>reject(req.error);
 req.onsuccess=()=>{
  const db=req.result;const row=db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-weak-practice');
  row.onerror=()=>reject(row.error);row.onsuccess=()=>{db.close();resolve(row.result?.data?.quizzes);};
 };
}));
async function track(read,test,note){
 const end=Date.now()+9000;
 while(Date.now()<end){const value=await read();if(test(value))return value;await new Promise(r=>setTimeout(r,60));}
 throw Error('Expected '+note);
}
async function launch(profile,transport){
 const ctx=await chromium.launchPersistentContext(profile,{args:['--no-sandbox'],timezoneId:'UTC',locale:'en-US',
  viewport:{width:1400,height:980},serviceWorkers:'block'});
 await ctx.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
  if(u.pathname==='/api/study-assistant/overview'){
   transport.overview.push(route.request().postDataJSON());
   return route.fulfill({json:{overview:{
    headline:'Synthetic dashboard headline',summary:'Synthetic bounded assessment',focusPriority:'Read',
    scheduleTip:'Review',advice:[],generatedAt:'2028-03-01T12:00:00.000Z',
   }}});
  }
  if(u.pathname==='/api/study-assistant/chat'){
   const req=route.request().postDataJSON();
   if(req.studyGeneration==='turn_intent')return ndjson(route,[{type:'text',text:JSON.stringify({
    routingText:req.prompt,explicitWrite:false,detailed:false,reminder:'none',
   })}]);
   if(req.prompt.startsWith('Write a crisp 3 to 6 word title')){
    transport.titles.push(req);
    return ndjson(route,[{type:'text',text:'[]'}]);
   }
   if(req.prompt.startsWith('Generate 2 or 3 concise'))return ndjson(route,[{type:'text',text:'[]'}]);
   transport.chat.push(req);
   if(transport.next){
    const respond=transport.next;
    transport.next=undefined;
    return respond(route);
   }
   return ndjson(route,[{type:'text',text:mock}]);
  }
  if(u.pathname.startsWith('/api/')){transport.faults.push(u.pathname);return route.abort();}
  return route.fallback();
 });
 const p=await ctx.newPage();
 p.setDefaultTimeout(12000);
 await p.clock.setFixedTime(new Date('2028-03-01T12:00:00Z'));
 await p.goto(origin+'/tests/weak-practice/fixture.html');
 await p.getByTestId('practice-local').waitFor({state:'attached'});
 return {p,ctx};
}
async function grade(p){
 await btn(p,'Fixture Open Exact Chemistry Test').click();
 await p.getByText('Pick cobalt.',{exact:true}).waitFor();
 await btn(p,'B PRIVATE_CHEM_SELECTED').click();
 await btn(p,'Next Question').click();
 await p.getByText('Select symbols from the sample.',{exact:true}).waitFor();
 await btn(p,'B Fe').click(); await btn(p,'A Cu').click();
 await btn(p,'Submit Test').click(); await btn(p,'Confirm & Submit').click();
 await p.getByText('(1/2 marks)',{exact:true}).waitFor();
 await p.getByText('Chemical notation',{exact:true}).first().waitFor();
 return track(()=>disk(p),qs=>qs?.find(q=>q.id==='chem-target')?.attempts?.at(-1)?.score===50,'objective score saved in disposable IndexedDB');
}
async function ask(p,transport,words,practiceOnly=false){
 await btn(p,'Fixture Pip').click();
 const before=transport.chat.length;
 const composer=p.getByRole('textbox',{name:'Message Pip'});
 await composer.waitFor();
 await composer.fill(words);
 if(practiceOnly){
  await composer.press('Escape'); // Dismiss hashtag autocomplete before opening context.
  // Child scopes are supported by Practice, not by calendar/tasks. Use the
  // real composer controls to remove those auto-included channels.
  const trigger=btn(p,'Context and privacy controls');
  if(await trigger.getAttribute('aria-expanded')!=='true') await trigger.click();
  await btn(p,'Remove #tasks from this request').click();
  await btn(p,'Remove #calendar from this request').click();
  await p.keyboard.press('Escape');
 }
 await btn(p,'Send message').click();
 await track(()=>transport.chat.length,n=>n===before+1,'ordinary local stand-in request').catch(async e=>{
  console.error('Synthetic prompt did not reach the local route:',words,(await p.locator('.pip-notice').allTextContents()).join(' | '));
  throw e;
 });
 await p.getByLabel('Pip',{exact:true}).getByText(mock,{exact:true}).last().waitFor();
 await btn(p,'Send message').waitFor();
 return transport.chat.at(-1);
}
const noRaw=/PRIVATE_(?:CHEM_SELECTED|PHYSICS_(?:QUESTION|KEY|SELECTED|MARK))|PRIVATE_(?:NESTED_QUIZ|QUARANTINED_(?:CHAPTER|UNIT))|synthetic-invalid-choice|"answers"|"marks"|Synthetic explanation/u;
const noForeign=/PRIVATE_PHYSICS_(?:QUIZ|WEAK)|physics-canary/u;
const noSiblings=/OTHER_CHAPTER|UNLINKED|chem-other|chem-unlinked/u;

function assertExactBound(req){
 const complete=JSON.stringify(req);
 assert.match(req.context,/Synthetic Chemistry assessment/);
 assert.match(req.context,/"weakQuizTopics":\["Chemical notation"\]/);
 assert.match(req.context,/"lastScore":50/);
 assert.doesNotMatch(complete,noRaw);
 assert.doesNotMatch(complete,noForeign);
 assert.doesNotMatch(complete,noSiblings);
 assert.doesNotMatch(req.prompt,/Chemical notation|50%|Chemistry assessment/);
 assert.deepEqual(req.allowedTools,[]);
}
async function run(){
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-weak-practice-'));
 const transport={chat:[],overview:[],faults:[],titles:[]};
 let active;
 try {
  active=await launch(profile,transport);
  const saved=await grade(active.p);
  assert.deepEqual(transport.chat,[]);
  if(process.env.CHECK_WEAK_BASELINE!=='1'){
   await btn(active.p,'Ask Pip to coach weak topics').click();
   await track(()=>transport.chat.length,n=>n===1,'selected coaching request');
   assertExactBound(transport.chat[0]);
   await btn(active.p,'Fixture Pip').click();
   await active.p.getByLabel('Pip',{exact:true}).getByText(mock,{exact:true}).last().waitFor();
   await btn(active.p,'Send message').waitFor();
   assert.deepEqual(transport.titles,[],'selected Practice in a new chat neither reuses its generated answer nor prompt for title suggestions');
  }
  await active.ctx.close();
  active=await launch(profile,transport);
  const p=active.p;
  assert.deepEqual(await disk(p),saved);
  const state=await stat(p);
  const subjectPrompt='Review my weak topics and practice test results for @Chemistry #practice';
  if(process.env.CHECK_WEAK_BASELINE==='1'){
   const request=await ask(p,transport,subjectPrompt);
   assert.ok(state.weak.includes('PRIVATE_PHYSICS_WEAK'));
   assert.equal(state.weak.includes('Chemical notation'),false);
   assert.match(request.context,/PRIVATE_PHYSICS_QUIZ/);
   assert.match(request.context,/PRIVATE_PHYSICS_WEAK/);
   console.log('baseline: genuine Chemistry 50% survives cold reopen, but weak diagnosis misses it and scoped outbound metadata contains unrelated Physics');
   return;
  }
  assert.deepEqual(state.weak,['Chemical notation','PRIVATE_PHYSICS_WEAK']);
  await btn(p,'Fixture Pip').click();
  await btn(p,'Fixture Resume Saved Coaching').click();
  await p.getByLabel('Pip',{exact:true}).getByText(mock,{exact:true}).last().waitFor();
  const regenerate=btn(p,'Regenerate reply').last();
  await regenerate.click();
  await track(()=>transport.chat.length,n=>n===2,'bound coaching regenerated from same cold history');
  assertExactBound(transport.chat[1]);
  await p.getByLabel('Pip',{exact:true}).getByText(mock,{exact:true}).last().waitFor();
  await btn(p,'Fixture New Chat').click();
  const request=await ask(p,transport,subjectPrompt);
  const text=JSON.stringify(request);
  assert.match(request.context,/"weakQuizTopics":\["Chemical notation"\]/);
  assert.match(request.context,/"lastScore":50/);
  assert.match(request.context,/Synthetic Chemistry assessment/);
  assert.match(request.context,/OTHER_CHAPTER/);
  assert.match(request.context,/UNLINKED/);
  assert.doesNotMatch(text,noForeign);
  assert.doesNotMatch(text,noRaw);
  console.log('mounted scored and cold objective detail: Chemistry metadata and weak topic only, no private Physics or raw answer/feedback egress');
  for(const narrower of ['@Chemistry @Physical','@Chemistry @Physical @Notation']){
   const scoped=await ask(p,transport,'Review weak topics and practice tests for '+narrower+' #practice',true);
   assert.match(scoped.context,/"weakQuizTopics":\["Chemical notation"\]/);
   assert.match(scoped.context,/Synthetic Chemistry assessment/);
   assert.doesNotMatch(scoped.context,noSiblings);
   assert.doesNotMatch(scoped.context,noForeign);
   assert.doesNotMatch(JSON.stringify(scoped),noRaw);
  }
  const denied=await ask(p,transport,'Review weak topics and practice tests for @Chemistry @UnknownTopic #practice',true);
  assert.doesNotMatch(denied.context,/Synthetic Chemistry assessment|Chemical notation|PRIVATE_PHYSICS|OTHER_CHAPTER|UNLINKED/);
  await btn(p,'Fixture Toggle Workspace').click();
  const off=await ask(p,transport,'Review weak topics and practice tests #practice');
  assert.doesNotMatch(off.context,/Synthetic Chemistry assessment|Chemical notation|PRIVATE_PHYSICS|OTHER_CHAPTER|UNLINKED/);
  await btn(p,'Fixture Toggle Workspace').click();
  assert.deepEqual(await disk(p),saved);
  console.log('mounted exact unit and chapter, invalid mentions, Workspace off, and selected CTA plus cold regeneration retain narrow scope');
  await btn(p,'Fixture Resume Saved Coaching').click();
  await p.getByLabel('Pip',{exact:true}).getByText(mock,{exact:true}).last().waitFor();
  const beforeRetry=transport.chat.length;
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  transport.next=async route=>{
   await held;
   return ndjson(route,[{type:'error',message:'Synthetic temporary failure',status:503,retryAfter:'1'}]);
  };
  await btn(p,'Regenerate reply').last().click();
  await track(()=>transport.chat.length,n=>n===beforeRetry+1,'authorized exact selected Practice request before retry');
  assertExactBound(transport.chat.at(-1));
  await btn(p,'Fixture Pip').click();
  const toggle=btn(p,'Workspace');
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  release();
  await p.getByText('Your Practice Test context changed. Review your scope and send again.',{exact:false}).first().waitFor();
  assert.equal(transport.chat.length,beforeRetry+1,'revoked Practice scope never automatically sends a second copy');
  console.log('mounted real Workspace switch off/on during exact selected Practice request revokes automatic 503 resend');
  const beforeRepair=transport.chat.length;
  transport.next=route=>ndjson(route,[{type:'text',text:'```pip-interactive\n{}\n```'}]);
  await btn(p,'Regenerate reply').last().click();
  await track(()=>transport.chat.length,n=>n===beforeRepair+1,'explicit fresh Practice regeneration');
  assertExactBound(transport.chat.at(-1));
  await p.getByText('I couldn’t generate a working interactive diagram.',{exact:false}).last().waitFor();
  await btn(p,'Send message').waitFor();
  assert.equal(transport.chat.length,beforeRepair+1,'no hidden interactive repair reuses Practice context');
  console.log('mounted explicit fresh Practice regeneration re-authorizes; invalid diagram falls back locally without resending data');
  await btn(p,'Fixture Dashboard').click();
  await btn(p,'Analyze with Pip').click();
  const payload=await track(()=>transport.overview[0],Boolean,'real Dashboard overview transport');
  const diag=JSON.parse(payload.diagnosticsJson);
  assert.equal(diag.recentQuizzes.find(row=>row.id==='chem-target').lastScore,50);
  assert.deepEqual(diag.weakQuizTopics,['Chemical notation','PRIVATE_PHYSICS_WEAK']);
  assert.doesNotMatch(payload.diagnosticsJson,noRaw);
  assert.deepEqual(await disk(p),saved);
  assert.deepEqual(transport.faults,[]);
  console.log('mounted Dashboard bounded metadata and verified weak strings only; no quiz writes after scoring');
 }finally{if(active)await active.ctx.close();await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
