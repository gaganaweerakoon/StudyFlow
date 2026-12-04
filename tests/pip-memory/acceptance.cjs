// Actual mounted Pip composer and real signed-in-browser storage contract.
// Account IDs, writes, and provider replies are synthetic and loopback-only.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.PIP_MEMORY_ORIGIN||'http://127.0.0.1:4634';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const A='synthetic-pip-memory-a', B='synthetic-pip-memory-b';
const baseline=process.env.PIP_MEMORY_BASELINE==='1';
const natural=process.env.PIP_NATURAL_MEMORY==='1';
const naturalBaseline=process.env.PIP_NATURAL_BASELINE==='1';
const naturalSave='Please remember this feedback preference: ';
const naturalForget='Please forget my saved feedback preference.';
const historyCanary='REMEMBER_VERIFIED_123';
const rejectedCanary='UNVERIFIED_MUST_NOT_LEAVE';
const legacyRememberCanary='LEGACY_REMEMBER_VALUE_PRIVATE';
const legacyRecallCanary='LEGACY_RECALL_VALUE_PRIVATE';
const ordinarySavedPassage='STOICHIOMETRY_EXPLAINS_MOLAR_RATIOS';

const absentForgetCanary='LATER_SAME_FIELD_EDIT';
const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const state=async p=>JSON.parse(await p.getByTestId('memory-state').textContent());
const stored=async(p,uid=A)=>p.evaluate(uid=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('studyflow-browser-workspaces');
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result;
    const get=db.transaction('account-workspaces').objectStore('account-workspaces').get(uid);
    get.onerror=()=>reject(get.error);
    get.onsuccess=()=>{db.close();resolve(get.result);};
  };
}),uid);
const mode=(p,value)=>p.evaluate(value=>window.fixtureMemory.mode(value),value);
const count=p=>p.evaluate(()=>window.fixtureMemory.counts());
const memory=row=>row.data.preferences.pipMemory;
const receipt=(p,label)=>p.getByText(label,{exact:true}).last();
async function until(get,test,label){
  for(let i=0;i<70;i++){
    const value=await get();
    if(value&&test(value))return value;
    await new Promise(r=>setTimeout(r,80));
  }
  assert.fail('Timed out: '+label);
}
async function send(p,text){
  const box=p.getByRole('textbox',{name:'Message Pip'});
  await box.fill(text);
  await btn(p,'Send message').click();
}
async function launch(root,requests,mode=''){
  const context=await chromium.launchPersistentContext(root,{viewport:{width:1380,height:1000},timezoneId:'UTC',
    serviceWorkers:'block',reducedMotion:'reduce',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
    if(url.pathname==='/api/study-assistant/chat'){
      const request=route.request().postDataJSON();
      requests.push(request);
      const proposal=natural&&request.studyGeneration==='turn_intent'
        ? request.prompt.startsWith(naturalSave)
          ? {action:'remember',field:'feedback',value:request.prompt.slice(naturalSave.length)}
          : request.prompt===naturalForget ? {action:'forget',field:'feedback'} : undefined
        : undefined;
      const text=request.studyGeneration==='turn_intent'
        ? JSON.stringify({routingText:request.prompt,explicitWrite:false,detailed:false,reminder:'none',memoryUpdate:proposal})
        : request.prompt.startsWith('Write a crisp 3 to 6 word title') ? 'Fixture memory check'
        : request.prompt.startsWith('Generate 2 or 3 concise') ? '[]' : 'Synthetic read only.';
      return route.fulfill({contentType:'application/x-ndjson',
        body:JSON.stringify({type:'text',text})+'\n'+JSON.stringify({type:'done'})+'\n'});
    }
    if(url.pathname.startsWith('/api/'))return route.abort();
    return route.fallback();
  });
  await context.addInitScript(({ origin, A, legacyRememberCanary, legacyRecallCanary, ordinarySavedPassage }) => {
    if(location.origin!==origin)return;
    const key='studyflow.assistant.conversations.v1.'+A;
    if(localStorage.getItem(key)!==null)return;
    localStorage.setItem(key,JSON.stringify([{
      id:'current-chat',title:'Current study chat',titleSource:'manual',messages:[
        {id:'legacy-recall-command',role:'user',text:'/recall archived',commandInput:'/recall archived'},
        {id:'legacy-recall-result',role:'assistant',localCommand:true,state:'complete',
          text:'Previous local result: '+legacyRecallCanary,recallLinks:[{id:'old-memory-chat',title:'Legacy chat'}]},
      ],
    },{
      id:'old-memory-chat',title:'Legacy chat',titleSource:'manual',messages:[
        {id:'legacy-command',role:'user',text:'/remember feedback: archived '+legacyRememberCanary},
        {id:'ordinary-old',role:'user',text:ordinarySavedPassage},
      ],
    }]));
  },{origin,A,legacyRememberCanary,legacyRecallCanary,ordinarySavedPassage});
  const p=await context.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(origin+'/tests/pip-memory/fixture.html'+(mode==='desktop'?'?desktop':natural?'?natural':''));
  await p.getByTestId('memory-state').waitFor({state:'attached'});
  return {context,p};
}
const knownLabel='Feedback preferences';
const updated='Memory updated · '+knownLabel;
const removed='Memory removed · '+knownLabel;
const couldNotVerify=/could not verify|couldn.t verify/i;
const busy=async p=>await until(()=>p.evaluate(()=>window.fixtureMemory.held()),Boolean,'held exact operation');
const release=p=>p.evaluate(()=>window.fixtureMemory.release());

