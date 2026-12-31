// Real browser composer, existing turn classifier/allowlist and local Workspace persistence.
// The loopback page intercepts only synthetic classifier/provider transport; no credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.PIP_GOAL_MILESTONE_ORIGIN || 'http://127.0.0.1:4462';
const goalTitle = 'Proportional fixture goal';
const fresh = 'Independent electricity practice';
const late = 'Fresh timed practice';
const queued = 'Last-minute task practice';
const temporaryTitle = 'Temporary standalone goal';
const temporaryPrompt = 'Create a new unassigned goal called "Temporary standalone goal" with two milestones. Do not edit other goals.';
const manualTitle = 'Independent manual fixture goal';
const stepOne = 'Review potential difference';
const stepTwo = 'Solve two circuits';
const goalDeadline = '2028-03-29';
const createPrompt = (name, subject, steps) => 'Create a new goal called "' + name + '" for ' + subject + ', target 50%, due ' + goalDeadline + (steps ? ', with milestones "' + stepOne + '" and "' + stepTwo + '"' : '') + '. Do not edit the existing goal.';
const collision = createPrompt(goalTitle,'Fixture Physics',true);
const shortCollision = createPrompt(goalTitle,'Fixture Physics',false);
const crossSubject = createPrompt(goalTitle,'Fixture Maths',false);
const lateCollision = createPrompt(late,'Fixture Physics',true);
const queuedCollision = createPrompt(queued,'Fixture Physics',true);
const unique = createPrompt(fresh,'Fixture Physics',true);
const requests = new Map([
  [temporaryPrompt,[temporaryTitle,undefined,true]],
  [collision,[goalTitle,'fixture-physics',true]],[shortCollision,[goalTitle,'fixture-physics',false]],
  [crossSubject,[goalTitle,'fixture-maths',false]],[lateCollision,[late,'fixture-physics',true]],[queuedCollision,[queued,'fixture-physics',true]],[unique,[fresh,'fixture-physics',true]],
]);
const statusPath = '/api/study-assistant/status';
const chatPath = '/api/study-assistant/chat';
const id = 'fixture-meter';
const button = (p, name) => p.getByRole('button', {name, exact: typeof name === 'string'});
const last = p => p.getByLabel('Pip', {exact:true}).last();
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
const goalsOnly = row => ({goals:row.data.goals, tasks:row.data.tasks,
  receipts:row.data.pipWriteReceipts ?? {}, xpPoints:row.data.xpPoints});
