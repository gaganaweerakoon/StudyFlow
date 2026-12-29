const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');

const origin = process.env.PORTABLE_BACKUP_ORIGIN || 'http://127.0.0.1:4513';
const fixture = origin + '/tests/portable-study-backup/fixture.html';
const date = new Date('2028-02-29T09:00:00Z');
const backup = p => p.getByRole('region',{name:'Portable study backup',exact:true});
const checkpoint = p => p.getByRole('region',{name:'Portable restore undo',exact:true});
const review = p => p.getByRole('dialog',{name:'Review portable study restore',exact:true});
const button = (root,name) => root.getByRole('button',{name,exact:true});
const state = p => p.getByTestId('portable-fixture-state').textContent().then(JSON.parse);

async function observe(p,profile) {
  return p.evaluate(profile => new Promise((resolve,reject) => {
    const account = 'portable-fixture-' + profile;
    const read = indexedDB.open('studyflow-browser-workspaces',1);
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      const db = read.result;
      const tx = db.transaction('account-workspaces');
      const store = tx.objectStore('account-workspaces');
      const workspace = store.get(account);
      const rollback = store.get(['local-recovery',account]);
      tx.oncomplete = () => { db.close(); resolve({workspace:workspace.result ?? null, rollback:rollback.result ?? null}); };
      tx.onabort = () => {db.close(); reject(tx.error);};
    };
  }),profile);
}

async function waitFor(get, accepts, text) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const found = await get();
    if (accepts(found)) return found;
    await new Promise(resolve=>setTimeout(resolve,60));
  }
  throw new Error('Timed out waiting for ' + text);
}

function installTestFault() {
  const put = IDBObjectStore.prototype.put;
  let arm;
  let consumed = 0;
  window.fixturePortableFault = {
    arm(mode){arm=mode;},
    fired(){return consumed;},
  };
  IDBObjectStore.prototype.put = function (data,key) {
    if (arm && Array.isArray(key) && key[0] === 'local-recovery') {
      const chosen=arm;
      arm=undefined;
      consumed += 1;
      if (chosen === 'abort') throw new DOMException('Synthetic failure after workspace put', 'AbortError');
      if (chosen === 'focus') window.dispatchEvent(new Event('fixture-portable-focus'));
    }
    return put.call(this,data,key);
  };
}

async function mount(context,profile) {
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  await p.clock.setFixedTime(date);
  const pageErrors = [];
  p.on('pageerror', error => pageErrors.push(error.message));
  await p.goto(fixture+'?account='+profile);
  try { await button(p,'Fixture settings').click(); }
  catch (error) { throw new Error('Portable fixture did not mount: ' + pageErrors.join('; '), { cause:error }); }
  await button(p,'Data & Backup SQLite import, export & recovery').click();
  await backup(p).waitFor();
  return p;
}

async function select(p, payload) {
  const clicker=button(backup(p),'Choose study backup to restore');
  const chooser=p.waitForEvent('filechooser');
  await clicker.click();
  await (await chooser).setFiles({name:'disposable-study-backup.json',mimeType:'application/json',buffer:payload});
}

async function openReview(p,payload) {
  await select(p,payload);
  await review(p).waitFor();
  return review(p);
}

const rejectMessage = (p,pattern) => backup(p).getByRole('alert').getByText(pattern);
async function assertGraphOnScreens(p,label,taskTitle = label+' study task') {
  await button(p,'Fixture tasks').click();
  await p.getByText(taskTitle,{exact:true}).first().waitFor();
  await button(p,'Fixture planner').click();
  await p.getByText(label+' study calendar',{exact:true}).first().waitFor();
  await button(p,'Fixture goals').click();
  await p.getByText(label+' study goal',{exact:true}).first().waitFor();
}

function graph(data,label) {
  const task = data.tasks.find(row=>row.id===label+'-task');
  const session = data.sessions.find(row=>row.id===label+'-session');
  const goal = data.goals.find(row=>row.id===label+'-goal');
  assert.equal(task.title.startsWith(label),true);
  assert.equal(session.linkedTaskId,task.id);
  assert.equal(goal.milestones[0].taskId,task.id);
  assert.equal(goal.subjectId,task.subjectId);
  assert.equal(session.subjectId,task.subjectId);
  assert.equal(data.subjects[0].units[0].title,'චලිතය');
  assert.equal(data.subjects[0].chapters[0].unitId,data.subjects[0].units[0].id);
}

