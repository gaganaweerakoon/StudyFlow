const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PLAN_ORIGIN || 'http://127.0.0.1:4925';
const red = process.env.EXAM_PLAN_BASELINE === '1';
const day = '2028-06-05';
const button = (host, name) => host.getByRole('button', { name, exact: true });
const reply = p => p.getByRole('article', { name: 'Pip', exact: true }).last();
const review = p => reply(p).getByRole('region', { name: 'Review and approve proposed changes', exact: true });
const approve = (p, count) => button(review(p), 'Approve Selected (' + count + ')');
const state = p => p.getByTestId('plan-state').textContent().then(JSON.parse);
const event = (title, startHour) => ({ title, startHour, date:day, durationHours:0.25, subjectId:'physics', blockType:'study' });
const action = (...events) => ({ type:'action', action:'create_events', arguments:{ events } });
const ndjson = events => ({
  contentType:'application/x-ndjson', body:[...events, { type:'done' }].map(JSON.stringify).join('\n') + '\n',
});
const domain = ({ sessions, exams, legacyArchive, removedOccurrences, pipWriteReceipts, tasks }) =>
  ({ sessions, exams, legacyArchive, removedOccurrences, pipWriteReceipts, tasks });
async function until(read, match, label) {
  for (let i=0;i<130;i++) {
    const result=await read();
    if(match(result))return result;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out waiting for '+label);
}
const disk = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('studyflow-browser-workspaces', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result, tx = db.transaction('account-workspaces');
    const row = tx.objectStore('account-workspaces').get('synthetic-exam-exact-plan');
    tx.onabort = () => { db.close(); reject(tx.error); };
    tx.oncomplete = () => { db.close(); resolve(row.result.data); };
  };
}));