async function main() {
  assert.match(origin, /^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'studyflow-pip-goal-'));
  let ctx;
  let intents = 0, proposals = 0;
  const faults = [];
  const wire = events => ({ contentType:'application/x-ndjson',
    body:[...events,{type:'done'}].map(event => JSON.stringify(event)).join('\n')+'\n' });
  const launch = async (temporary = false) => {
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
        if (req.workspaceActions !== false || req.allowedTools.length || !req.clientContext.includes('create_goal')) {
          faults.push('classifier gained write tools or lost registered action'); return route.abort();
        }
        const write = requests.has(req.prompt);
        if (!write) faults.push('unexpected classifier request');
        return route.fulfill(wire([{type:'text',text:JSON.stringify({routingText:req.prompt,
          explicitWrite:write, ...(write ? {tool:'create_goal'} : {}), detailed:false, reminder:'none'})}]));
      }
      const args = requests.get(req.prompt);
      if (!args || !req.workspaceActions ||
          JSON.stringify(req.allowedTools) !== JSON.stringify(['create_goal'])) {
        faults.push('unexpected request or unapproved tool'); return route.abort();
      }
      proposals++;
      const [title,subjectId,steps] = args;
      return route.fulfill(wire([{type:'action',action:'create_goal',arguments:{title,subjectId,
        target:50, unit:'%', category:'weekly', deadline:goalDeadline,
        ...(steps ? {milestoneSteps:[{title:stepOne,date:goalDeadline},{title:stepTwo,date:goalDeadline}]} : {}),
      }}]));
    });
    const p = await ctx.newPage();
    p.setDefaultTimeout(10000);
    await p.clock.setFixedTime(new Date('2028-02-29T12:00:00Z'));
    await p.goto(origin + '/tests/pip-goal-milestone/fixture.html?create-goal=1' + (temporary ? '&temporary=1' : ''));
    await p.getByTestId('pip-goal-milestone-ready').waitFor({state:'attached'});
    return p;
  };
  try {
    if (process.env.CHECK_TEMPORARY_PREVIEW === '1') {
      const p = await launch(true);
      await button(p,'Fixture Pip').click();
      await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
      await submit(p,temporaryPrompt);
      const approval = last(p).getByRole('region',{name:'Review and approve proposed changes'});
      await approval.waitFor();
      await button(p,'Create competing temporary goal').click();
      const goals = p.getByTestId('fixture-temporary-goals');
      const snapshot = JSON.parse(await goals.textContent());
      assert.equal(snapshot.filter(goal=>goal.title===temporaryTitle).length,1);
      await button(approval,'Approve Selected (2)').click();
      if (process.env.CHECK_TEMPORARY_STALE_COPY === '1') {
        await last(p).getByText('Applied in this temporary preview.',{exact:true}).waitFor();
        assert.deepEqual(JSON.parse(await goals.textContent()),snapshot);
        console.log('RED non-durable mounted copy claims applied with no goal change.');
        return;
      }
      await last(p).getByText(/No new goal was added/).waitFor();
      assert.deepEqual(JSON.parse(await goals.textContent()),snapshot);
      assert.equal(await last(p).getByText('Applied in this temporary preview.',{exact:true}).count(),0);
      assert.equal(await button(last(p),'Open Goals').count(),0);
      assert.equal(intents,1);
      assert.equal(proposals,1);
      assert.deepEqual(faults,[]);
      console.log('PASS mounted non-durable workspace: approval after competing create refuses without claiming a preview edit.');
      return;
    }
    let p = await launch();
    await button(p, 'Fixture Pip').click();
    await p.getByRole('combobox', { name: 'Select chat model' }).waitFor({state:'attached'});
    const seed = await waitDisk(p, row => goal(row)?.current === 100, 'initial workspace');
    const card = () => last(p).getByRole('region', {name:'Review and approve proposed changes', exact:true});
    const uncheckSecond = async () => card().getByRole('checkbox',{name:new RegExp(stepTwo)}).uncheck();
    if (process.env.CHECK_UNCHANGED_BASE === '1') {
      await submit(p,collision);
      await card().waitFor().catch(async error => {console.error({intents, proposals, faults, body: (await p.locator('body').innerText()).slice(-3500)}); throw error;});
      await card().getByText(/Add goal.*Proportional fixture goal/).waitFor();
      await uncheckSecond();
      await button(card(),'Approve Selected (1)').click();
      await last(p).getByText(/Saved goal/).first().waitFor();
      const updated = await waitDisk(p,row=>goal(row)?.milestones.length===3,'existing goal mutation');
      assert.equal(updated.data.goals.length,seed.data.goals.length);
      assert.equal(goal(updated).current,67);
      assert.equal(goal(updated).completedAt,undefined);
      assert.equal(goal(updated).target,100);
      assert.equal(goal(updated).deadline,goal(seed).deadline);
      assert.equal(goal(updated).milestones[2].label,stepOne);
      assert.equal(intents,1);
      assert.equal(proposals,1);
      assert.deepEqual(faults,[]);
      console.log('RED exact mounted Pip: Add goal + approve the selected first milestone changes old progress 100% -> 67%, drops completion and keeps old target/deadline; no new goal.');
      return;
    }
    const writes = () => p.evaluate(() => window.__fixtureGoalWrites);
    const noReview = p => last(p).getByText(/A goal with that name already exists for this subject/);
    for (const prompt of [collision,shortCollision]) {
      await submit(p,prompt);
      await noReview(p).waitFor();
      assert.equal(await card().count(),0);
      assert.equal(await button(last(p),'Open Goals').count(),0);
      assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(seed));
    }

    await submit(p,unique);
    await card().waitFor();
    assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(seed));
    await button(card(),'Cancel').click();
    await last(p).getByText(/Cancelled.*no changes were made/).waitFor();
    assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(seed));

    await submit(p,lateCollision);
    await card().waitFor();
    await button(p,'Fixture Goals').click();
    const tiles = button(p.getByRole('group',{name:'Goals view mode'}),'Cards');
    if (await tiles.count() && await tiles.getAttribute('aria-pressed') !== 'true') await tiles.click();
    await button(p,'Edit goal '+manualTitle).click();
    const editor = p.getByRole('dialog',{name:'Edit Goal'});
    await editor.getByRole('textbox').first().fill(late);
    await button(editor,'Save Changes').click();
    const renamed = await waitDisk(p,row=>goal(row,'fixture-manual')?.title === late,'manual same-subject collision while review open');
    assert.deepEqual(goal(renamed,'fixture-manual'),{...goal(seed,'fixture-manual'),title:late});
    await button(p,'Fixture Pip').click();
    await card().waitFor();
    await button(card(),'Approve Selected (2)').click();
    await last(p).getByText(/No new goal was added/).waitFor();
    assert.equal(await button(last(p),'Open Goals').count(),0);
    assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(renamed));

    // Delay a real ordinary Goal rename in a React transition immediately before
    // the actual rendered approval. The frontier must refuse before any insert.
    await submit(p,queuedCollision);
    await card().waitFor();
    const beforeRace = (await writes()).length;
    await button(p,'Queue competing fixture rename').click();
    await button(card(),'Approve Selected (2)').click();
    const queuedSaved = await waitDisk(p,row=>goal(row,'fixture-manual')?.title===queued,'queued rename only');
    assert.deepEqual(queuedSaved.data.goals,renamed.data.goals.map(item=>item.id==='fixture-manual'?{...item,title:queued}:item));
    const raceWrites = (await writes()).slice(beforeRace);
    assert.ok(raceWrites.some(rows=>rows.find(item=>item.id==='fixture-manual')?.title===queued), 'observer saw the actual rename write');
    assert.ok(raceWrites.every(rows=>rows.length===renamed.data.goals.length), 'no transient goal insertion was ever offered to the writer');
    await last(p).getByText(/No new goal was added/).waitFor();
    assert.equal(await button(last(p),'Open Goals').count(),0);

    await submit(p,crossSubject);
    await last(p).getByText(/Added goal.*Proportional fixture goal/).first().waitFor();
    const different = await waitDisk(p,row=>row?.data.goals.length===seed.data.goals.length+1,'different-subject create');
    const other = different.data.goals.find(item=>item.title===goalTitle && item.subjectId==='fixture-maths');
    assert.ok(other && other.id!==id);
    assert.equal(other.target,50);
    assert.equal(other.deadline,goalDeadline);
    assert.deepEqual(other.milestones,[]);

    await submit(p,unique);
    await card().waitFor();
    await uncheckSecond();
    assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(different));
    await button(card(),'Approve Selected (1)').click();
    await last(p).getByText(/Added goal.*Independent electricity practice/).first().waitFor();
    const committed = await waitDisk(p,row=>row?.data.goals.some(item=>item.title===fresh),'selected goal');
    const target = committed.data.goals.find(item=>item.title===fresh);
    assert.equal(target.current,0);
    assert.equal(target.target,50);
    assert.equal(target.deadline,goalDeadline);
    assert.equal(target.subjectId,'fixture-physics');
    assert.equal(target.completedAt,undefined);
    assert.deepEqual(target.milestones.map(({label,date,done})=>({label,date,done})),[{label:stepOne,date:goalDeadline,done:false}]);
    assert.deepEqual(committed.data.goals.filter(item=>item.id!==target.id),different.data.goals);
    assert.deepEqual(goal(committed),goal(seed));
    assert.deepEqual(committed.data.tasks,seed.data.tasks);
    assert.deepEqual(committed.data.sessions,seed.data.sessions);
    assert.equal(committed.data.xpPoints,seed.data.xpPoints);
    const link = button(last(p),'Open Goals');
    await link.click();
    await p.getByTestId('pip-goal-milestone-ready').filter({hasText:'goals'}).waitFor({state:'attached'});
    await ctx.close(); ctx=undefined;
    p=await launch();
    await button(p,'Fixture Goals').click();
    await p.getByText(fresh,{exact:true}).waitFor({state:'visible'});
    assert.deepEqual(goalsOnly(await disk(p)),goalsOnly(committed));
    assert.equal(intents,7);
    assert.equal(proposals,7);
    assert.deepEqual(faults,[]);
    console.log('PASS actual Pip: known same-subject collisions with/without milestones, Cancel and committed/queued late collisions add or update nothing; exact different-subject and selected new goals cold reopen.');

  } finally {
    await ctx?.close();
    await fs.rm(profile,{recursive:true,force:true});
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