async function desktopClose(root,requests){
  let f=await launch(root,requests,'desktop');
  const api=(p,name,value)=>p.evaluate(([name,value])=>window.fixtureDesktopMemory[name](value),[name,value]);
  try{
    let p=f.p;
    assert.equal((await state(p)).memory.feedback,'ORIGINAL_VERIFIED_FEEDBACK');
    const initiallyTracked=await api(p,'tracked');
    await api(p,'holdOrdinary');
    await btn(p,'Edit ordinary workspace preference').click();
    await until(()=>api(p,'ordinaryHeld'),Boolean,'prior ordinary save began');
    await api(p,'requestCloseFlush');
    await send(p,'/remember feedback: DESKTOP_VERIFIED_VALUE');
    await until(()=>api(p,'tracked'),value=>value===initiallyTracked+1,'memory owns close wait before draining old ordinary write');
    assert.equal(await api(p,'closeState'),'waiting');
    await api(p,'releaseOrdinary');
    await until(()=>api(p,'held'),Boolean,'independent native-shaped readback is held after CAS');
    assert.equal(await api(p,'closeState'),'waiting');
    assert.equal(memory(await api(p,'stored')).feedback,'DESKTOP_VERIFIED_VALUE');
    assert.equal((await api(p,'stored')).data.preferences.major,'Ordinary desktop baseline edit');
    assert.equal((await state(p)).memory.feedback,'ORIGINAL_VERIFIED_FEEDBACK');
    assert.equal(await receipt(p,updated).count(),0);
    await btn(p,'Edit sibling preference').click();
    assert.equal(await api(p,'closeState'),'waiting');
    assert.equal(memory(await api(p,'stored')).materials,'ORIGINAL_VERIFIED_SIBLING');
    await api(p,'release');
    await receipt(p,updated).waitFor();
    await until(()=>api(p,'closeState'),value=>value==='flushed','close waits for proof plus later edit');
    assert.deepEqual(memory(await api(p,'stored')),{feedback:'DESKTOP_VERIFIED_VALUE',materials:'EDITED_SIBLING_DURING_SAVE'});
    await f.context.close();
    f=await launch(root,requests,'desktop'); p=f.p;
    assert.deepEqual((await state(p)).memory,{feedback:'DESKTOP_VERIFIED_VALUE',materials:'EDITED_SIBLING_DURING_SAVE'});
    const before=await receipt(p,removed).count();
    await send(p,'/forget feedback');
    await until(()=>api(p,'held'),Boolean,'native-shaped post-commit verification held before failure');
    await api(p,'requestCloseFlush');
    assert.equal(await api(p,'closeState'),'waiting');
    await api(p,'release',true);
    await p.getByText(couldNotVerify).first().waitFor();
    await until(()=>api(p,'closeState'),value=>value==='rejected','uncertain commit rejects close flush');
    assert.equal(await receipt(p,removed).count(),before);
    assert.equal((await state(p)).memory.feedback,'DESKTOP_VERIFIED_VALUE');
    assert.equal(Object.hasOwn(memory(await api(p,'stored')),'feedback'),false);
    await f.context.close();
    f=await launch(root,requests,'desktop'); p=f.p;
    assert.equal(Object.hasOwn((await state(p)).memory,'feedback'),false);
    await send(p,'/remember feedback: DESKTOP_UNMOUNT_NO_STALE_REPLY');
    await until(()=>api(p,'held'),Boolean,'hold during workspace unmount');
    await api(p,'requestCloseFlush');
    await btn(p,'Unmount fixture workspace').click();
    await p.getByTestId('memory-state').waitFor({state:'detached'});
    await api(p,'release');
    await until(()=>api(p,'closeState'),value=>value==='rejected','unmounted workspace settles tracked close without stale success');
    assert.equal(await receipt(p,updated).count(),0);
    assert.equal(requests.length,0);
    console.log('PASS: mounted desktop-shaped writer close flush waits for proof and sibling, rejects uncertain/unmounted, cold reopen correct');
  } finally {await f.context.close();}
}

