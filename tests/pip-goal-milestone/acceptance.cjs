// Real browser composer, existing turn classifier/allowlist and local Workspace persistence.
// The loopback page intercepts only synthetic classifier/provider transport; no credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PIP_GOAL_MILESTONE_ORIGIN || 'http://127.0.0.1:4462';
const goalTitle = 'Proportional fixture goal';
const manualTitle = 'Independent manual fixture goal';
const title = 'New unfinished checkpoint';
const manualMilestone = 'Optional fixed-target checkpoint';
const date = '2028-03-11';
const id = 'fixture-meter';
const manual = 'fixture-manual';
const prompt = 'Add the milestone "' + title + '" due ' + date + ' to my goal "' + goalTitle + '".';
const manualPrompt = 'Add the milestone "' + manualMilestone + '" to my goal "' + manualTitle + '".';
const readOnly = 'How can I add the milestone "' + title + '" to "' + goalTitle + '"?';
const statusPath = '/api/study-assistant/status';
const chatPath = '/api/study-assistant/chat';
const arm = (goalId = id, label = title) => ({type:'action', action:'add_goal_milestone',
  arguments:{goalId, title:label, date}});
const button = (p, name) => p.getByRole('button', {name, exact: typeof name === 'string'});
const last = p => p.getByLabel('Pip', {exact:true}).last();
const review = p => last(p).getByRole('region', {name:'Confirm workspace change', exact:true});
const goal = (row, key=id) => row?.data.goals.find(item => item.id === key);
const disk = p => p.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('studyflow-browser-workspaces', 1);
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction('account-workspaces', 'readonly');
    const read = tx.objectStore('account-workspaces').get('synthetic-pip-goal-milestone');
    tx.onabort = () => { db.close(); reject(tx.error); };
    tx.oncomplete = () => { db.close(); resolve(read.result); };
  };
}));
async function waitDisk(p, pred, detail) {
  for (let i = 0; i < 120; i++) {
    const saved = await disk(p);
    if (pred(saved)) return saved;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw Error('Timed out reading ' + detail);
}
async function submit(p, text) {
  const box = p.getByRole('textbox', {name:'Message Pip'});
  await box.fill(text);
  await button(p, 'Send message').click();
}
async function liveGoal(p, percent, count, completed) {
  await p.getByRole('heading', {name:'Goal Achievement History', exact:true}).waitFor({state:'visible'});
  const list = button(p.getByRole('group', {name:'Goals view mode'}), 'List');
  if (await list.getAttribute('aria-pressed') !== 'true') await list.click();
  const row = button(p, new RegExp('^(Expand|Collapse) ' + goalTitle + '$')).locator('xpath=../..');
  await row.getByText(percent + '%', {exact:true}).waitFor({state:'visible'});
  await row.getByText(new RegExp('^' + count + '(?: milestones)?$')).waitFor({state:'visible'});
  await row.getByText(completed ? 'Completed' : 'In progress', {exact:true}).waitFor({state:'visible'});
  await p.getByRole('heading', {name:'Goal Achievement History'}).locator('xpath=../..')
    .getByText(goalTitle, {exact:true}).waitFor({state: completed ? 'visible' : 'detached'});
}
const goalsOnly = row => ({goals:row.data.goals, tasks:row.data.tasks,
  receipts:row.data.pipWriteReceipts ?? {}, xpPoints:row.data.xpPoints});
async function main() {
  assert.match(origin, /^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'studyflow-pip-goal-'));
  let ctx;
  let reply = arm();
  let intents = 0, proposals = 0, refused = 0;
  const faults = [];
  const wire = events => ({ contentType:'application/x-ndjson',
    body:[...events,{type:'done'}].map(event => JSON.stringify(event)).join('\n')+'\n' });
  const launch = async () => {
    ctx = await chromium.launchPersistentContext(profile, {
      executablePath:process.env.PIP_CHROMIUM, args:['--no-sandbox'],
      timezoneId:'UTC', viewport:{width:1440,height:950}, serviceWorkers:'block',
    });
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === statusPath) return route.fulfill({json:{geminiConfigured:true}});
      if (!url.pathname.startsWith('/api/')) return route.fallback();
      if (url.pathname !== chatPath) { faults.push(url.pathname); return route.abort(); }
      const req = route.request().postDataJSON();
      if (req.prompt.startsWith('Generate 2 or 3 concise') || req.prompt.startsWith('Write a crisp 3 to 6 word title')) {
        if (req.workspaceActions || req.allowedTools?.length) {
          faults.push('auxiliary request gained write tools'); return route.abort();
        }
        const text = req.prompt.startsWith('Write a crisp') ? 'Synthetic Goals review' : '[]';
        return route.fulfill(wire([{type:'text',text}]));
      }
      if (req.studyGeneration === 'turn_intent') {
        intents++;
        if (req.workspaceActions !== false || req.allowedTools.length || !req.clientContext.includes('add_goal_milestone')) {
          faults.push('classifier gained write tools or lost registered action'); return route.abort();
        }
        const write = req.prompt === prompt || req.prompt === manualPrompt;
        return route.fulfill(wire([{type:'text',text:JSON.stringify({routingText:req.prompt,
          explicitWrite:write, ...(write ? {tool:'add_goal_milestone'} : {}), detailed:false, reminder:'none'})}]));
      }
      if (req.prompt === readOnly) {
        refused++;
        if (req.allowedTools.length || req.workspaceActions) {
          faults.push('question acquired action rights'); return route.abort();
        }
        return route.fulfill(wire([{type:'text',text:'Open Goals and use Add Milestone.'}]));
      }
      if (![prompt,manualPrompt].includes(req.prompt) || !req.workspaceActions ||
          JSON.stringify(req.allowedTools) !== JSON.stringify(['add_goal_milestone'])) {
        faults.push('unexpected request or unapproved tool'); return route.abort();
      }
      proposals++;
      return route.fulfill(wire([reply]));
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(10000);
    await p.clock.setFixedTime(new Date('2028-02-29T12:00:00Z'));
    await p.goto(origin + '/tests/pip-goal-milestone/fixture.html');
    await p.getByTestId('pip-goal-milestone-ready').waitFor({state:'attached'});
    return p;
  };
  try {
    let p = await launch();
    await button(p, 'Fixture Pip').click();
    await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    const seed = await waitDisk(p, row => goal(row)?.current === 100, 'initial workspace');
    await submit(p, prompt);
    if (process.env.CHECK_UNCHANGED_BASE === '1') {
      await last(p).getByText('Added milestone', {exact:false}).first().waitFor({state:'visible'});
      assert.equal(await review(p).count(), 0, 'old flow applies immediately');
      const saved = await waitDisk(p, row => goal(row)?.milestones.length === 3, 'old append');
      assert.equal(goal(saved).current, 100);
      assert.equal(goal(saved).completedAt, goal(seed).completedAt);
      await button(p, 'Fixture Goals').click();
      await liveGoal(p, 100, '2/3', true);
      assert.equal(intents, 1);
      assert.equal(proposals, 1);
      assert.deepEqual(faults, []);
      console.log('BASELINE REPRODUCED: permitted natural-language Pip append immediately saves a third unfinished milestone but leaves 100%, Completed and live Achievement History.');
      return;
    }
    await review(p).waitFor({state:'visible'});
    assert.match(await review(p).innerText(), new RegExp(title + '.*' + goalTitle));
    await review(p).getByText(/100%.*67%/).waitFor({state:'visible'});
    assert.deepEqual(goalsOnly(await disk(p)), goalsOnly(seed), 'not written before consent');
    await button(review(p), 'Cancel').click();
    await last(p).getByText('Cancelled — no changes were made.', {exact:false}).waitFor();
    assert.deepEqual(goalsOnly(await disk(p)), goalsOnly(seed), 'Cancel has no domain or receipt mutation');

    await submit(p, readOnly);
    await last(p).getByText('Open Goals and use Add Milestone.', {exact:true}).waitFor();
    assert.deepEqual(goalsOnly(await disk(p)), goalsOnly(seed), 'how-to is not authority');
    reply = arm('nonexistent-goal');
    await submit(p, prompt);
    await last(p).getByText('No change was saved.', {exact:false}).waitFor();
    assert.equal(await review(p).count(),0);
    assert.deepEqual(goalsOnly(await disk(p)), goalsOnly(seed), 'missing destination has no mutation');

    reply = arm();
    await submit(p, prompt);
    await review(p).waitFor({state:'visible'});
    assert.deepEqual(goalsOnly(await disk(p)), goalsOnly(seed));
    await button(review(p), 'Confirm & Apply').click();
    const link = button(last(p), 'Open Goals');
    await link.waitFor({state:'visible'});
    const saved = await waitDisk(p, row => goal(row)?.milestones.length === 3, 'reopened goal');
    const current = goal(saved);
    assert.equal(current.current,67);
    assert.equal(current.completedAt,undefined);
    assert.deepEqual(current.milestones.slice(0,2),goal(seed).milestones);
    assert.deepEqual(current.milestones[2],{id:current.milestones[2].id,label:title,date,done:false});
    assert.match(current.milestones[2].id,/^ms-/);
    assert.deepEqual(saved.data.goals.filter(g=>g.id !== id),seed.data.goals.filter(g=>g.id !== id));
    assert.deepEqual(saved.data.tasks,seed.data.tasks);
    assert.equal(saved.data.xpPoints,seed.data.xpPoints);
    await link.click();
    await liveGoal(p,67,'2/3',false);
    await ctx.close(); ctx = undefined;
    p = await launch();
    await button(p, 'Fixture Goals').click();
    await liveGoal(p,67,'2/3',false);
    assert.deepEqual(goal(await disk(p)),current);

    await button(p, 'Fixture Pip').click();
    await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    reply = arm(manual, manualMilestone);
    await submit(p,manualPrompt);
    await last(p).getByText('Added milestone', {exact:false}).first().waitFor({state:'visible'});
    assert.equal(await review(p).count(),0,'no confirmation for fixed independent progress');
    const fixed = await waitDisk(p,row=>goal(row,manual)?.milestones.length === 1,'ordinary fixed task-target append');
    assert.equal(goal(fixed,manual).completedAt,goal(seed,manual).completedAt);
    assert.equal(goal(fixed,manual).current,goal(seed,manual).current);
    assert.deepEqual(goal(fixed),current);
    assert.equal(refused,1);
    assert.equal(intents,5);
    assert.equal(proposals,4);
    assert.deepEqual(faults,[]);
    console.log('PASS real Pip permission and approval flow: cancel/read-only/missing goal no mutation, exact target and 67% after cold reopen, fixed target remains immediate and unchanged.');
  } finally {
    await ctx?.close();
    await fs.rm(profile,{recursive:true,force:true});
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
