// Exercises real loopback browser Settings, AppProvider and IndexedDB. No account,
// provider, Google request, real workspace or fake persistence writer is needed.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.LOCAL_RECOVERY_ORIGIN || 'http://127.0.0.1:4173';
const fixture = origin + '/tests/local-recovery/fixture.html';
const uid = 'recovery-fixture-main';
const day = '2028-02-29';
const button = (p, name) => p.getByRole('button', {name, exact:true});
const card = p => p.getByRole('region',{name:'Same-browser recovery',exact:true});
const documentState = page => page.getByTestId('fixture-state').textContent().then(JSON.parse);

async function records(page, account = uid, removeActive = false) {
  return page.evaluate(({ account, removeActive }) => new Promise((resolve, reject) => {
    const opened = indexedDB.open('studyflow-browser-workspaces', 1);
    opened.onerror = () => reject(opened.error);
    opened.onsuccess = () => {
      const db = opened.result;
      const tx = db.transaction('account-workspaces',removeActive?'readwrite':'readonly');
      const store = tx.objectStore('account-workspaces');
      if (removeActive) store.delete(account);
      const current = store.get(account);
      const checkpoint = store.get(['local-recovery',account]);
      tx.oncomplete = () => {
        db.close();
        resolve({workspace:current.result ?? null, slot:checkpoint.result ?? null});
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), {account,removeActive});
}

async function eventually(fn, check, label) {
  const end = Date.now()+8000;
  while (Date.now()<end) {
    const result = await fn();
    if (check(result)) return result;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Timed out: '+label);
}

async function settings(page) {
  await button(page,'Fixture settings').click();
  const tab = button(page,'Data & Backup SQLite import, export & recovery');
  await tab.waitFor();
  await tab.click();
  await card(page).waitFor();
}

async function mount(context, search = '') {
  const p = await context.newPage();
  p.setDefaultTimeout(12_000);
  await p.clock.setFixedTime(new Date(day+'T09:00:00Z'));
  await p.goto(fixture+search,{timeout:60000});
  await settings(p);
  return p;
}

function checkpointProjection(slot) {
  assert.ok(slot?.payloadJson);
  const projected = JSON.parse(slot.payloadJson);
  assert.doesNotMatch(slot.payloadJson,/previousWorkspace|focusClock|pipMemory|googleAccount|googleCalendar|Fixture preference|example[.]invalid|legacy export marker|payloadJson/u);
  return projected;
}

function assertGraph(data, version) {
  const task = data.tasks.find(row=>row.id==='recovery-task');
  const event = data.sessions.find(row=>row.id==='recovery-session');
  const goal = data.goals.find(row=>row.id==='recovery-goal');
  assert.equal(task?.title,'Recovery '+version+' task');
  assert.equal(event?.title,'Recovery '+version+' event');
  assert.equal(goal?.title,'Recovery '+version+' goal');
  assert.equal(goal.milestones[0].taskId,task.id);
  assert.equal(goal.milestones[0].done,version==='B');
  assert.equal(task.status,version==='B'?'done':'todo');
  assert.equal(goal.current,version==='B'?1:0);
  assert.equal(task.dueDate,version==='B'?'2028-03-02':day);
  assert.equal(event.startHour,version==='B'?14:13);
}

async function actualScreens(page, version) {
  await button(page,'Fixture tasks').click();
  await page.getByText('Recovery '+version+' task',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('Recovery '+(version==='A'?'B':'A')+' task',{exact:true}).count(),0);
  await button(page,'Fixture planner').click();
  await page.getByText('Recovery '+version+' event',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('Recovery '+(version==='A'?'B':'A')+' event',{exact:true}).count(),0);
  await button(page,'Fixture goals').click();
  await page.getByText('Recovery '+version+' goal',{exact:true}).first().waitFor();
  assertGraph(await documentState(page),version);
}

async function openReview(page) {
  await card(page).getByRole('button',{name:'Review restore',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Review local restore',exact:true});
  await dialog.waitFor();
  return dialog;
}

async function confirm(page) {
  const dialog = await openReview(page);
  await button(dialog,'Restore study records').click();
  await card(page).getByText(/^Study records restored[.]/u).waitFor();
  assert.equal(await dialog.count(),0);
}

async function main() {
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  const context = await browser.newContext({timezoneId:'UTC',viewport:{width:1280,height:950},serviceWorkers:'block',acceptDownloads:true});
  const api = [], preexistingStatus = [];
  // Nothing can reach an external host. Host-wide Gemini status is mocked unconfigured.
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.fallback() : route.abort());
  await context.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/study-assistant/status') return route.fulfill({json:{geminiConfigured:false}});
    if (path === '/api/integrations/google/status' && route.request().method()==='GET' && !route.request().postData()) {
      // The unchanged Settings integration card checks an empty status on mount.
      // It is intercepted here and never reaches the server or Google. A local
      // checkpoint/restore must not cause another status call or send any body.
      preexistingStatus.push(path);
      return route.fulfill({json:{enabled:false,disabledReason:'Unavailable in offline fixture',
        authenticated:false,connected:false,accountSub:null,grantedScopes:[],calendarBinding:null}});
    }
    api.push(path);
    return route.abort();
  });
  try {
    const page = await mount(context);
    assert.equal((await documentState(page)).browserWipeAvailable,false,'no browser wipe feature is enabled');
    await card(page).getByText('No local checkpoint saved.',{exact:true}).waitFor();
    await eventually(()=>preexistingStatus.length,count=>count>0,'existing status mount stub');
    const statusBeforeLocalActions = preexistingStatus.length;
    const initial = await records(page);
    assertGraph(initial.workspace.data,'A');
    assert.equal(initial.slot,null);

    await button(card(page),'Save local checkpoint').click();
    await card(page).getByText('Checkpoint saved in this browser.',{exact:true}).waitFor();
    const captured = await records(page);
    assert.equal(captured.workspace.revision, initial.workspace.revision+1);
    assert.deepEqual(captured.workspace.data,initial.workspace.data);
    assert.equal(captured.slot.kind,'checkpoint');
    assertGraph(checkpointProjection(captured.slot),'A');

    await button(page,'Fixture make B edits').click();
    const before = await eventually(()=>records(page),p=>p.workspace?.data.tasks[0].title==='Recovery B task','B autosaved');
    assertGraph(before.workspace.data,'B');
    assert.deepEqual(before.slot,captured.slot);
    assert.equal(before.workspace.data.preferences.pipMemory.general,'Fixture preference B');
    assert.equal(before.workspace.data.theme,'dark');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button(page,'Export Workspace JSON').click(),
    ]);
    const stream = await download.createReadStream();
    let json = '';
    for await (const chunk of stream) json += chunk.toString();
    assert.doesNotMatch(json,/Recovery A task|payloadJson|local-recovery|before-restore/u);
    assert.equal(JSON.parse(json).previousWorkspace.tasks[0].title,'Existing legacy export marker');

    const review = await openReview(page);
    await review.getByText(/1 subject, 1 task, 1 calendar entry, 1 goal, 0 notes/u).waitFor();
    await button(review,'Cancel').click();
    assert.equal(await review.count(),0);
    assert.deepEqual(await records(page),before,'Cancel did not change either durable row');
    assertGraph(await documentState(page),'B');

    await confirm(page);
    const restored = await records(page);
    assert.equal(restored.workspace.revision,before.workspace.revision+1,'one atomic revision');
    assertGraph(restored.workspace.data,'A');
    assertGraph(checkpointProjection(restored.slot),'B');
    assert.equal(restored.slot.kind,'before-restore');
    assert.notEqual(restored.slot.id,captured.slot.id);
    assert.deepEqual(restored.workspace.data.preferences,before.workspace.data.preferences);
    assert.deepEqual(restored.workspace.data.previousWorkspace,before.workspace.data.previousWorkspace);
    assert.deepEqual(restored.workspace.data.focusClock,before.workspace.data.focusClock);
    assert.equal(restored.workspace.data.theme,before.workspace.data.theme);
    assert.equal(Object.hasOwn(restored.workspace.data,'localRecovery'),false);
    assert.equal(preexistingStatus.length,statusBeforeLocalActions,'local capture/review/restore did not request remote status');

    await button(page,'Check Google Workspace status').click();
    await page.waitForFunction(() => ![...document.querySelectorAll('button')].some(
      button => button.textContent === 'Check Google Workspace status'));
    await page.waitForLoadState('networkidle');
    assert.equal(preexistingStatus.length,statusBeforeLocalActions+1,'one explicit status check after restore');

    await actualScreens(page,'A');
    const fresh = await mount(context);
    assert.deepEqual(await records(fresh),restored);
    await actualScreens(fresh,'A');
    await settings(fresh);
    await card(fresh).getByText(/^Before last restore/u).waitFor();
    await confirm(fresh);
    const undone = await records(fresh);
    assert.equal(undone.workspace.revision,restored.workspace.revision+1);
    assertGraph(undone.workspace.data,'B');
    assertGraph(checkpointProjection(undone.slot),'A');
    assert.deepEqual(undone.workspace.data.preferences,before.workspace.data.preferences);
    await actualScreens(fresh,'B');
    await settings(fresh);

    await button(fresh,'Fixture toggle focus').click();
    await eventually(()=>documentState(fresh),s=>s.focus.running,'focus is running');
    await button(card(fresh),'Review restore').click();
    await card(fresh).getByRole('alert').filter({hasText:/running or paused focus timer/u}).waitFor();
    assert.equal(await fresh.getByRole('dialog',{name:'Review local restore'}).count(),0);
    assert.deepEqual((await records(fresh)).slot,undone.slot);
    await button(fresh,'Fixture take focus break').click();
    await button(fresh,'Fixture return to paused focus').click();
    await eventually(()=>documentState(fresh),s=>!s.focus.running&&s.focus.phase==='focus'&&s.focus.started,'a paused live focus snapshot');
    await button(card(fresh),'Review restore').click();
    await card(fresh).getByRole('alert').filter({hasText:/running or paused focus timer/u}).waitFor();
    assert.deepEqual((await records(fresh)).slot,undone.slot);
    assertGraph((await documentState(fresh)),'B');
    await button(fresh,'Fixture reset focus').click();
    await eventually(()=>records(fresh),p=>p.workspace?.data.focusClock?.timer.elapsedSeconds===0&&
      !p.workspace.data.focusClock.timer.running&&!p.workspace.data.focusClock.timer.pausedFocus&&
      p.workspace.data.focusClock.timer.startedAtMs===undefined,'idle timer persisted');

    const sameTabPreview = await openReview(fresh);
    // Simulate an already-started AppProvider update while the modal owns UI input.
    await fresh.evaluate(()=>window.dispatchEvent(new Event('fixture-recovery-background-edit')));
    const localChange = await eventually(()=>records(fresh),p=>p.workspace?.data.tasks[0].title==='Same-tab background edit','same tab edit persisted');
    await button(sameTabPreview,'Restore study records').click();
    await card(fresh).getByRole('alert').filter({hasText:/changed after you opened the review/u}).waitFor();
    assert.deepEqual(await records(fresh),localChange,'stale renderer preview must not swap the durable slot');

    const stale = await openReview(fresh);
    const other = await mount(context);
    await button(other,'Fixture other-tab edit').click();
    const competing = await eventually(()=>records(other),p=>p.workspace?.data.tasks[0].title==='Other-tab committed task','other tab write');
    await button(stale,'Restore study records').click();
    await card(fresh).getByRole('alert').filter({hasText:/changed in another tab/u}).waitFor();
    assert.deepEqual(await records(other),competing,'stale confirmation cannot update workspace or slot');

    const isolated = await mount(context,'?account=alternate');
    await card(isolated).getByText('No local checkpoint saved.',{exact:true}).waitFor();
    assert.equal((await records(isolated,'recovery-fixture-alt')).slot,null);
    const demo = await mount(context,'?runtime=demo');
    await card(demo).getByText('Available in the standard signed-in browser workspace only.',{exact:true}).waitFor();
    assert.equal(await button(card(demo),'Save local checkpoint').count(),0);

    await page.close(); await fresh.close();
    const orphan = await records(other,uid,true);
    assert.equal(orphan.workspace,null);
    assert.ok(orphan.slot,'test-only active-row deletion left a simulated orphan');
    await other.close();
    const empty = await mount(context,'?empty=1');
    await card(empty).getByText('No local checkpoint saved.',{exact:true}).waitFor();
    await button(empty,'Fixture start new workspace').click();
    const recreated = await eventually(()=>records(empty),p=>p.workspace?.data.tasks[0].title==='New workspace task','ordinary save recreated account row');
    assert.equal(recreated.slot,null,'clean account bootstrap invalidated its orphan in the same transaction');
    // A real weekly entry in Planner used to hide this entire Settings panel.
    const weeklyAccount = 'recovery-fixture-weekly';
    const recurring = await mount(context,'?account=weekly');
    await button(card(recurring),'Save local checkpoint').click();
    await card(recurring).getByText('Checkpoint saved in this browser.',{exact:true}).waitFor();
    assert.equal((await records(recurring,weeklyAccount)).slot.version,1);
    await button(recurring,'Fixture planner').click();
    await button(recurring,'Schedule Block').first().click();
    const editor = recurring.getByRole('dialog',{name:'Schedule Block',exact:true});
    await editor.getByLabel('Block title').fill('Recovery Tuesday weekly');
    await editor.getByLabel('Date',{exact:true}).fill(day);
    await editor.locator('select:has(option[value="weekly"])').selectOption('weekly');
    await button(editor,'Schedule Block').click();
    await recurring.getByText('Recovery Tuesday weekly',{exact:true}).first().waitFor();
    await button(recurring,'Fixture move and remove weekly occurrences').click();
    const weekly = await eventually(()=>records(recurring,weeklyAccount),p=>
      p.workspace?.data.legacyArchive?.recurring_events.length===1 &&
      p.workspace.data.sessions.some(row=>row.id==='legacy-series-1-'+day&&row.startHour===16) &&
      p.workspace.data.removedOccurrences.includes('legacy-series-1-2028-03-07'),
    'a Planner-authored weekly rule and two occurrence changes saved');
    await settings(recurring);
    const recurringReview = await openReview(recurring);
    await recurringReview.getByText('Recurring series now: 1; after restore: 0.',{exact:true}).waitFor();
    await recurring.evaluate(()=>{
      const original = IDBDatabase.prototype.transaction;
      document.body.dataset.lateFocusDispatched = '0';
      IDBDatabase.prototype.transaction = function(...args) {
        const tx = original.apply(this,args);
        if (tx.mode === 'readwrite' && tx.objectStoreNames.contains('account-workspaces')) {
          IDBDatabase.prototype.transaction = original;
          // Active row and sidecar have been read back and committed, but
          // AppProvider has not yet adopted the transaction's acknowledgment.
          tx.addEventListener('complete',()=>{
            document.body.dataset.lateFocusDispatched = '1';
            window.dispatchEvent(new Event('fixture-recovery-background-focus'));
          },{once:true});
        }
        return tx;
      };
    });
    await button(recurringReview,'Restore study records').click();
    await card(recurring).getByText(/^Study records restored[.]/u).waitFor();
    const restoredPlain = await records(recurring,weeklyAccount);
    assert.equal(restoredPlain.workspace.data.legacyArchive,undefined);
    assert.equal(restoredPlain.slot.version,2);
    assert.equal(await recurring.locator('body').getAttribute('data-late-focus-dispatched'),'1');
    assert.equal((await documentState(recurring)).focus.running,false);
    assert.ok(!restoredPlain.workspace.data.focusClock?.timer.running);
    assert.deepEqual(JSON.parse(restoredPlain.slot.payloadJson).legacyArchive,
      JSON.parse(JSON.stringify(weekly.workspace.data.legacyArchive)));
    await recurring.close();
    const reopened = await mount(context,'?account=weekly');
    const undoWeekly = await openReview(reopened);
    await undoWeekly.getByText('Recurring series now: 0; after restore: 1.',{exact:true}).waitFor();
    await button(undoWeekly,'Restore study records').click();
    await card(reopened).getByText(/^Study records restored[.]/u).waitFor();
    assert.deepEqual((await records(reopened,weeklyAccount)).workspace.data.legacyArchive,JSON.parse(restoredPlain.slot.payloadJson).legacyArchive);
    await button(reopened,'Fixture planner').click();
    await reopened.getByText('Recovery Tuesday weekly',{exact:true}).first().waitFor();
    const calendar = (await documentState(reopened)).projectedCalendar;
    assert.equal(calendar.find(row=>row.id==='legacy-series-1-'+day)?.startHour,16);
    assert.equal(calendar.some(row=>row.id==='legacy-series-1-2028-03-07'),false);
    assert.deepEqual(api,[],'no unexpected endpoints, credentials, or workspace uploads');
    console.log('PASS: IndexedDB checkpoint, cancellation, verified A restore and B undo, actual Tasks/Planner/Goals, timer guards, other tab and account isolation, orphan purge, export separation, recurring Planner changes and late Focus fencing.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