async function naturalApproval(root,requests) {
 let f=await launch(root,requests);
 const accepted='NATURAL_VERIFIED_VALUE';
 const denied='NATURAL_REJECTED_VALUE';
 const pending='NATURAL_REOPENED_CARD_VALUE';
 const stale='NATURAL_STALE_OWNER_VALUE';
 const original='ORIGINAL_VERIFIED_FEEDBACK';
 const noEgress=n=>assert.equal(requests.length,n,'card actions are local only');
 const ready=async(p,action,value)=>{
  const prior=requests.length;
  await send(p,action==='remember'?naturalSave+value:naturalForget);
  await btn(p,action==='remember'?'Save preference':'Remove preference').last().waitFor();
  assert.equal(requests.length,prior+1,'only the regular natural intent classification precedes approval');
  assert.equal(requests.at(-1).studyGeneration,'turn_intent');
 };
 const save=p=>btn(p,'Save preference').last();
 const separate=async p=>{
  const newChat=p.getByLabel('New chat',{exact:true});
  if(await newChat.isEnabled())await newChat.click();
 };
 try{
  let p=f.p;
  const initial=await stored(p);
  if(naturalBaseline){
   await p.evaluate(()=>window.fixtureMemory.rejectLegacy());
   await ready(p,'remember','NATURAL_FALSE_SUCCESS_VALUE');
   const n=requests.length;
   await save(p).click();
   await receipt(p,updated).waitFor();
   assert.equal((await count(p)).exact,0);
   assert.equal(memory(await stored(p)).feedback,original);
   noEgress(n);
   console.log('BASELINE: actual natural Save clicked, reports Memory updated with zero exact writes and durable value retains original after ordinary writer rejects');
   return;
  }

  await ready(p,'remember','DECLINE_NATURAL_VALUE');
  let n=requests.length;
  await btn(p,'Dismiss').last().click();
  await receipt(p,'Memory change dismissed').waitFor();
  assert.equal((await count(p)).exact,0);
  assert.deepEqual(await stored(p),initial);
  noEgress(n);

  await ready(p,'remember',accepted);
  n=requests.length;
  await mode(p,'hold');
  await save(p).evaluate(node=>{node.click();node.click();});
  await busy(p);
  assert.equal((await count(p)).exact,1,'double click holds one exact write only');
  assert.equal((await state(p)).memory.feedback,original);
  assert.deepEqual(await stored(p),initial);
  assert.equal(await receipt(p,updated).count(),0);
  await btn(p,'Edit sibling preference').click();
  await release(p);
  await receipt(p,updated).waitFor();
  await until(()=>stored(p),row=>memory(row)?.feedback===accepted&&memory(row)?.materials==='EDITED_SIBLING_DURING_SAVE','exact field and later sibling edit persist');
  noEgress(n);
  await f.context.close();
  f=await launch(root,requests);p=f.p;
  assert.equal((await state(p)).memory.feedback,accepted);
  assert.equal((await state(p)).memory.materials,'EDITED_SIBLING_DURING_SAVE');
  console.log('PASS natural verified Save, no optimistic adoption, double click, Dismiss, sibling and cold persistence');

  await separate(p);
  const probe=requests.length;
  await send(p,'Please give me feedback on a review concept.');
  await receipt(p,'Synthetic read only.').waitFor();
  const first=requests.slice(probe).find(row=>!row.studyGeneration&&row.context);
  assert.ok(first&&JSON.stringify(first).includes(accepted),'verified saved memory reaches relevant separate chat');
  assert.doesNotMatch(JSON.stringify(first),/DECLINE_NATURAL_VALUE|ORIGINAL_VERIFIED_FEEDBACK/u);

  await ready(p,'forget');
  n=requests.length;
  await btn(p,'Remove preference').last().click();
  await receipt(p,removed).waitFor();
  await until(()=>stored(p),row=>!Object.hasOwn(memory(row),'feedback'),'verified natural removal');
  noEgress(n);
  await f.context.close();
  f=await launch(root,requests);p=f.p;
  assert.equal(Object.hasOwn((await state(p)).memory,'feedback'),false);

  await ready(p,'remember',denied);
  n=requests.length;
  await mode(p,'reject');
  const old=await stored(p);
  const savedCount=await receipt(p,updated).count();
  await save(p).click();
  await p.getByText(couldNotVerify).first().waitFor();
  assert.deepEqual(await stored(p),old);
  assert.equal((await state(p)).memory.feedback,undefined);
  assert.equal(await receipt(p,updated).count(),savedCount);
  noEgress(n);
  await separate(p);
  const later=requests.length;
  await send(p,'Explain a practice feedback concept.');
  await receipt(p,'Synthetic read only.').waitFor();
  assert.doesNotMatch(JSON.stringify(requests.slice(later)),new RegExp([denied,accepted].join('|'),'u'));
  console.log('PASS natural verified Remove survives cold reopen; rejected memory is absent from separate chat and no extra requests on approvals');

  await mode(p,'success');
  await ready(p,'remember','NATURAL_STALE_FIELD_VALUE');
  await btn(p,'Edit reviewed field independently').click();
  const changed=await until(()=>stored(p),row=>memory(row)?.feedback===absentForgetCanary,'independent field edit committed');
  const afterEdit=await count(p);
  n=requests.length;
  await save(p).click();
  await p.getByText(/preference has changed|memory review expired/i).first().waitFor();
  assert.deepEqual(await count(p),afterEdit);
  assert.deepEqual(await stored(p),changed);
  noEgress(n);

  await ready(p,'remember','NATURAL_REVOKED_SCOPE_VALUE');
  n=requests.length;
  const contextGate=btn(p,'Workspace');
  assert.equal(await contextGate.getAttribute('aria-pressed'),'true');
  await contextGate.click();
  await contextGate.click();
  assert.equal(await contextGate.getAttribute('aria-pressed'),'true');
  await save(p).click();
  await p.getByText(/memory review expired/i).first().waitFor();
  assert.deepEqual(await count(p),afterEdit,'off/on does not restore old review authority');
  assert.deepEqual(await stored(p),changed);
  noEgress(n);

  await ready(p,'remember',pending);
  await until(()=>p.evaluate(A=>localStorage.getItem('studyflow.assistant.conversations.v1.'+A),A),
    text=>text?.includes(pending),'pending card itself persists in chat history');
  await f.context.close();
  f=await launch(root,requests);p=f.p;
  await btn(p,'Open stored natural review chat').click();
  await save(p).waitFor();
  n=requests.length;
  await save(p).click();
  await p.getByText(/memory review expired/i).first().waitFor();
  assert.equal((await count(p)).exact,0,'rehydrated card has no authority');
  assert.deepEqual(await stored(p),changed);
  noEgress(n);

  await ready(p,'remember',stale);
  await mode(p,'hold');
  n=requests.length;
  const other=await stored(p,B);
  await save(p).click();
  await busy(p);
  await btn(p,'Switch fixture account').click();
  assert.equal((await state(p)).uid,B);
  const operation=await count(p);
  await release(p);
  await until(()=>count(p),current=>current.settled===operation.settled+1,'abandoned owner settles');
  assert.deepEqual(await stored(p),changed);
  assert.deepEqual(await stored(p,B),other);
  assert.equal(await receipt(p,updated).count(),0);
  assert.equal((await state(p)).memory.feedback,'SECOND_ACCOUNT_ONLY');
  noEgress(n);
  console.log('PASS independent field edit, cold rehydrated proposal and held owner switch refuse without mutation or stale receipt');
 }finally{await f.context.close();}
}
(async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-pip-memory-'));
  const requests=[];
  if(natural){
    try { await naturalApproval(root,requests); }
    finally { await fs.rm(root,{force:true,recursive:true,maxRetries:5,retryDelay:150}); }
    return;
  }
  let f;
  try {
    f=await launch(root,requests);
    let p=f.p;
    const initial=await stored(p);
    assert.equal(memory(initial).feedback,'ORIGINAL_VERIFIED_FEEDBACK');
    if(baseline){
      await p.evaluate(()=>window.fixtureMemory.rejectLegacy());
      await send(p,'/remember feedback: '+rejectedCanary);
      await receipt(p,updated).waitFor();
      assert.equal((await state(p)).memory.feedback,rejectedCanary);
      assert.deepEqual(await stored(p),initial);
      await send(p,'/forget feedback');
      await receipt(p,removed).waitFor();
      assert.equal((await state(p)).memory.feedback,undefined);
      assert.deepEqual(await stored(p),initial);
      assert.equal(requests.length,0);
      await f.context.close();
      f=await launch(root,requests); p=f.p;
      assert.equal((await state(p)).memory.feedback,'ORIGINAL_VERIFIED_FEEDBACK');
      console.log('RED: actual /remember and /forget claim success with zero successful workspace writes; cold reopen discards add and restores the allegedly forgotten value');
      return;
    }

    for (const transport of ['reject','noop']){
      await mode(p,transport);
      const before=await count(p);
      await send(p,'/remember feedback: '+rejectedCanary);
      await p.getByText(couldNotVerify).first().waitFor();
      assert.equal(await receipt(p,updated).count(),0);
      assert.equal((await state(p)).memory.feedback,'ORIGINAL_VERIFIED_FEEDBACK');
      assert.deepEqual(await stored(p),initial);
      assert.equal((await count(p)).exact,before.exact+1);
      assert.equal(requests.length,0);
    }
    await mode(p,'hold');
    await send(p,'/remember feedback: '+historyCanary);
    await busy(p);
    assert.equal((await state(p)).memory.feedback,'ORIGINAL_VERIFIED_FEEDBACK');
    assert.deepEqual(await stored(p),initial);
    assert.equal(await receipt(p,updated).count(),0);
    // The same composer entry cannot dispatch a second memory command.
    await send(p,'/remember feedback: SECOND_IN_FLIGHT_NO_WRITE');
    assert.equal((await count(p)).exact,3);
    await btn(p,'Edit sibling preference').click();
    assert.equal((await state(p)).memory.materials,'EDITED_SIBLING_DURING_SAVE');
    await release(p);
    await receipt(p,updated).waitFor();
    await until(()=>stored(p),row=>memory(row)?.feedback===historyCanary&&memory(row)?.materials==='EDITED_SIBLING_DURING_SAVE','verified remembered value and queued sibling');
    assert.equal(await p.getByRole('textbox',{name:'Message Pip'}).inputValue(),'/remember feedback: SECOND_IN_FLIGHT_NO_WRITE');
    assert.equal(requests.length,0);
    await f.context.close();
    f=await launch(root,requests); p=f.p;
    assert.equal((await state(p)).memory.feedback,historyCanary);
    assert.equal((await state(p)).memory.materials,'EDITED_SIBLING_DURING_SAVE');

    await mode(p,'hold');
    await send(p,'/forget feedback');
    await busy(p);
    await btn(p,'Edit reviewed field independently').click();
    await release(p);
    await p.getByText(/preference changed|could not verify/i).first().waitFor();
    assert.equal(await receipt(p,removed).count(),0);
    await until(()=>stored(p),row=>memory(row)?.feedback===absentForgetCanary,'later acknowledged same-field edit wins');

    await mode(p,'success');
    await send(p,'/forget feedback');
    await receipt(p,removed).waitFor();
    await until(()=>stored(p),row=>!Object.hasOwn(memory(row),'feedback'),'verified forget persists absence');
    assert.equal((await state(p)).memory.materials,'EDITED_SIBLING_DURING_SAVE');
    assert.equal(requests.length,0);
    await f.context.close();
    f=await launch(root,requests); p=f.p;
    assert.equal(Object.hasOwn((await state(p)).memory,'feedback'),false);
    assert.equal((await state(p)).memory.materials,'EDITED_SIBLING_DURING_SAVE');

    // Recall must not copy a pre-commandInput memory row into a new assistant
    // excerpt. A genuine ordinary match is still visible locally.
    await send(p,'/recall archived');
    await receipt(p,'No matching passages in your saved chats.').waitFor();
    assert.equal(await p.getByText(legacyRememberCanary,{exact:false}).count(),0);
    await send(p,'/recall molar_ratios');
    await p.getByText(ordinarySavedPassage,{exact:false}).waitFor();
    assert.equal(requests.length,0);

    // A later genuine read reaches only the synthetic stand-in; neither
    // rejected nor forgotten slash values may be in context or chat history.
    await send(p,'Explain a review concept simply.');
    await receipt(p,'Synthetic read only.').waitFor();
    assert.ok(requests.length>0);
    assert.doesNotMatch(JSON.stringify(requests),new RegExp([rejectedCanary,historyCanary,absentForgetCanary,legacyRecallCanary,legacyRememberCanary,ordinarySavedPassage].join('|')));

    const externalRequests=requests.length;
    await btn(p,'Disable fixture memory').click();
    await until(()=>stored(p),row=>row.data.preferences.pipMemoryEnabled===false,'disabled memory persisted');
    const beforeDisabled=await count(p);
    await send(p,'/remember feedback: DISABLED_MEM_MUST_NOT_APPLY');
    await p.getByText('Enable saved memory in Pip Settings to remember a preference.',{exact:true}).waitFor();
    assert.equal((await count(p)).exact,beforeDisabled.exact);
    assert.equal(requests.length,externalRequests);

    // Restore enabled choice for the stale account ticket.
    await btn(p,'Enable fixture memory').click();
    await until(()=>stored(p),row=>row.data.preferences.pipMemoryEnabled===true,'enabled memory persisted');
    const unchanged=await stored(p);
    const second=await stored(p,B);
    await mode(p,'hold');
    await send(p,'/remember feedback: STALE_SWITCH_MUST_NOT_APPLY');
    await busy(p);
    await btn(p,'Switch fixture account').click();
    assert.equal((await state(p)).uid,B);
    const oldCount=await count(p);
    await release(p);
    await until(()=>count(p),stat=>stat.settled===oldCount.settled+1,'abandoned operation releases');
    assert.deepEqual(await stored(p),unchanged);
    assert.deepEqual(await stored(p,B),second);
    assert.equal((await state(p)).memory.feedback,'SECOND_ACCOUNT_ONLY');
    assert.equal(await receipt(p,updated).count(),0);

    await f.context.close();
    f=await launch(root,requests); p=f.p;
    const beforeStaleReceipt=await p.getByText(updated,{exact:true}).count();
    await mode(p,'hold');
    await send(p,'/remember feedback: STALE_WRITER_MUST_NOT_APPLY');
    await busy(p);
    await p.evaluate(()=>window.fixtureMemory.writeFromOtherTab());
    await release(p);
    await p.getByText(couldNotVerify).first().waitFor();
    assert.equal((await state(p)).memory.feedback,undefined);
    assert.equal(memory(await stored(p)).feedback,'EXTERNALLY_SAVED_OTHER_TAB');
    assert.equal(await p.getByText(updated,{exact:true}).count(),beforeStaleReceipt);
    console.log('PASS: real browser save/readback, withheld and failed proof, local recall, sibling/later edit, cold forget, account switch and zero slash provider calls');
    const desktopRoot=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-pip-memory-desktop-'));
    try {await desktopClose(desktopRoot,[]);} finally {await fs.rm(desktopRoot,{force:true,recursive:true,maxRetries:5,retryDelay:150});}
  } finally {
    if(f)await f.context.close();
    await fs.rm(root,{force:true,recursive:true,maxRetries:5,retryDelay:150});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
