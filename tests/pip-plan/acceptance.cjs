const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PLAN_ORIGIN || 'http://127.0.0.1:4850';
const baseline = process.env.PLAN_BASELINE === '1';
const day = '2028-06-05', next = '2028-06-06';
const button = (host, name) => host.getByRole('button', { name, exact: true });
const reply = page => page.getByRole('article', { name:'Pip', exact:true }).last();
const review = page => reply(page).getByRole('region', { name:'Review and approve proposed changes', exact:true });
const state = page => page.getByTestId('plan-state').textContent().then(JSON.parse);
const disk = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('studyflow-browser-workspaces', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result, tx = db.transaction('account-workspaces');
    const row = tx.objectStore('account-workspaces').get('synthetic-pip-exact-plan');
    tx.onabort = () => { db.close(); reject(tx.error); };
    tx.oncomplete = () => { db.close(); resolve(row.result.data); };
  };
}));
const domain = ({ sessions, legacyArchive, removedOccurrences, pipWriteReceipts, tasks }) =>
  ({ sessions, legacyArchive, removedOccurrences, pipWriteReceipts, tasks });
async function until(fetch, test, label) {
  for (let i = 0; i < 120; i++) {
    const value = await fetch();
    if (test(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('Timed out waiting for ' + label);
}
const event = (title, startHour, date = day, durationHours = 0.25) =>
  ({ title, date, startHour, durationHours, subjectId:'chem', blockType:'study' });
const action = (...events) => ({ type:'action', action:'create_events', arguments:{ events } });
const ndjson = events => ({
  contentType:'application/x-ndjson', body:[...events, { type:'done' }].map(item => JSON.stringify(item)).join('\n') + '\n',
});
async function mount(browser, held = false) {
  const profile = await browser.newContext({ timezoneId:'America/New_York', locale:'en-US',
    viewport:{width:1440,height:1000}, serviceWorkers:'block' });
  let payload = [];
  const posts = [];
  await profile.route('**/*', async route => {
    const incoming = route.request(), url = new URL(incoming.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/study-assistant/status') return route.fulfill({ json:{geminiConfigured:true} });
    if (!url.pathname.startsWith('/api/')) return route.fallback();
    if (url.pathname !== '/api/study-assistant/chat') return route.abort();
    const request = incoming.postDataJSON();
    if (request.prompt.startsWith('Generate 2 or 3 concise') || request.prompt.startsWith('Write a crisp 3 to 6 word title'))
      return route.fulfill(ndjson([{ type:'text', text:'[]' }]));
    posts.push(request);
    return route.fulfill(ndjson(payload));
  });
  const page = await profile.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2028-02-29T16:00:00Z'));
  await page.goto(origin + '/tests/pip-plan/fixture.html' + (held === 'ambiguity' ? '?ambiguity' : held ? '?hold' : ''));
  await page.getByRole('combobox', { name: 'Select chat model' }).waitFor({ state:'attached' });
  const send = async (...envelopes) => {
    payload = envelopes;
    const count = posts.length;
    const articles = await page.locator('article').count();
    await page.getByRole('textbox', { name:'Message Pip' }).fill('/plan @Chemistry Plan exact study sessions in June');
    await button(page,'Send message').click();
    await until(() => page.locator('article').count(), value => value === articles + 2, 'new review turn');
    await review(page).waitFor();
    assert.equal(posts.length, count + 1);
    assert.deepEqual(posts.at(-1).allowedTools,['create_events']);
  };
  return { profile,page,send,posts };
}
const approve = (p, count) => button(review(p), 'Approve Selected (' + count + ')');
const visibleNoAdd = (p, pattern=/Nothing added\./u) => reply(p).getByText(pattern).first();
async function denied(p, prior, pattern) {
  await visibleNoAdd(p, pattern).waitFor();
  assert.equal(await button(reply(p),'Open Planner').count(),0);
  assert.doesNotMatch(await reply(p).innerText(),/Private |Scheduled [1-9]/u);
  assert.deepEqual(domain(await disk(p)), prior);
}
async function fresh(test, browser, held=false) {
  const context = await mount(browser,held);
  try { await test(context); }
  finally { await context.profile.close(); }
}
async function runBaseline(browser) {
  await fresh(async ({page:p,send}) => {
    const d = domain(await disk(p));
    assert.equal((await state(p)).projected.some(([,date]) => date === day),false);
    await send(action(event('Baseline physics collision',9.25),event('Baseline overnight collision',0.5)));
    await approve(p,2).click();
    await button(reply(p),'Open Planner').waitFor();
    const saved = await until(() => disk(p),data => data.sessions.length === d.sessions.length + 2,'old conflicting writes');
    assert.equal(saved.sessions.filter(row => row.title.startsWith('Baseline ')).length,2);
    console.log('RED: real /plan approved both far unprojected Physics recurrence and preceding-night protected sleep overlaps.');
  },browser);
  await fresh(async ({page:p,send}) => {
    const prior = domain(await disk(p));
    await send(action(event('Earlier free envelope',17)),action(event('Later selected conflicting envelope',17)));
    await approve(p,2).click();
    const saved = await until(() => disk(p),data => data.sessions.some(row=>row.title==='Earlier free envelope'),'old earlier mixed write');
    assert.ok(!saved.sessions.some(row=>row.title==='Later selected conflicting envelope'));
    assert.equal(saved.sessions.length,prior.sessions.length+1);
    console.log('RED: multiple selected /plan envelopes apply first then reject actually conflicting second, leaving a partial write.');
  },browser);
}
async function runCandidate(browser) {
  await fresh(async ({page:p,send}) => {
    const prior = domain(await disk(p));
    for (const [title, time, date] of [
      ['Physics selected collision',9.25,day], ['Earlier sleep selected collision',0.5,day],
      ['Actual moved archive occurrence',13,next], ['Actual moved saved occurrence',14,next],
    ]) {
      await send(action(event(title,time,date),event('Nonconflicting companion selection',17,date)));
      assert.deepEqual(domain(await disk(p)),prior,'proposal alone never writes');
      await approve(p,2).click();
      await denied(p,prior);
      assert.equal((await state(p)).projected.some(([,d])=>d===day),false,'approval did not move Planner projection');
    }
    console.log('PASS exact far other-subject recurrence, preceding overnight, moved/canonical occurrences deny all selected rows with no disk/review receipt.');
  },browser);
  await fresh(async ({page:p,send}) => {
    const prior = domain(await disk(p));
    await send(action(event('Duplicate one',17),event('Duplicate two',17)));
    await approve(p,2).click();
    await denied(p,prior);

    await send(action(event('Earlier free envelope',17)),action(event('Later selected conflicting envelope',17)));
    await approve(p,2).click();
    await denied(p,prior,/Approve one calendar batch at a time/u);

    await send(action(event('Cancelled no write',17)));
    await button(review(p),'Cancel').click();
    await reply(p).getByText(/Cancelled.*no changes were made/u).waitFor();
    assert.deepEqual(domain(await disk(p)),prior);
    await send(action(event('Unselected envelope',17)),action(event('Sole selected envelope',17)));
    await review(p).getByRole('checkbox',{name:/Unselected envelope/u}).uncheck();
    await approve(p,1).click();
    await reply(p).getByText('Scheduled 1 calendar session.',{exact:true}).waitFor();
    const one = await until(() => disk(p),data => data.sessions.length === prior.sessions.length + 1,'one selected envelope saved');
    assert.equal(one.sessions.filter(row=>row.title==='Sole selected envelope').length,1);
    assert.ok(!one.sessions.some(row=>row.title==='Unselected envelope'));
    console.log('PASS selected duplicates and multiple envelopes refuse with zero writes; one selected envelope succeeds; Cancel zero.');
  },browser);
  for (const [change, start, title] of [
    ['Fixture insert late blocker',15,'Inserted while history was saving'],
    ['Fixture move late blocker',16,'Moved while history was saving'],
  ]) {
    await fresh(async ({page:p,send}) => {
      await send(action(event(title,start),event('Other selected must remain absent',17)));
      // Hold actual applyEdit's existing async history persistence boundary; the
      // normal browser workspace writer and actual edit actions are not mocked.
      await p.evaluate(() => window.fixtureHistoryHold.arm());
      await approve(p,2).click();
      await p.waitForFunction(() => window.fixtureHistoryHold.reached());
      await button(p,change).click();
      const latest = await until(() => disk(p),data => data.sessions.some(row =>
        row.date===day && row.startHour===start && row.title.startsWith('Private ')),'late blocker committed before approval continued');
      await p.evaluate(() => window.fixtureHistoryHold.release());
      await denied(p,domain(latest));
    },browser,true);
  }
  console.log('PASS late genuine committed insertion and move during the history fold are rechecked before approving.');
  await fresh(async ({page:p,send}) => {
    const prior = domain(await disk(p));
    assert.equal(prior.sessions.filter(row=>row.id==='duplicate-stable-id').length,2);
    await button(p,'Fixture open busy June date').click();
    await p.getByRole('region',{name:'Selected session details',exact:true})
      .getByRole('heading',{name:'Private duplicate saved first',exact:true}).waitFor();
    await button(p,'Fixture back to Pip').click();
    await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
    for (const [title, start, date] of [
      ['Ambiguous saved interval on original day',15,day], ['Ambiguous saved interval on next day',16,next],
      ['First ambiguous legacy time',18,day], ['Second ambiguous legacy time',19,day],
    ]) {
      await send(action(event(title,start,date),event('Otherwise free sibling',20,date)));
      await approve(p,2).click();
      await denied(p,prior);
    }
    await send(action(event('Exact adjacent to ambiguous saved',15.5),event('Exact adjacent to ambiguous legacy',18.5)));
    await approve(p,2).click();
    await reply(p).getByText('Scheduled 2 calendar sessions.',{exact:true}).waitFor();
    const saved = await until(() => disk(p),data=>data.sessions.length===prior.sessions.length+2,'valid adjacent occupancy saved');
    assert.deepEqual(saved.sessions.slice(-2).map(row=>row.title),['Exact adjacent to ambiguous saved','Exact adjacent to ambiguous legacy']);
    console.log('PASS visible duplicate saved and generated IDs remain busy without leaking their titles; exact adjacent slots remain free.');
  },browser,'ambiguity');
  await fresh(async ({page:p,send}) => {
    const prior = domain(await disk(p));
    await send(action(
      event('Unchecked real conflict',9.25), event('Exact adjacent after recurring',10),
      event('Cancelled original slot',11), event('Deleted original slot',12),
      event('Moved archive original slot',13), event('Moved persisted original slot',14),
    ));
    await review(p).getByRole('checkbox',{name:/Unchecked real conflict/u}).uncheck();
    await approve(p,5).click();
    const open = button(reply(p),'Open Planner');
    await open.waitFor();
    await reply(p).getByText('Scheduled 5 calendar sessions.', { exact:true }).waitFor();
    const saved = await until(() => disk(p),data => data.sessions.length === prior.sessions.length+5,'accepted exact additions persisted');
    const added = saved.sessions.filter(row => !prior.sessions.some(old=>old.id===row.id));
    assert.deepEqual(added.map(({title,date,startHour,subjectId})=>[title,date,startHour,subjectId]),[
      ['Exact adjacent after recurring',day,10,'chem'],['Cancelled original slot',day,11,'chem'],
      ['Deleted original slot',day,12,'chem'],['Moved archive original slot',day,13,'chem'],
      ['Moved persisted original slot',day,14,'chem'],
    ]);
    assert.equal(new Set(added.map(row=>row.id)).size,5);
    assert.deepEqual(saved.legacyArchive,prior.legacyArchive);
    assert.deepEqual(saved.removedOccurrences,prior.removedOccurrences);
    await open.click();
    const details = p.getByRole('region',{name:'Selected session details',exact:true});
    await details.getByRole('heading',{name:added[0].title,exact:true}).waitFor();
    await details.getByText(/Mon, Jun 5, 2028/u).first().waitFor();
    await p.reload();
    await p.getByRole('textbox',{name:'Message Pip'}).waitFor();
    const reloaded = await disk(p);
    assert.deepEqual(domain(reloaded),domain(saved));
    const history=p.locator('.pip-history-list button.pip-history-thread');
    if(!await history.count())await button(p,'Toggle chat history').click();
    await history.nth(1).click();
    await button(reply(p),'Open Planner').click();
    await details.getByRole('heading',{name:added[0].title,exact:true}).waitFor();
    assert.deepEqual(domain(await disk(p)),domain(saved),'reopen/navigation never re-applied the plan');
    console.log('PASS reviewed subset saved once; half-open adjacency/cancelled/deleted/moved original slots eligible; exact June Planner link works before and after reload.');
  },browser);
}
async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser = await chromium.launch({args:['--no-sandbox']});
  try { await (baseline ? runBaseline : runCandidate)(browser); }
  finally { await browser.close(); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
