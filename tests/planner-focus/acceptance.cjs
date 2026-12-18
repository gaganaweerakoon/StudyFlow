// Real Planner, Focus, completion dialog, and browser persistence, using only
// a disposable local profile and synthetic records. No auth or provider calls.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PLANNER_FOCUS_ORIGIN || 'http://127.0.0.1:4173';
const fixture = origin + '/tests/planner-focus/fixture.html';
const start = new Date('2028-02-29T10:00:05Z');
const resumeAt = new Date(start.getTime()+15_000);
const end = new Date(resumeAt.getTime()+120_000);
const title = 'Shared study block';
const button = (loc,name) => loc.getByRole('button',{name,exact:typeof name==='string'});
const state = p => p.getByTestId('focus-fixture-state').textContent().then(JSON.parse);
const disk = p => p.evaluate(() => new Promise((resolve,reject) => {
  const opened = indexedDB.open('studyflow-browser-workspaces',1);
  opened.onerror = () => reject(opened.error);
  opened.onsuccess = () => {
    const db = opened.result;
    const tx = db.transaction('account-workspaces','readonly');
    const req = tx.objectStore('account-workspaces').get('synthetic-planner-focus-browser');
    tx.oncomplete = () => {db.close();resolve(req.result);};
    tx.onabort = () => {db.close();reject(tx.error);};
  };
}));
const expectedNotice = /finish, dismiss or reset the current focus session/i;
const inactiveNotice = /only in-progress blocks can start a linked timer from Planner/i;

