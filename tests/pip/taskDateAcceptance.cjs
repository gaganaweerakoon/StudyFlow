// Real AssistantChat/AppProvider against the existing disposable browser fixture.
// No provider, user workspace, or remote service is used.
const assert = require('node:assert/strict');

const PHYS = 'task-phys-newton', MATHS = 'qa-maths-same-title';
const OTHER = 'qa-phys-other', TITLE = 'Same synthetic worksheet';
const OLD = '2026-12-03', MATHS_DATE = '2026-12-04', NEW = '2026-12-09';
const PROMPT = `Move the @Physics task "${TITLE}" to ${NEW}.`;

const subject = (id, name) => ({ id, name, code:name, color:'#2453fa', units:[], chapters:[], archived:false });
const task = (id, subjectId, dueDate, title) => ({
  id, title, subjectId, dueDate, dueLabel:dueDate, status:'todo',
  priority:'medium', estimatedMinutes:30, description:'', subtasks:[],
});
const seed = collision => ({
  theme:'light', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[subject('sub-physics','Physics'),subject('sub-cmaths','Maths')],
  tasks:[task(MATHS,'sub-cmaths',MATHS_DATE,collision?TITLE:'Unrelated Maths worksheet'),
    task(PHYS,'sub-physics',OLD,TITLE),task(OTHER,'sub-physics',MATHS_DATE,'Unrelated Physics worksheet')],
  notes:[{id:'qa-unrelated-note',title:'Unrelated private fixture note',content:'STUDYFLOW_NOTE_CANARY',subjectId:'sub-cmaths',updatedAt:OLD}],
  sessions:[],goals:[],folders:[],exams:[],quizzes:[],decks:[],flashcards:[],
  focusHistory:[],challenges:[],xpPoints:0,notifications:[],
});
const ndjson = events => ({
  contentType:'application/x-ndjson', body:events.map(event=>JSON.stringify(event)).join('\n')+'\n',
});

async function fixture(browser, origin, name, collision = true) {
  const context = await browser.newContext({ timezoneId:'UTC', viewport:{width:1120,height:900}, serviceWorkers:'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const key = `bound_task_ws_${name}`;
  const proposed = [];
  const faults = [];
  await page.addInitScript(({ key, value }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(value));
  }, {key,value:seed(collision)});
  await page.clock.setFixedTime(new Date('2026-12-04T07:00:00Z'));
  let response = [{type:'action',action:'update_task',arguments:{id:PHYS,date:NEW}}];
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.fallback() : route.abort());
  await page.route('**/api/**',route=>{
    const pathname = new URL(route.request().url()).pathname;
    if (pathname==='/api/study-assistant/status') return route.fulfill({json:{geminiConfigured:true}});
    if (pathname!=='/api/study-assistant/chat') { faults.push(pathname); return route.abort(); }
    const req=route.request().postDataJSON();
    if (req.prompt?.startsWith('Generate 2 or 3 concise'))
      return route.fulfill(ndjson([{type:'text',text:'[]'},{type:'done'}]));
    if (req.prompt !== 'Propose the provided task due date change for StudyFlow.' || req.studyGeneration) {
      faults.push('unexpected classifier, title, or generic chat request');
      return route.abort();
    }
    proposed.push(req);
    return route.fulfill(ndjson([...response,{type:'done'}]));
  });
  await page.goto(`${origin}/tests/pip/bound-task-fixture.html?session=${name}`);
  const box = page.getByRole('textbox',{name:'Message Pip'});
  await page.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
  await box.waitFor({state:'visible'});
  const issue = async (prompt = PROMPT) => {
    await box.fill(prompt);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
  };
  const state = async () => JSON.parse(await page.getByTestId('workspace-state').textContent());
  const saved = () => page.evaluate(key => localStorage.getItem(key),key);
  await page.getByRole('button',{name:'Materialize fixture snapshot',exact:true}).click();
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key)??'null')?.focusClock,key);
  const last = () => page.getByLabel('Pip',{exact:true}).last();
  const review = () => last().getByRole('region',{name:'Confirm workspace change',exact:true});
  return {context,page,box,issue,state,saved,last,review,proposed,
    setResponse: next=>{response=next;}, expectPrivateScope() {
      assert.deepEqual(faults,[]);
      for(const req of proposed) {
        assert.deepEqual(req.allowedTools,['update_task']);
        assert.deepEqual(req.history,[]);
        assert.equal(req.workspaceActions,true);
        assert.equal(req.documents,undefined);
        assert.equal(req.image,undefined);
        assert.deepEqual(JSON.parse(req.context),{task:{
          id:PHYS,title:TITLE,subject:'Physics',previousDate:OLD,requestedDate:NEW,
        }});
        assert.doesNotMatch(JSON.stringify(req),/qa-maths|qa-phys-other|STUDYFLOW_NOTE_CANARY/);
      }
    }};
}

