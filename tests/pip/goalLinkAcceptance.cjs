// Mounted Pip + AppProvider + real account-keyed IndexedDB; all remote hosts blocked.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin=process.env.PIP_GOAL_LINK_ORIGIN || 'http://127.0.0.1:4173';
const fixture=origin+'/tests/pip/goal-link-fixture.html';
const prompt='@Physics Link my existing task "Read Motion" to my existing goal "Mechanics review".';
const uid='pip-goal-link-fixture';
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function read(page) {
  return page.evaluate(account=>new Promise((resolve,reject)=>{
    const opened=indexedDB.open('studyflow-browser-workspaces',1);
    opened.onerror=()=>reject(opened.error);
    opened.onsuccess=()=>{
      const db=opened.result;
      const tx=db.transaction('account-workspaces','readonly');
      const req=tx.objectStore('account-workspaces').get(account);
      tx.oncomplete=()=>{db.close();resolve(req.result.data);};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }),uid);
}

const physicsGoal=data=>data.goals.find(goal=>goal.id==='phys-goal');
async function waitForRecords(page, accepts) {
  for (let attempt=0;attempt<60;attempt++) {
    const data=await read(page);
    if (accepts(data)) return data;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('Expected synthetic workspace write did not persist');
}

async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  const context=await browser.newContext({timezoneId:'UTC',viewport:{width:1160,height:940},serviceWorkers:'block'});
  const endpoints=[];
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.fallback():route.abort());
  await context.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/study-assistant/status') return route.fulfill({json:{geminiConfigured:false}});
    endpoints.push(path);
    return route.abort();
  });
  try {
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    await page.clock.setFixedTime(new Date('2028-02-29T09:00:00Z'));
    await page.goto(fixture);
    const box=page.getByRole('textbox',{name:'Message Pip'});
    await box.waitFor();
    const send=async (text=prompt)=>{
      await box.fill(text);
      await button(page,'Send message').click();
    };
    const review=()=>page.getByRole('region',{name:'Confirm workspace change',exact:true});
    const before=await read(page);
    await send();
    await review().getByText(/Read Motion.*Mechanics review/u).waitFor();
    await button(review(),'Cancel').click();
    assert.deepEqual((await read(page)).goals,before.goals);
    await send();
    await review().getByText(/Read Motion.*Mechanics review/u).waitFor();
    await review().getByText(/Completed task.*Progress: 0 → 1 of 2 tasks/u).waitFor();
    assert.deepEqual((await read(page)).goals,before.goals,'review must not write');
    await button(review(),'Confirm & Apply').click();
    await page.getByText('Linked “Read Motion” to “Mechanics review”.',{exact:true}).last().waitFor();
    await button(page,'Open Goals').waitFor();
    const linked=await waitForRecords(page,data=>physicsGoal(data).milestones.length===2);
    const [standalone,milestone]=physicsGoal(linked).milestones;
    assert.deepEqual(standalone,physicsGoal(before).milestones[0]);
    assert.equal(milestone.taskId,'phys-task');
    assert.equal(milestone.label,'Read Motion');
    assert.equal(milestone.date,'2028-03-01');
    assert.equal(milestone.done,true);
    assert.equal(physicsGoal(linked).current,1);
    assert.deepEqual(linked.tasks,before.tasks);
    assert.deepEqual(linked.sessions,before.sessions);
    assert.deepEqual(linked.goals.find(row=>row.id==='maths-goal'),before.goals.find(row=>row.id==='maths-goal'));
    await page.reload();
    await box.waitFor();
    assert.deepEqual(physicsGoal(await read(page)),physicsGoal(linked));
    await send();
    await page.getByText(/already linked to this goal/u).last().waitFor();
    assert.equal(await review().count(),0);
    assert.deepEqual(physicsGoal(await read(page)),physicsGoal(linked));
    await button(page,'Fixture reopen task').click();
    const reopened=await waitForRecords(page,data=>physicsGoal(data).current===0);
    assert.equal(physicsGoal(reopened).milestones[1].done,false);
    await send(prompt.replace('@Physics','@Maths'));
    await review().getByText(/Read Motion.*Mechanics review.*Maths/u).waitFor();
    await button(review(),'Cancel').click();
    await send(prompt.replace('"Mechanics review"','"Mechanics"'));
    await page.getByText(/couldn’t identify one matching task and goal/u).last().waitFor();
    assert.equal(await review().count(),0);
    await send(prompt.replace('@Physics','@Maths'));
    await review().getByText(/Read Motion.*Mechanics review.*Maths/u).waitFor();
    // A sibling tab's saved revision must not be overwritten from this review.
    const sibling=await context.newPage();
    await sibling.goto(fixture);
    await button(sibling,'Fixture rename task').click();
    await waitForRecords(sibling,data=>data.tasks.some(row=>row.title==='Renamed after review'));
    await button(review(),'Confirm & Apply').click();
    await page.getByText(/could not verify the link was saved/u).last().waitFor();
    const committed=await read(sibling);
    assert.equal(committed.goals.find(goal=>goal.id==='maths-goal').milestones.length,1);
    assert.deepEqual(physicsGoal(committed),physicsGoal(reopened));
    await page.reload();
    await box.waitFor();
    await send(prompt.replace('@Physics','@Maths'));
    await review().getByText(/Read Motion.*Mechanics review.*Maths/u).waitFor();
    await button(page,'Fixture change goal target').click();
    await waitForRecords(page,data=>data.goals.find(goal=>goal.id==='maths-goal').target===3);
    await button(review(),'Confirm & Apply').click();
    await page.getByText(/task or goal changed after review/u).last().waitFor();
    assert.equal((await read(page)).goals.find(goal=>goal.id==='maths-goal').milestones.length,1);
    await button(page,'Fixture add duplicate').click();
    await waitForRecords(page,data=>data.tasks.filter(task=>task.subjectId==='fixture-maths').length===2);
    await send(prompt.replace('@Physics','@Maths'));
    await page.getByText(/couldn’t identify one matching task and goal/u).last().waitFor();
    assert.equal(await review().count(),0);
    await send('@Physics Link task "Read #tasks  Acceleration" to goal "Mechanics #goals  goals".');
    await review().getByText(/Read #tasks\s+Acceleration.*Mechanics #goals\s+goals/u).waitFor();
    await page.clock.setFixedTime(new Date('2028-03-01T09:00:00Z'));
    await button(review(),'Confirm & Apply').click();
    await page.getByText(/Linked.*Read #tasks.*Mechanics #goals/u).last().waitFor();
    const literal=await waitForRecords(page,data=>data.goals.find(row=>row.id==='literal-goal').milestones.length===2);
    assert.equal(literal.goals.find(row=>row.id==='literal-goal').milestones[1].taskId,'literal-task');
    assert.equal(literal.goals.find(row=>row.id==='literal-goal').completedAt,'2028-03-01T09:00:00.000Z');
    assert.equal(literal.goals.find(row=>row.id==='collapsed-goal').milestones.length,1);
    assert.deepEqual(endpoints,[],'no provider call');
    console.log('PASS restore/reopen durable task link, review, progress, duplicate, cancel, scope, and stale-tab refusal');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