(async()=>{
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  const denied = [];
  try {
    const offlineContext = async () => {
      const context=await browser.newContext({timezoneId:'UTC',viewport:{width:1400,height:980},serviceWorkers:'block',acceptDownloads:true});
      await context.addInitScript({content:`(${installTestFault.toString()})();`});
      await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if (url.origin!==origin) { denied.push(url.hostname+url.pathname); return route.abort(); }
      if (url.pathname.startsWith('/api/')) {
        // An existing Settings/Assistant status probe is always empty and is intercepted;
        // the portable backup and restore paths themselves call no API.
        if (url.pathname.endsWith('/status') && route.request().method()==='GET' && !route.request().postData()) {
          return route.fulfill({json:{geminiConfigured:false,enabled:false,connected:false}});
        }
        denied.push(url.pathname);
        return route.abort();
      }
      return route.fallback();
    });

      return context;
    };
    const sourceContext = await offlineContext();
    const context = await offlineContext();
    const source=await mount(sourceContext,'source');
    const sourceBefore=await observe(source,'source');
    const download=source.waitForEvent('download');
    await button(backup(source),'Download study backup').click();
    const file=await download;
    assert.match(file.suggestedFilename(),/^studyflow-study-backup-.*[.]json$/u);
    const payload=await fs.readFile(await file.path());
    const exported=JSON.parse(payload.toString('utf8'));
    assert.deepEqual(Object.keys(exported),['format','version','createdAt','data']);
    assert.equal(exported.format,'studyflow-portable-study-backup');
    assert.equal(exported.version,1);
    assert.deepEqual(Object.keys(exported.data),['subjects','tasks','sessions','goals']);
    assert.doesNotMatch(payload.toString('utf8'),/prefs|previousWorkspace|googleAccount|private-id|preferences|profile marker|settings marker|private Pip marker|focusClock|notes"\s*:\s*\[/u);
    graph(exported.data,'Source');
    assert.deepEqual(await observe(source,'source'),sourceBefore,'export does not write to the source profile');

    const p=await mount(context,'target');
    assert.deepEqual(await observe(p,'source'),{workspace:null,rollback:null},'target Chromium profile has no source workspace DB');
    // Keep a real existing rollback to prove cancellation/failed writes don't lose it.
    await button(p,'Fixture seed legacy checkpoint').click();
    await p.getByText('Fixture checkpoint saved',{exact:true}).waitFor();
    assert.equal(await checkpoint(p).count(),0,'a manual checkpoint must not be exposed as file-restore undo');
    const initial=await observe(p,'target');
    assert.equal(initial.workspace.data.tasks.length,2);
    assert.ok(initial.rollback.id);
    for (const bad of [
      Buffer.from(JSON.stringify({subjects:[],tasks:[],preferences:{name:'never imported'}})),
      Buffer.from(JSON.stringify({...exported, version:2})),
      Buffer.from(JSON.stringify({...exported, data:{...exported.data,sessions:[{...exported.data.sessions[0],linkedTaskId:'dangling'}]}})),
      Buffer.from(JSON.stringify({...exported, data:{...exported.data,tasks:[{...exported.data.tasks[0],profile:{name:'not study'}}]}})),
      Buffer.from([0xc3,0x28]),
    ]) {
      await select(p,bad);
      await rejectMessage(p,/not a valid StudyFlow portable study backup/u).waitFor();
      assert.equal(await review(p).isVisible(),false);
      assert.deepEqual(await observe(p,'target'),initial);
    }

    const first=await openReview(p,payload);
    assert.deepEqual(await first.getByRole('row',{name:/^Tasks/u}).getByRole('cell').allTextContents(),['2','1']);
    await first.getByText(/The current study records replace the one same-browser checkpoint/u).waitFor();
    await first.getByText('Inspect exact file items',{exact:true}).click();
    await first.getByRole('listitem').getByText(/Source study task · 2028-02-29.*Source-task/u).waitFor();
    await first.getByLabel('File item type',{exact:true}).selectOption('sessions');
    await first.getByRole('listitem').getByText(/Source study calendar · 2028-02-29.*Source-session/u).waitFor();
    await button(first,'Cancel').click();
    await first.waitFor({state:'hidden'});
    assert.deepEqual(await observe(p,'target'),initial,'preview and Cancel are read-only');

    await openReview(p,payload);
    await p.evaluate(()=>window.dispatchEvent(new Event('fixture-portable-edit')));
    const changed=await waitFor(()=>observe(p,'target'),value=>value.workspace.data.tasks[0].title==='Target changed during review','legitimate concurrent edit');
    await button(review(p),'Restore study backup').click();
    await rejectMessage(p,/changed after you opened the review/u).waitFor();
    assert.deepEqual(await observe(p,'target'),changed,'stale preview does not write or replace checkpoint');

    const staleTab=await mount(context,'target');
    await openReview(staleTab,payload);
    await p.evaluate(()=>window.dispatchEvent(new Event('fixture-portable-edit')));
    const other=await waitFor(()=>observe(p,'target'),value=>value.workspace.revision>changed.workspace.revision,'other-tab committed revision');
    await button(review(staleTab),'Restore study backup').click();
    await rejectMessage(staleTab,/changed in another tab/u).waitFor();
    assert.deepEqual(await observe(p,'target'),other);
    await staleTab.close();

    await button(p,'Fixture start focus').click();
    const active=await waitFor(()=>observe(p,'target'),value=>value.workspace.data.focusClock.timer.running,'unsaved Focus did not masquerade as idle');
    await select(p,payload);
    await rejectMessage(p,/Finish or reset your running or paused focus timer/u).waitFor();
    assert.deepEqual(await observe(p,'target'),active,'running focus and original checkpoint remain unchanged');
    await button(p,'Fixture reset focus').click();
    await waitFor(()=>observe(p,'target'),value=>!value.workspace.data.focusClock.timer.running,'legitimate reset to idle');

    // A user Start just before the write is admitted must publish before the
    // restore's continuation; release the actual flush wrapper and start in
    // the same JS task, without waiting for a React repaint first.
    const originalIdle=await observe(p,'target');
    await openReview(p,payload);
    await p.evaluate(()=>window.fixturePortableFlush.arm());
    await button(review(p),'Restore study backup').click();
    await p.waitForFunction(()=>window.fixturePortableFlush.waiting());
    await p.evaluate(()=>{
      window.fixturePortableFlush.release();
      window.dispatchEvent(new Event('fixture-portable-focus'));
    });
    await rejectMessage(p,/Finish or reset your running or paused focus timer/u).waitFor();
    const raceFocus=await waitFor(()=>observe(p,'target'),r=>r.workspace.data.focusClock.timer.running,'earlier Focus persisted normally');
    assert.deepEqual(raceFocus.rollback,originalIdle.rollback);
    assert.deepEqual(raceFocus.workspace.data.tasks,originalIdle.workspace.data.tasks);
    assert.equal(raceFocus.workspace.revision,originalIdle.workspace.revision+1);
    await button(p,'Fixture reset focus').click();
    const idle=await waitFor(()=>observe(p,'target'),value=>!value.workspace.data.focusClock.timer.running,'reset raced Focus');

    await openReview(p,payload);
    await p.evaluate(()=>window.fixturePortableFault.arm('abort'));
    await button(review(p),'Restore study backup').click();
    await rejectMessage(p,/Synthetic failure after workspace put|Could not use this portable backup/u).waitFor();
    assert.equal(await p.evaluate(()=>window.fixturePortableFault.fired()),1);
    assert.deepEqual(await observe(p,'target'),idle,'both workspace and original checkpoint rolled back after a write was attempted');
    assert.equal(await backup(p).getByRole('status').count(),0);

    // Retry explicitly from a fresh review. Force Start after the transaction
    // has checked idle and dispatched the workspace put but before its ACK.
    await openReview(p,payload);
    await p.evaluate(()=>window.fixturePortableFault.arm('focus'));
    await button(review(p),'Restore study backup').click();
    await backup(p).getByRole('status').getByText(/Study backup restored/u).waitFor();
    assert.equal(await p.evaluate(()=>window.fixturePortableFault.fired()),2);
    assert.equal((await state(p)).focus.running,false);
    assert.ok((await state(p)).toasts.some(toast=>/Study backup restore is finishing/u.test(toast.text)));
    const restored=await observe(p,'target');
    graph(restored.workspace.data,'Source');
    assert.equal(idle.workspace.data.focusClock.timer.subjectId,'Target-subject');
    assert.equal(restored.workspace.data.focusClock.timer.subjectId,'');
    assert.equal(restored.workspace.data.focusClock.timer.calendarSessionId,null);
    assert.equal((await state(p)).focus.subjectId,'','live idle clock must match the detached persisted scope');
    assert.deepEqual(restored.workspace.data.preferences,idle.workspace.data.preferences);
    assert.equal(restored.workspace.data.theme,'dark');
    assert.equal(restored.workspace.revision,idle.workspace.revision+1);
    assert.notEqual(restored.rollback.id,idle.rollback.id);
    assert.equal(restored.rollback.kind,'before-restore');
    assert.match(restored.rollback.id,/^portable-file-/u);
    graph(JSON.parse(restored.rollback.payloadJson),'Target');
    assert.deepEqual(await observe(source,'source'),sourceBefore);

    const fresh=await mount(context,'target');
    graph((await observe(fresh,'target')).workspace.data,'Source');
    await assertGraphOnScreens(fresh,'Source');
    await button(fresh,'Fixture settings').click();
    await button(fresh,'Data & Backup SQLite import, export & recovery').click();
    await button(fresh,'Fixture select imported Focus scope').click();
    await waitFor(()=>observe(fresh,'target'),r=>r.workspace.data.focusClock.timer.calendarSessionId==='Source-session','selected imported session persisted');
    await button(checkpoint(fresh),'Review undo').click();
    const undo = fresh.getByRole('dialog',{name:'Review local restore',exact:true});
    await undo.getByText(/Other data stays here. A stale idle Focus selection may be cleared/u).waitFor();
    await button(undo,'Restore study records').click();
    await checkpoint(fresh).getByRole('status').getByText(/Study records restored/u).waitFor();
    const undone = await observe(fresh,'target');
    graph(undone.workspace.data,'Target');
    assert.equal(undone.workspace.data.focusClock.timer.calendarSessionId,null);
    assert.equal(undone.workspace.data.focusClock.timer.subjectId,'');
    assert.equal((await state(fresh)).focus.calendarSessionId,null);
    assert.match(undone.rollback.id,/^portable-file-/u,'the reversible swap retains portable graph-only scope');
    await assertGraphOnScreens(fresh,'Target','Target changed during review');
    const reopened=await mount(context,'target');
    graph((await observe(reopened,'target')).workspace.data,'Target');

    const virgin=await mount(context,'blank');
    assert.deepEqual(await observe(virgin,'blank'),{workspace:null,rollback:null});
    await openReview(virgin,payload);
    await button(review(virgin),'Restore study backup').click();
    await backup(virgin).getByRole('status').getByText(/Study backup restored/u).waitFor();
    const firstSaved=await observe(virgin,'blank');
    assert.equal(firstSaved.workspace.revision,1);
    assert.equal(JSON.parse(firstSaved.rollback.payloadJson).tasks.length,0);
    graph(firstSaved.workspace.data,'Source');
    assert.equal(firstSaved.workspace.data.preferences.name,'Student');

    // Add actual out-of-format history after the portable restore, then return
    // Focus to idle so only the dependent graph boundary can refuse Undo.
    await button(virgin,'Fixture start focus').click();
    await waitFor(()=>state(virgin),r=>r.focus.running,'focus timer started');
    await virgin.clock.setFixedTime(new Date(date.getTime()+9000));
    await waitFor(()=>state(virgin),r=>r.focus.elapsedSeconds>0,"measured time has advanced");
    await button(virgin,'Fixture finish measured focus').click();
    await waitFor(()=>state(virgin),r=>r.focus.completionModalOpen,'measured focus ready to log');
    await button(virgin,'Fixture record new study history').click();
    await waitFor(()=>observe(virgin,'blank'),r=>r.workspace.data.focusHistory.length===1,'new unrelated history committed');
    await button(virgin,'Fixture reset focus').click();
    const afterNewHistory=await waitFor(()=>observe(virgin,'blank'),
      r=>!r.workspace.data.focusClock.timer.running && r.workspace.data.focusClock.timer.phase==='focus','finished writing new history');
    await button(checkpoint(virgin),'Review undo').click();
    await checkpoint(virgin).getByRole('alert').getByText(/study resources or history that could lose their links/u).waitFor();
    assert.deepEqual(await observe(virgin,'blank'),afterNewHistory,'undo refuses and preserves new history and last checkpoint');

    // The app's baseline Firebase startup health check and stylesheet may
    // attempt to load; every attempt is aborted, never forwarded. No backup
    // request/API or other host may be attempted by this mounted flow.
    const startupOnly = new Set([
      'fonts.googleapis.com/css2',
      'firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel',
      'www.google.com/images/cleardot.gif',
    ]);
    assert.ok(denied.every(item => startupOnly.has(item)),JSON.stringify([...new Set(denied)]));
    console.log('PASS real browser Settings portable file export → different profile → atomic IndexedDB restore/rollback, cold reopens, rejected malformed/cancel/stale/active Focus, post-put abort, pre-/post-admission Focus, scoped undo and actual Tasks/Planner/Goals exact task graph.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