async function fresh(browser, fn, held=false) {
  const profile = await browser.newContext({ timezoneId:'America/New_York', locale:'en-US',
    viewport:{width:1440,height:1050}, serviceWorkers:'block' });
  let payload = [];
  const actions = [], intents = [], unknown = [];
  await profile.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/study-assistant/status') return route.fulfill({ json:{geminiConfigured:true} });
    if (!url.pathname.startsWith('/api/')) return route.fallback();
    if (url.pathname !== '/api/study-assistant/chat') { unknown.push(url.pathname); return route.abort(); }
    const dto = request.postDataJSON();
    if (dto.prompt.startsWith('Generate 2 or 3 concise') || dto.prompt.startsWith('Write a crisp 3 to 6 word title')) {
      assert.notEqual(dto.workspaceActions,true);
      return route.fulfill(ndjson([{ type:'text',text:'[]' }]));
    }
    if (dto.studyGeneration === 'turn_intent') {
      intents.push(dto);
      if (!red) return route.abort();
      return route.fulfill(ndjson([{ type:'text',text:JSON.stringify({
        routingText:dto.prompt,explicitWrite:true,tool:'create_events',detailed:false,reminder:'none',
      }) }]));
    }
    actions.push(dto);
    return route.fulfill(ndjson(payload));
  });
  const p = await profile.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(new Date('2028-02-29T16:00:00Z'));
  await p.goto(origin+'/tests/exam-plan/fixture.html'+(held?'?hold':''));
  await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({ state:'attached' });
  const exams = async()=> {
    if (!(await p.getByRole('heading',{name:'Exams & Assessment Roadmap'}).count()))
      await button(p,'Fixture open Exams').click();
    await p.getByRole('heading',{name:'Exams & Assessment Roadmap'}).waitFor();
  };
  const send = async (...envelopes) => {
    await exams();
    payload=envelopes;
    const count=actions.length;
    await button(p,'Build Prep Plan').click();
    await review(p).waitFor();
    assert.equal(actions.length,count+1,'one expected proposal request');
    assert.deepEqual(actions.at(-1).allowedTools,['create_events']);
    assert.equal(actions.at(-1).workspaceActions,true);
    for (const text of ['QA Chemistry Final','2028-06-20','35% weight','48% ready','QA equilibrium','QA electrochemistry'])
      assert.ok(actions.at(-1).prompt.includes(text),'preserved exam input: '+text);
    return actions.at(-1);
  };
  try {
    await fn({p,exams,send,actions,intents});
    assert.deepEqual(unknown,[]);
    if(!red)assert.deepEqual(intents,[],'canonical plan never uses natural-write intent classifier');
  } finally {await profile.close();}
}
async function blocked(p,before) {
  await p.getByText(/Nothing added\./u).first().waitFor();
  assert.equal(await button(reply(p),'Open Planner').count(),0);
  assert.doesNotMatch(await reply(p).innerText(),/Private |Scheduled [1-9]/u);
  assert.deepEqual(domain(await disk(p)),before);
}
async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br = await chromium.launch({args:['--no-sandbox']});
  try {
    await fresh(br,async ({p,send,intents})=>{
      const before=domain(await disk(p));
      assert.equal((await state(p)).projected.some(([,date])=>date===day),false);
      await send(action(event('Physics recurring collision',9.25),event('Overnight sleep collision',0.5)));
      assert.deepEqual(domain(await disk(p)),before,'preview has not written');
      await approve(p,2).click();
      if(red) {
        assert.equal(intents.length,1);
        await button(reply(p),'Open Planner').waitFor();
        const modified=await until(()=>disk(p),data=>data.sessions.length===before.sessions.length+2,'old conflicting writes');
        assert.equal(modified.sessions.filter(row=>row.date===day).length,2);
        console.log('RED actual Exam button persists both far Physics recurrence and prior-night protected sleep overlaps.');
        return;
      }
      await blocked(p,before);
      console.log('PASS actual Exam shortcut uses reviewed /plan, blocking far cross-subject recurrence and preceding-night protected sleep.');
    });
    if(red)return;

    await fresh(br,async ({p,send})=>{
      await send(action(event('Target blocked after review',15),event('Free sibling must stay absent',17)));
      await p.evaluate(()=>window.fixtureHistoryHold.arm());
      await approve(p,2).click();
      await p.waitForFunction(()=>window.fixtureHistoryHold.reached());
      await button(p,'Fixture insert late blocker').click();
      const latest=await until(()=>disk(p),data=>data.sessions.some(row=>row.date===day&&row.startHour===15),'late blocker commit');
      await p.evaluate(()=>window.fixtureHistoryHold.release());
      await blocked(p,domain(latest));
      console.log('PASS occupancy added after preview, during approval’s existing history wait, blocks the entire selection.');
    },true);

    await fresh(br,async ({p,send,actions})=>{
      const initial=domain(await disk(p));
      await p.getByRole('textbox',{name:'Message Pip'}).fill('/tasks @Physics');
      await button(p,'Send message').click();
      await reply(p).getByText('Tasks · all · Physics · 0',{exact:true}).waitFor();
      const beforeBare=(await p.getByRole('article',{name:'Pip',exact:true}).count());
      await p.getByRole('textbox',{name:'Message Pip'}).fill('/tasks');
      await button(p,'Send message').click();
      await until(()=>p.getByRole('article',{name:'Pip',exact:true}).count(),n=>n===beforeBare+1,'another local turn');
      await reply(p).getByText('Tasks · all · Physics · 0',{exact:true}).waitFor();
      assert.equal(actions.length,0);
      const payload=await send(action(event('Cancelled Chemistry practice',11)));
      assert.match(payload.prompt,/QA Chemistry Final/u);
      await button(review(p),'Cancel').click();
      await reply(p).getByText(/Cancelled.*no changes were made/u).waitFor();
      assert.deepEqual(domain(await disk(p)),initial,'Cancel leaves entire domain unchanged');
      await send(action(event('Unchecked overlap',9.25),event('Exact Chemistry prep',10)));
      await review(p).getByRole('checkbox',{name:/Unchecked overlap/u}).uncheck();
      await approve(p,1).click();
      const open=button(reply(p),'Open Planner');
      await open.waitFor();
      const saved=await until(()=>disk(p),data=>data.sessions.length===initial.sessions.length+1,'one approved session');
      const added=saved.sessions.filter(row=>!initial.sessions.some(old=>old.id===row.id));
      assert.deepEqual(added.map(({title,date,startHour,subjectId})=>[title,date,startHour,subjectId]),
        [['Exact Chemistry prep',day,10,'chem']]);
      assert.deepEqual(saved.exams,initial.exams);
      assert.deepEqual(saved.legacyArchive,initial.legacyArchive);
      assert.deepEqual(saved.removedOccurrences,initial.removedOccurrences);
      await open.click();
      const details=p.getByRole('region',{name:'Selected session details',exact:true});
      await details.getByRole('heading',{name:'Exact Chemistry prep',exact:true}).waitFor();
      await details.getByText(/Mon, Jun 5, 2028/u).first().waitFor();
      await p.reload();
      await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
      assert.deepEqual(domain(await disk(p)),domain(saved));
      let history=p.locator('.pip-history-list button.pip-history-thread');
      if(!await history.count())await button(p,'Toggle chat history').click();
      // Same previously pinned Physics chat, not a second sidebar-created chat.
      await history.nth(1).click();
      await button(reply(p),'Open Planner').click();
      await details.getByRole('heading',{name:'Exact Chemistry prep',exact:true}).waitFor();
      assert.deepEqual(domain(await disk(p)),domain(saved),'cold action link navigates without reapplying');
      assert.equal(actions.length,2);
      console.log('PASS Physics remembered scope and Physics model rows cannot redirect Chemistry; Cancel zero, exact adjacent subset persists and opens after cold reload.');
    });

    await fresh(br,async ({p,exams,actions})=>{
      await exams();
      await p.getByRole('button',{name:/QA Unassigned Final/u}).click();
      await button(p,'Build Prep Plan').click();
      await until(()=>state(p),s=>s.toasts.some(toast=>toast.text==='Choose an active subject for this exam before building a prep plan.'),'unassigned exact-target notice');
      await p.getByRole('button',{name:/QA Chemistry Final/u}).click();
      await button(p,'Fixture archive Chemistry').click();
      await until(()=>state(p),s=>s.archived===true,'selected exam subject archived');
      const toastCount=(await state(p)).toasts.filter(toast=>toast.text==='Choose an active subject for this exam before building a prep plan.').length;
      await button(p,'Build Prep Plan').click();
      await until(()=>state(p),s=>s.toasts.filter(toast=>toast.text==='Choose an active subject for this exam before building a prep plan.').length===toastCount+1,'archived exact-target notice');
      assert.equal(actions.length,0);
      assert.equal(await review(p).count(),0);
      console.log('PASS unassigned/archived exam does not send an unscoped prep plan.');
    });
  } finally { await br.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
