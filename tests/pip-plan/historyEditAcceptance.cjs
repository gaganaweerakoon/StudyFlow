const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.HISTORY_EDIT_ORIGIN || 'http://127.0.0.1:4870';
const baseline = process.env.HISTORY_EDIT_BASELINE === '1';
const historyKey = 'studyflow.assistant.conversations.v1.synthetic-pip-exact-plan';
const day = '2028-06-05';
const oldPrompt = '/tasks @Chemistry open';
const planPrompt = '/plan @Chemistry Schedule the synthetic calendar row';
const title = 'Durable exact calendar canary';
const invalidLocal = '/agenda ' + day;
const invalidRemote = '/explain A synthetic provider failure would erase a later approved action';
const receipt = 'Scheduled 1 calendar session.';
const safeReply = 'Synthetic plain explanation from the permitted latest edit.';
const blockedText = /remove a saved action or pending review/u;
const btn = (p,n) => p.getByRole('button',{name:n,exact:true});
const last = p => p.getByRole('article',{name:'Pip',exact:true}).last();
const review = p => last(p).getByRole('region',{name:'Review and approve proposed changes',exact:true});
const composer = p => p.getByRole('textbox',{name:'Message Pip'});
const editor = p => p.getByRole('textbox',{name:'Edit your message',exact:true});
const notice = p => p.locator('.pip-notice').getByText(blockedText);
const existingRow = (p, text) => p.locator('.pip-row-user').filter({hasText:text});
const readHistory = p => p.evaluate(key=>JSON.parse(localStorage.getItem(key)||'[]'),historyKey);
const writes = p => p.evaluate(()=>window.fixtureHistoryEditWrites());
const workspace = p => p.evaluate(()=>new Promise((resolve,reject)=>{
  const open = indexedDB.open('studyflow-browser-workspaces',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result, tx=db.transaction('account-workspaces');
    const row=tx.objectStore('account-workspaces').get('synthetic-pip-exact-plan');
    tx.oncomplete=()=>{db.close();resolve(row.result);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
const ndjson = events => ({contentType:'application/x-ndjson',
  body:[...events,{type:'done'}].map(event=>JSON.stringify(event)).join('\n')+'\n'});
async function until(fn,test,label){
  for(let i=0;i<130;i++){
    const value=await fn();
    if(test(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out: '+label);
}

async function mount(browser,test){
  const profile=await browser.newContext({timezoneId:'America/New_York',locale:'en-US',
    viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const posts=[];
  await profile.addInitScript(key=>{
    const watched={workspace:0,history:0};
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='account-workspaces')watched.workspace++;
      return put.apply(this,args);
    };
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,body){
      if(this===localStorage&&name===key)watched.history++;
      return write.call(this,name,body);
    };
    window.fixtureHistoryEditWrites=()=>({...watched});
  },historyKey);
  await profile.route('**/*', async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:true}});
    if(!url.pathname.startsWith('/api/'))return route.fallback();
    if(url.pathname!=='/api/study-assistant/chat')return route.abort();
    const payload=request.postDataJSON();
    if(payload.prompt.startsWith('Generate 2 or 3 concise')||payload.prompt.startsWith('Write a crisp 3 to 6 word title'))
      return route.fulfill(ndjson([{type:'text',text:'[]'}]));
    posts.push(payload);
    if(payload.allowedTools?.includes('create_events'))return route.fulfill(ndjson([{
      type:'action', action:'create_events',
      arguments:{events:[{title,date:day,startHour:17,durationHours:0.25,subjectId:'chem'}]},
    }]));
    if(payload.prompt.includes('synthetic provider failure'))return route.fulfill(ndjson([{
      type:'error',status:400,message:'Synthetic historical edit failed',
    }]));
    return route.fulfill(ndjson([{type:'text',text:safeReply}]));
  });
  const page=await profile.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2028-02-29T16:00:00Z'));
  await page.goto(origin+'/tests/pip-plan/fixture.html');
  await page.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
  try{await test(page,posts);}
  finally{await profile.close();}
}

async function send(p,text){
  const before=await p.locator('article').count();
  await composer(p).fill(text);
  await btn(p,'Send message').click();
  await until(()=>p.locator('article').count(),n=>n===before+2,'new exact chat turn');
}
async function seed(p,{approve=true}={}){
  await send(p,oldPrompt);
  await until(()=>readHistory(p),chats=>chats.some(chat=>chat.messages[0]?.text===oldPrompt && chat.messages[1]?.localCommand), "first local tasks reply persisted");
  await send(p,planPrompt);
  await review(p).waitFor();
  await review(p).getByText(title,{exact:false}).waitFor();
  if(!approve){
    const prior=await until(()=>readHistory(p),chats=>chats.some(chat=>
      chat.messages.some(message=>message.commandReview?.raw.length)),'outstanding raw review persisted');
    return prior.find(chat=>chat.messages.some(message=>message.commandReview?.raw.length));
  }
  await btn(review(p),'Approve Selected (1)').click();
  await last(p).getByText(receipt,{exact:true}).waitFor();
  await btn(last(p),'Open Planner').waitFor();
  const prior=await until(()=>readHistory(p),chats=>chats.some(chat=>
    chat.messages.some(message=>message.appliedActions?.includes(receipt))),'verified receipt persisted');
  const chat=prior.find(item=>item.messages.some(message=>message.appliedActions?.includes(receipt)));
  const actionId=chat.messages.find(message=>message.appliedActions?.includes(receipt)).actionLinks[0].itemId;
  assert.ok((await workspace(p)).data.sessions.some(row=>row.id===actionId&&row.title===title));
  return { chat, actionId };
}
async function openEdit(p,original=oldPrompt,correction=invalidLocal){
  await btn(existingRow(p,original),'Edit message').click();
  await editor(p).fill(correction);
}
async function assertBlocked(p,posts,original,correction,keyboard=false){
  await openEdit(p,original,correction);
  const before={history:await readHistory(p),workspace:await workspace(p),writes:await writes(p),posts:posts.length};
  if(keyboard)await editor(p).press('Control+Enter');
  else await btn(p,'Save & Resend').click();
  await notice(p).waitFor();
  assert.equal(await editor(p).inputValue(),correction,'recoverable inline correction, no unexpected send or draft overwrite');
  assert.deepEqual({history:await readHistory(p),workspace:await workspace(p),writes:await writes(p),posts:posts.length},before);
  const editorRow=p.locator('.pip-row-user').filter({has:editor(p)});
  await btn(editorRow,'Cancel').click();
}
async function selectChat(p,title){
  const threads=p.locator('.pip-history-list button.pip-history-thread');
  if(!await threads.count())await btn(p,'Toggle chat history').click();
  await threads.filter({hasText:title}).click();
}
async function openExactPlanner(p,actionId){
  const action=p.getByRole('article',{name:'Pip',exact:true}).filter({hasText:receipt});
  await btn(action,'Open Planner').click();
  const detail=p.getByRole('region',{name:'Selected session details',exact:true});
  await detail.getByRole('heading',{name:title,exact:true}).waitFor();
  await detail.getByText(/Mon, Jun 5, 2028/u).first().waitFor();
  assert.ok((await workspace(p)).data.sessions.some(row=>row.id===actionId&&row.title===title&&row.date===day));
}

async function runBaseline(browser){
  for(const [kind,correction] of [['local',invalidLocal],['provider error',invalidRemote]]){
    await mount(browser,async (p,posts)=>{
      const {chat,actionId}=await seed(p);
      const count=posts.length;
      await openEdit(p,oldPrompt,correction);
      await btn(p,'Save & Resend').click();
      if(kind==='local')await last(p).getByText(/Agenda · 2028-06-05/u).waitFor();
      else await until(()=>Promise.resolve(posts.length),value=>value>count,'historical remote attempt reached synthetic provider');
      await until(()=>readHistory(p),items=>!items.some(row=>row.id===chat.id &&
        row.messages.some(message=>message.actionLinks?.some(link=>link.itemId===actionId))),
        'receipt and exact Planner link removed from saved history');
      assert.ok((await workspace(p)).data.sessions.some(row=>row.id===actionId));
      console.log('RED: '+kind+' edit of a real earlier turn removed the approved chat receipt/link but left the exact scheduled row in IndexedDB.');
    });
  }
}

async function runCandidate(browser){
  await mount(browser, async (p,posts)=>{
    let {chat,actionId}=await seed(p);
    if(!await p.locator('.pip-history-list button.pip-history-thread').count())await btn(p,'Toggle chat history').click();
    await btn(p,'Rename '+chat.title).click();
    await p.getByRole('textbox',{name:'Rename conversation'}).fill('Receipt protection fixture');
    await btn(p,'Save name').click();
    chat=await until(async()=>(await readHistory(p)).find(row=>row.id===chat.id&&row.title==='Receipt protection fixture'),Boolean,'fixture chat renamed through its real history row');
    await btn(p,'New chat').click();
    await send(p,'/help');
    await last(p).getByText(/Type @ to choose a subject/u).waitFor();
    const alternate=await until(async()=>(await readHistory(p)).find(row=>row.id!==chat.id&&row.messages.length===2),Boolean,'other chat persisted');
    await selectChat(p,chat.title);
    await btn(last(p),'Open Planner').waitFor();
    await composer(p).fill('Untouched existing main composer draft');
    await assertBlocked(p,posts,oldPrompt,invalidLocal);
    await assertBlocked(p,posts,oldPrompt,invalidRemote,true);
    await assertBlocked(p,posts,planPrompt,invalidLocal);
    assert.equal(await composer(p).inputValue(),'Untouched existing main composer draft');
    assert.deepEqual((await readHistory(p)).find(row=>row.id===alternate.id),alternate);

    const initialText='/explain Ordinary permitted original';
    await send(p,initialText);
    await last(p).getByText(safeReply,{exact:true}).waitFor();
    const count=posts.length;
    const correction='/explain Ordinary permitted correction';
    await openEdit(p,initialText,correction);
    await btn(p,'Save & Resend').click();
    await until(()=>Promise.resolve(posts.length),n=>n===count+1,'permitted latest correction sent once');
    await last(p).getByText(safeReply,{exact:true}).waitFor();
    await until(()=>readHistory(p),items=>items.find(row=>row.id===chat.id)?.messages.some(m=>m.text===correction),'ordinary correction durably recorded');
    const after=(await readHistory(p)).find(row=>row.id===chat.id);
    assert.deepEqual(after.messages.slice(0,chat.messages.length),chat.messages,'unaffected receipt prefix byte-for-byte unchanged');
    assert.equal(after.messages.length,chat.messages.length+2);
    assert.deepEqual((await readHistory(p)).find(row=>row.id===alternate.id),alternate);

    await p.reload();
    await composer(p).waitFor();
    await selectChat(p,chat.title);
    assert.deepEqual((await readHistory(p)).find(row=>row.id===chat.id),after);
    await openExactPlanner(p,actionId);
    console.log('PASS actual saved action blocks local edit, control-key remote edit, and edited locked own turn; no chat/IndexedDB/provider writes. Safe latest edit keeps receipt prefix; cold Planner opens exact saved row.');
  });
  await mount(browser, async (p,posts)=>{
    const pending=await seed(p,{approve:false});
    await assertBlocked(p,posts,oldPrompt,invalidLocal);
    assert.equal(await review(p).count(),1);
    assert.deepEqual((await readHistory(p)).find(row=>row.id===pending.id),pending);
    await btn(review(p),'Approve Selected (1)').click();
    await last(p).getByText(receipt,{exact:true}).waitFor();
    assert.equal((await workspace(p)).data.sessions.filter(row=>row.title===title).length,1);
    console.log('PASS pending approval remains reviewable, loses nothing on block, and only deliberate approval schedules the row.');
  });
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({args:['--no-sandbox']});
  try{await (baseline?runBaseline:runCandidate)(browser);}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