async function until(read, check, label) {
  const timeout = Date.now()+9000;
  while (Date.now()<timeout) {
    const data = await read();
    if (check(data)) return data;
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  throw Error('Timed out waiting for '+label);
}

async function planner(p) {
  await button(p,'Fixture planner').click();
  await p.getByRole('tab',{name:/^agenda$/i}).click();
}

function eventRow(p, code) {
  return p.locator('.planner-agenda-row').filter({has:p.getByRole('button',{name:new RegExp(title+'.*'+code,'u')})})
    .filter({has:button(p,'Start focus for '+title)});
}

function action(p, code) {
  return button(eventRow(p,code),'Start focus for '+title);
}

function unchangedDomain(data, baseline) {
  assert.deepEqual(data.tasks,baseline.tasks);
  assert.deepEqual(data.goals,baseline.goals);
  assert.deepEqual(data.calendar ?? data.sessions,baseline.calendar);
}

async function rejectKeepingTimer(p, click, verifyNotice, baseline) {
  const before = await state(p);
  const saved = await disk(p);
  await click();
  await p.getByText(verifyNotice).waitFor();
  const after = await state(p);
  assert.equal(after.route,'planner');
  assert.deepEqual(after.timer,before.timer);
  assert.deepEqual(after.history,before.history);
  unchangedDomain(after,baseline);
  assert.deepEqual(await disk(p),saved,'refused Planner action must not write to the workspace');
}

async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-planner-focus-'));
  const api = [];
  let context;
  async function launch() {
    const c = await chromium.launchPersistentContext(profile,{
      executablePath:process.env.PIP_CHROMIUM,headless:true,args:['--no-sandbox'],
      timezoneId:'UTC',viewport:{width:1350,height:900},serviceWorkers:'block',
    });
    await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.fallback():r.abort());
    await c.route('**/api/**',r=>{api.push(new URL(r.request().url()).pathname);return r.abort();});
    return c;
  }
  async function mount(time) {
    const p = await context.newPage();
    p.setDefaultTimeout(12_000);
    await p.clock.setFixedTime(time);
    await p.goto(fixture);
    await p.getByTestId('focus-fixture-state').waitFor({state:'attached'});
    return p;
  }
  try {
    context = await launch();
    const page = await mount(start);
    await planner(page);
    const initial = await state(page);
    await rejectKeepingTimer(page,()=>button(page,'Start focus for Later study block').click(),inactiveNotice,initial);
    await rejectKeepingTimer(page,()=>button(page,'Start focus for Earlier study block').click(),inactiveNotice,initial);

    await action(page,'PHY').click();
    await button(page,'Pause').waitFor();
    const started = await state(page);
    assert.equal(started.route,'focus');
    assert.equal(started.timer.running,true);
    assert.equal(started.timer.calendarSessionId,'physics-event');
    assert.equal(started.timer.subjectId,'synthetic-physics');
    assert.equal(started.timer.taskTitle,title);
    assert.equal(started.timer.startedAtMs,start.getTime());
    assert.equal(started.timer.totalSeconds,4495);
    assert.equal(started.timer.secondsLeft,4495);
    await until(()=>disk(page),x=>x?.data.focusClock?.timer.calendarSessionId==='physics-event','selected start saved');
    await planner(page);
    await eventRow(page,'MAT').getByText(title,{exact:true}).click();
    // The other Planner entry point must share the very same guard.
    await rejectKeepingTimer(page,()=>button(page,'Start Focus Session').click(),expectedNotice,initial);

    await button(page,'Fixture focus').click();
    await button(page,'Pause').click();
    const paused = await state(page);
    assert.equal(paused.timer.running,false);
    assert.equal(paused.timer.elapsedSeconds,0,'cover pause before first elapsed tick');
    assert.equal(paused.timer.calendarSessionId,'physics-event');
    assert.equal(paused.timer.startedAtMs,start.getTime());
    await until(()=>disk(page),x=>x?.data.focusClock?.timer.running===false,'pause persisted');
    // Change wall clock while paused, so resetting the timestamp on refusal or
    // zero-elapsed Resume would be observable in both state and final receipt.
    await page.clock.setFixedTime(resumeAt);
    await planner(page);
    await rejectKeepingTimer(page,()=>action(page,'MAT').click(),expectedNotice,initial);

    await button(page,'Fixture focus').click();
    await button(page,'Resume').click();
    const resumed = await state(page);
    assert.deepEqual(resumed.timer,{
      ...started.timer,
      phaseStartedAtMs:resumeAt.getTime(),
      lastReconciledAtMs:resumeAt.getTime(),
    },'same event and run start, with the active segment anchored at resume');
    await page.clock.setFixedTime(end);
    await until(()=>state(page),s=>s.timer.elapsedSeconds===120,'two minutes of actual timer progress');
    await button(page,'Complete session and rate focus').click();
    await page.getByRole('heading',{name:'Session Complete',exact:true}).waitFor();
    await button(page,'Rate focus 4 out of 5').click();
    await button(page,'Save & Start Break').click();
    const written = await until(()=>disk(page),x=>x?.data.focusHistory.length===1,'one durable focus receipt');
    const completion = written.data.focusHistory[0];
    assert.deepEqual({
      id:completion.calendarSessionId, subject:completion.subjectId,title:completion.taskTitle,
      startedAt:completion.startedAtMs, endedAt:completion.endedAtMs,
      duration:completion.durationMinutes, quality:completion.qualityRating,
    },{
      id:'physics-event',subject:'synthetic-physics',title,
      startedAt:start.getTime(),endedAt:end.getTime(),duration:2,quality:4,
    });
    assert.equal(written.data.focusClock.timer.phase,'break');
    unchangedDomain(written.data,initial);
    await planner(page);
    await rejectKeepingTimer(page,()=>action(page,'MAT').click(),expectedNotice,initial);

    // An entirely separate Chromium process reopens the same disposable profile.
    await context.close();
    context = await launch();
    const reopened = await mount(end);
    const reread = await disk(reopened);
    assert.deepEqual(reread,written);
    assert.equal((await state(reopened)).history.length,1);
    await button(reopened,'Fixture focus').click();
    await reopened.getByRole('tab',{name:/^Recent/u}).click();
    await reopened.getByText(title,{exact:true}).last().waitFor();
    assert.equal(await reopened.getByRole('heading',{name:'Session Complete',exact:true}).count(),0);
    assert.deepEqual(api,[]);
    console.log('PASS: chosen Physics event/remaining time, no early or late substitution, active/zero-elapsed paused/break refusal, exact one completion and unchanged workspace after full browser reopen.');
  } finally {
    await context?.close().catch(()=>{});
    await fs.rm(profile,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