const validProposal = [{type:'action',action:'update_task',arguments:{id:PHYS,date:NEW}}];
const changed = before => ({...before,tasks:before.tasks.map(row=>row.id===PHYS?{...row,dueDate:NEW,dueLabel:NEW}:row)});

async function checkCollision(browser, origin) {
  const f=await fixture(browser,origin,'task-date-collision');
  try {
    const before=await f.state();
    const diskBefore=await f.saved();
    for(const proposed of [
      [{type:'action',action:'update_task',arguments:{id:MATHS,date:NEW}}],
      [{type:'action',action:'update_task',arguments:{id:PHYS,date:MATHS_DATE}}],
      [{type:'action',action:'update_task',arguments:{id:PHYS,date:NEW,priority:'high'}}],
      [...validProposal,...validProposal],
    ]) {
      f.setResponse([{type:'text',text:'Unsafe success description from fixture'},...proposed]);
      await f.issue();
      await f.last().getByText('No change was saved. Pip could not verify the task or due date.',{exact:false}).waitFor();
      assert.equal(await f.review().count(),0);
      assert.doesNotMatch(await f.last().innerText(),/Unsafe success description/);
      assert.deepEqual(await f.state(),before);
      assert.equal(await f.saved(),diskBefore);
    }
    f.setResponse(validProposal);
    await f.issue();
    await f.review().waitFor();
    assert.match(await f.review().innerText(),new RegExp(`${TITLE}.*Physics.*${OLD} → ${NEW}`));
    assert.deepEqual(await f.state(),before);
    assert.equal(await f.saved(),diskBefore);
    await f.review().getByRole('button',{name:'Cancel',exact:true}).click();
    await f.last().getByText('Cancelled — no changes were made.',{exact:false}).waitFor();
    assert.deepEqual(await f.state(),before);
    assert.equal(await f.saved(),diskBefore);

    await f.issue();
    await f.review().waitFor();
    assert.deepEqual(await f.state(),before);
    await f.review().getByRole('button',{name:'Confirm & Apply',exact:true}).click();
    const link=f.last().getByRole('button',{name:'Open task',exact:true});
    await link.waitFor();
    assert.match(await f.last().innerText(),new RegExp(`Moved.*${TITLE}.*Physics.*${OLD}.*${NEW}`));
    assert.deepEqual(await f.state(),changed(before));
    assert.deepEqual(JSON.parse(await f.saved()),changed(JSON.parse(diskBefore)));
    assert.equal(await f.review().count(),0);
    await link.click();
    assert.deepEqual(JSON.parse(await f.page.getByTestId('command-destination').textContent()),{
      route:'tasks',task:{scope:'all',subjectId:'sub-physics',taskId:PHYS},
    });
    await f.page.waitForFunction(() => {
      const raw = localStorage.getItem('studyflow.assistant.conversations.v1.bound-task-task-date-collision');
      return JSON.parse(raw ?? '[]').some(chat=>chat.messages.some(row=>row.actionLinks?.some(link=>link.itemId==='task-phys-newton')));
    });
    await f.page.reload();
    await f.box.waitFor({state:'visible'});
    const threads = f.page.locator('.pip-history-list button.pip-history-thread');
    if (!(await threads.count())) await f.page.getByRole('button',{name:'Toggle chat history',exact:true}).click();
    await threads.filter({hasText:/Move the @Physics task/}).first().click();
    await f.last().getByRole('button',{name:'Open task',exact:true}).waitFor();
    assert.deepEqual(await f.state(),changed(before));
    const calls=f.proposed.length;
    const committed=await f.saved();
    await f.issue();
    await f.page.getByText('Nothing changed. This task already shows that due date in StudyFlow.',{exact:true}).waitFor();
    assert.equal(f.proposed.length,calls,'no-op replay is refused without a model request');
    assert.equal(await f.saved(),committed);
    assert.equal(calls,6);
    await f.page.getByRole('button',{name:'Delete Newton task',exact:true}).click();
    await f.last().getByRole('button',{name:'Open task',exact:true}).click();
    assert.match(await f.page.getByTestId('fixture-toasts').textContent(),/This task is no longer available in the original subject/);
    assert.equal(JSON.parse(await f.page.getByTestId('command-destination').textContent()).route,'assistant');
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkStale(browser,origin) {
  const f=await fixture(browser,origin,'task-date-stale');
  try {
    await f.issue();
    await f.review().waitFor();
    await f.page.getByRole('button',{name:'Move Newton task to Maths',exact:true}).click();
    const moved=await f.state();
    assert.equal(moved.tasks.find(row=>row.id===PHYS).subjectId,'sub-cmaths');
    await f.review().getByRole('button',{name:'Confirm & Apply',exact:true}).click();
    await f.page.locator('.pip-notice').filter({hasText:'This task or its due date has changed since the request.'}).waitFor();
    assert.equal(await f.last().getByRole('button',{name:'Open task',exact:true}).count(),0);
    assert.deepEqual(await f.state(),moved,'stale review must not change any workspace records');
    assert.equal(f.proposed.length,1);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkUnique(browser,origin) {
  const f=await fixture(browser,origin,'task-date-unique',false);
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.issue(PROMPT.replace(NEW,OLD));
    await f.page.getByText('Nothing changed. This task already shows that due date in StudyFlow.',{exact:true}).waitFor();
    assert.equal(f.proposed.length,0);
    assert.equal(await f.saved(),diskBefore);
    await f.issue();
    await f.last().getByRole('button',{name:'Open task',exact:true}).waitFor();
    assert.equal(await f.review().count(),0,'a clear unique explicit request keeps the ordinary approval policy');
    assert.deepEqual(await f.state(),changed(before));
    assert.deepEqual(JSON.parse(await f.saved()),changed(JSON.parse(diskBefore)));
    assert.equal(f.proposed.length,1);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkInherited(browser,origin) {
  const f=await fixture(browser,origin,'task-date-inherited',false);
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.issue('/tasks @Physics');
    await f.last().getByRole('link',{name:TITLE,exact:true}).waitFor();
    assert.equal(f.proposed.length,0);
    await f.issue(`Move the task "${TITLE}" to ${NEW}.`);
    await f.review().waitFor();
    assert.match(await f.review().innerText(),new RegExp(`${TITLE}.*Physics.*${OLD} → ${NEW}`));
    await f.review().getByRole('button',{name:'Cancel',exact:true}).click();
    await f.last().getByText('Cancelled — no changes were made.',{exact:false}).waitFor();
    assert.deepEqual(await f.state(),before);
    assert.equal(await f.saved(),diskBefore);
    assert.equal(f.proposed.length,1);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkSaveFailure(browser,origin) {
  const f=await fixture(browser,origin,'task-date-save-failure',false);
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.page.evaluate(()=>sessionStorage.setItem('bound-task-fixture-fail-save','1'));
    await f.issue();
    await f.last().getByText('Changes are visible in StudyFlow, but saving failed.',{exact:false}).waitFor();
    assert.equal(await f.last().getByRole('button',{name:'Open task',exact:true}).count(),0);
    assert.deepEqual(await f.state(),changed(before));
    assert.equal(await f.saved(),diskBefore);
    assert.equal(f.proposed.length,1);
    await f.page.evaluate(()=>sessionStorage.removeItem('bound-task-fixture-fail-save'));
    await f.last().getByRole('button',{name:'Retry saving',exact:true}).click();
    await f.last().getByRole('button',{name:'Open task',exact:true}).waitFor();
    assert.equal(f.proposed.length,1,'save retry must not run a model request or choose a new target');
    assert.deepEqual(JSON.parse(await f.saved()),changed(JSON.parse(diskBefore)));
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function holdReplacement(f) {
  await f.page.getByRole('button',{name:'Hold synthetic workspace replacement',exact:true}).click();
  await f.page.waitForFunction(() => sessionStorage.getItem('bound-task-hold-replacement') === 'held');
  return f.page.evaluate(() => sessionStorage.getItem('bound-task-fixture-writer-count'));
}

async function checkFulfilledNoWrite(browser,origin) {
  const f=await fixture(browser,origin,'task-date-deferred',false);
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.page.getByRole('button',{name:'Hold synthetic non-replacing save lane',exact:true}).click();
    await f.page.waitForFunction(() => sessionStorage.getItem('bound-task-save-lane') === 'held');
    const started=await f.page.evaluate(() => sessionStorage.getItem('bound-task-fixture-writer-count'));
    await f.issue();
    const pendingText='Pip could not confirm the task due date was saved.';
    await f.last().getByText(pendingText,{exact:false}).waitFor();
    assert.equal(await f.last().getByRole('button',{name:'Open task',exact:true}).count(),0);
    assert.deepEqual(await f.state(),changed(before),'this distinguishes the optimistic React update');
    assert.equal(await f.saved(),diskBefore,'a fulfilled but deferred ordinary save may not count as durable');
    assert.equal(await f.page.evaluate(()=>sessionStorage.getItem('bound-task-fixture-writer-count')),started);
    await f.last().getByRole('button',{name:'Retry saving',exact:true}).click();
    await f.page.locator('.pip-notice').filter({hasText:pendingText}).waitFor();
    assert.equal(f.proposed.length,1,'a deferred retry must not send another proposal');
    assert.equal(await f.last().getByRole('button',{name:'Open task',exact:true}).count(),0);
    assert.equal(await f.saved(),diskBefore);
    assert.equal(await f.page.evaluate(()=>sessionStorage.getItem('bound-task-fixture-writer-count')),started);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkReplacementInvalidatesReview(browser,origin) {
  const f=await fixture(browser,origin,'task-date-replacement-stale');
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.issue();
    await f.review().waitFor();
    const started=await holdReplacement(f);
    await f.review().getByRole('button',{name:'Confirm & Apply',exact:true}).click();
    await f.page.locator('.pip-notice').filter({hasText:'This task or its due date has changed since the request.'}).waitFor();
    assert.equal(await f.last().getByRole('button',{name:'Open task',exact:true}).count(),0);
    assert.deepEqual(await f.state(),before,'an already-visible binding cannot cross a replacement generation even if its task is indistinguishable');
    assert.equal(await f.saved(),diskBefore);
    assert.equal(await f.page.evaluate(()=>sessionStorage.getItem('bound-task-fixture-writer-count')),started);
    assert.equal(f.proposed.length,1);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function checkCaptureDuringRestore(browser,origin) {
  const f=await fixture(browser,origin,'task-date-capture-held',false);
  try {
    const before=await f.state(), diskBefore=await f.saved();
    await f.page.getByRole('button',{name:'Hold synthetic in-place restore',exact:true}).click();
    await f.page.waitForFunction(() => sessionStorage.getItem('bound-task-restore-state') === 'held');
    await f.issue();
    await f.page.getByText('The workspace is being restored or replaced.',{exact:false}).waitFor();
    assert.equal(await f.box.inputValue(),PROMPT);
    assert.equal(f.proposed.length,0,'no proposal can bind to the old workspace during a genuine restore');
    assert.deepEqual(await f.state(),before);
    assert.equal(await f.saved(),diskBefore);
    await f.page.getByRole('button',{name:'Release synthetic in-place restore',exact:true}).click();
    await f.page.waitForFunction(() => sessionStorage.getItem('bound-task-restore-state') === 'published');
    const restored = JSON.parse(await f.saved());
    assert.equal(restored.accentColor,'#295aa0','the real restore published a different workspace snapshot');
    assert.deepEqual(restored.tasks,JSON.parse(diskBefore).tasks,'both same-identity task dates remain unchanged across the restore');
    assert.deepEqual((await f.state()).tasks,before.tasks);
    assert.equal(await f.box.inputValue(),PROMPT,'the user must explicitly send a fresh request after restore');
    assert.equal(f.proposed.length,0);
    assert.equal(await f.page.getByRole('button',{name:'Open task',exact:true}).count(),0);
    f.expectPrivateScope();
  } finally { await f.context.close(); }
}

async function runTaskDateAcceptance(browser, origin='http://127.0.0.1:4173') {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  await checkCollision(browser,origin);
  await checkStale(browser,origin);
  await checkUnique(browser,origin);
  await checkInherited(browser,origin);
  await checkSaveFailure(browser,origin);
  await checkFulfilledNoWrite(browser,origin);
  await checkReplacementInvalidatesReview(browser,origin);
  await checkCaptureDuringRestore(browser,origin);
  console.log('PASS: Pip #53 exact proposal, Cancel/Confirm, stale scope/replacement, held restore, durable receipt/reopen, unique replay, deferred and thrown saves.');
}
module.exports={runTaskDateAcceptance};
if(require.main===module) {
  const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
  (async()=>{const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
    try {await runTaskDateAcceptance(browser,process.env.PIP_TASK_DATE_ORIGIN);}
    finally {await browser.close();}
  })().catch(error=>{console.error(error.stack);process.exitCode=1;});
}
