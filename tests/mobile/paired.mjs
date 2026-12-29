import readPhone from './perf/read-phone.cjs';
import {attach,confirmReview} from './webview.mjs';
import {focusFixtureState} from './android-confirm.mjs';
import {durableOfflineFixture,watchTestNetwork} from './offline-fixture.mjs';
import assert from 'node:assert/strict';

import {execFileSync} from 'node:child_process';
function windows(action,input=''){
 return execFileSync('python',['tests/mobile/windows-ui.py',action],{input,encoding:'utf8',stdio:['pipe','pipe','inherit']});
}
{
  const phone=await attach(9223);
  const settings=async()=>{await phone.click('Home');await phone.click('Settings');await phone.click('Sync & pairing')};
  const fill=async title=>phone.run("(()=>{const e=document.querySelector('main:not([hidden]) input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+JSON.stringify(title)+");e.dispatchEvent(new Event('input',{bubbles:true}))})()");
  const recoveryCopies=()=>phone.run(`new Promise((ok,fail)=>{
    const req=indexedDB.open('studyflow-standalone',1);
    req.onerror=()=>fail(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('phone');
      const store=tx.objectStore('phone'), range=IDBKeyRange.bound('copy:','copy;',true,true);
      const ids=store.getAllKeys(range), values=store.getAll(range);
      tx.oncomplete=()=>{db.close();ok(ids.result.map((key,i)=>[key,values.result[i].tasks]));};
      tx.onabort=()=>{db.close();fail(tx.error);};
    };
  })`);
  windows('desktop-task','Windows test task\n');
  const pcBefore=process.env.OFFLINE_INSTALLER?windows('before-import'):'';
  windows('pair-settings');
  await phone.click('Continue without pairing');
  await phone.click('Skip for now');
  await phone.click('Tasks');
  await phone.click('Add task');
  await fill('Unpaired Android record');
  await phone.click('Save task');
  await phone.wait("document.body.innerText.includes('Unpaired Android record')",'unpaired Android record');
  const priorCopies=new Set((await recoveryCopies()).map(([key])=>key));
  await phone.click('Home');
  await phone.click('Settings');await phone.click('Sync & pairing');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'Android scanner');
  await phone.wait("!!window.StudyFlowLan",'Android LAN bridge');
  const code=JSON.parse(windows('invite'));
  // Android emulator routes the host through this private gateway.
  code.hosts=['10.0.2.2'];
  await phone.run("window.dispatchEvent(new CustomEvent('studyflow-scan',{detail:{code:"+JSON.stringify(JSON.stringify(code))+"}}))");
  await phone.wait("document.body.innerText.includes('Waiting for Windows to allow this phone.')",'Windows approval');
  if(await phone.run("document.body.innerText.includes('Confirm PC') || document.body.innerText.includes('only if it matches')"))
    throw Error('Android still exposes a redundant pairing confirmation step');
  const digits=await phone.run("document.querySelector('[data-pairing-code]')?.textContent");
  if(!/^\d{6}$/.test(digits))throw Error('Missing phone verification digits');
  windows('confirm',digits);
  try{
    await confirmReview(phone,undefined,true);
  }catch(e){
    await phone.shot('first-merge-diagnostic');
    console.error(await phone.run("[...document.querySelectorAll('main:not([hidden]) [role=status]')].map(e=>e.innerText.replace(/[0-9]{6,}/g,'…').slice(0,180))"));
    throw e;
  }
  await phone.shot('android-sync');
  windows('verify-import',pcBefore);
  await phone.click('Tasks');
  await phone.wait("document.body.innerText.includes('Windows test task')&&!document.body.innerText.includes('Unpaired Android record')",
    'Windows workspace replaced the active Android workspace');
  assert.ok((await recoveryCopies()).some(([key,tasks])=>!priorCopies.has(key)
    && tasks.some(task=>task.title==='Unpaired Android record')),
    'The verified first-import recovery copy retained the unpaired Android task');
  console.log('First import replaced only the active Android workspace and retained the prior copy');

  // Establish a new, genuinely post-import shared record for the existing
  // Windows deletion / Android offline edit conflict below.
  await phone.click('Add task');
  await fill('Native LAN record');
  await phone.click('Save task');
  windows('verify');
  if(process.env.OFFLINE_INSTALLER){
    windows('desktop-task','Windows live task\n');
    await phone.wait("document.body.innerText.includes('Windows live task')",'live desktop task');
    await phone.shot('both-tasks');
    console.log('Windows task received by Android');
    await phone.click('Home');await phone.click('Notes');await phone.click('New note');
    await fill('Transfer check');
    await phone.run(`(()=>{const e=document.querySelector('main:not([hidden]) input[type=file]');const d=new DataTransfer();d.items.add(new File(['a'.repeat(280000)],'proof.txt',{type:'text/plain'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await phone.click('Save note');
    try {
      await confirmReview(phone,'phone');
    } catch (error) {
      // SQLite's own exact-byte assertion distinguishes commit/reporting issues from a stalled transfer.
      try { windows('file'); console.error('Diagnostic: attachment already committed to Windows SQLite'); }
      catch { console.error('Diagnostic: exact attachment is not yet verified in Windows SQLite'); }
      throw error;
    }
    windows('file');
    console.log('Verified attachment bytes in Windows SQLite');
    await phone.click('Tasks');
    await phone.click('Focus on Windows test task');
    await new Promise(resolve=>setTimeout(resolve,1200));
    const running=await focusFixtureState(phone);
    assert.ok(running.timerId&&running.owned&&!running.saved&&!running.offered);
    // The runner and emulator can disagree on wall time. Estimate that
    // difference independently over ADB, then compare the two saved clocks.
    const pcAnchor=Number(windows('focus-anchor',running.timerId+'\n').trim());
    const samples=[];
    for(let i=0;i<7;i++){
      const sent=Date.now();
      const device=await phone.run('Date.now()');
      const received=Date.now();
      samples.push({rtt:received-sent,skew:device-(sent+received)/2});
    }
    const best=samples.sort((a,b)=>a.rtt-b.rtt)[0];
    const gap=Math.abs(running.anchor-best.skew-pcAnchor);
    console.log('Shared countdown timing (ms)',{anchorGap:gap,probeRtt:best.rtt,deviceSkew:best.skew});
    assert.ok(best.rtt<250 && gap<500,'Shared countdown missed the half-second tolerance');
    windows('pause-focus');
    await phone.wait("document.body.innerText.includes('Resume')",'paused from the PC');
    await phone.click('Resume');
    await phone.click('5 min break');
    windows('pause-break');
    await phone.click('Resume break');
    windows('end-break');
    await phone.click('Resume');
    assert.equal((await focusFixtureState(phone)).timerId,running.timerId,'Break kept the shared focus session');
    console.log('Android break, Windows pause, Android resume and Windows return to focus passed');
    windows('finish-focus');
    await phone.wait("document.body.innerText.includes('Start focus')",'completed from the PC');
    await settings();
    await phone.wait("document.body.innerText.includes('Live')",'completion synced');
    const result=await focusFixtureState(phone,running.timerId);
    assert.ok(!result.timerId&&result.saved&&!result.offered,'One completed run without transfer');
    console.log('Shared Android start, Windows pause, Android resume and Windows finish passed');
    windows('return-tasks');

    const adb=(...args)=>execFileSync('adb',['shell',...args],{timeout:12000});
    const id=windows('offline-original').trim();
    assert.ok(id,'Durable shared task on Windows before isolating Android');
    await watchTestNetwork(phone);
    try{
      adb('cmd','connectivity','airplane-mode','enable');adb('svc','wifi','disable');adb('svc','data','disable');
      await phone.wait('!navigator.onLine && window.__sfTestNetwork?.offline','Android WebView acknowledged disconnection');
      await phone.click('Tasks');await phone.click('Edit Native LAN record');
      await fill('Offline rename');await phone.click('Save task');
      await phone.wait("document.body.innerText.includes('Offline rename')",'renamed task after saving offline');
      await phone.click('Add task');await fill('Independent offline change');await phone.click('Save task');
      await phone.wait("document.body.innerText.includes('Independent offline change')",'added task after saving offline');
      await durableOfflineFixture(phone,id);
      assert.equal(windows('offline-original').trim(),id,'No Android offline edits reached Windows');
      windows('delete');
      windows('offline-tombstone',id+'\n');
      console.log('Verified both durable Android edits and the Windows deletion before reconnect');
    }finally{
      adb('cmd','connectivity','airplane-mode','disable');adb('svc','wifi','enable');adb('svc','data','enable');
    }
    await phone.wait('navigator.onLine && window.__sfTestNetwork?.online','Android WebView acknowledged reconnection');
    await phone.wait(`(()=>{
      const d=document.querySelector('dialog[data-sync-review]');
      if(d?.open)return d.textContent.includes('Offline rename')&&d.textContent.includes('Delete versus edit');
      const b=[...document.querySelectorAll('button')].find(x=>!x.disabled&&x.offsetWidth&&/^Review sync · \\d+$/.test(x.innerText.trim()));
      b?.click();return false;
    })()`,'edit versus deletion');
    windows('safe-row');
    console.log('Independent offline task committed before the edit/delete conflict was approved');
    await phone.shot('conflict');
    await confirmReview(phone,'pc');
    await phone.click('Tasks');
    await phone.wait("document.body.innerText.includes('Windows test task')&&!document.body.innerText.includes('Offline rename')",'deletion');
    await phone.shot('resolved');
    const {measure}=await import('./measure-native.mjs');
    await measure(phone,fill);
    await settings();
    console.log('Concurrent deletion and offline rename resolved after reconnect');
  }
  await phone.click('Unpair both devices');await phone.click('Unpair');
  await phone.wait("document.body.innerText.includes('Scan Windows QR code')",'revocation');
  console.log('Native QR, matching code Windows approval, first import, post-import phone task and unpair verified');
  if(process.env.OFFLINE_INSTALLER){
    const backup=async()=>{await phone.click('Home');await phone.click('Settings');await phone.click('Data & Backup')};
    const hasTask = `(${readPhone})().then(data=>data.tasks.some(t=>t.title==='Windows test task'))`;
    await phone.wait(hasTask,'durable Windows task before backup');
    await backup();
    const previousKeys=new Set((await recoveryCopies()).map(([key])=>key));
    await phone.click('Back up now');
    await phone.wait("document.body.innerText.includes('Saved a local recovery copy')",'backup');
    const copiesAfterSave=await recoveryCopies();
    const [savedKey,savedTasks]=copiesAfterSave.at(-1);
    assert.ok(!previousKeys.has(savedKey) && savedTasks.some(t=>t.title==='Windows test task'),
      'Manual backup must contain the Windows task');
    // The timing sample adds forty tasks, displayed in batches of eight.
    const findOriginal=async()=>{
      await phone.click('Tasks');
      await phone.wait(`(()=>{
        const main=document.querySelector('main[data-page="Tasks"]:not([hidden])');
        if(main?.querySelector('button[aria-label="Edit Windows test task"]')?.offsetWidth)return true;
        [...(main?.querySelectorAll('button.task-more')??[])].find(b=>b.offsetWidth&&!b.disabled)?.click();
        return false;
      })()`,'original Windows task in paginated list');
    };
    await findOriginal();
    await phone.click('Edit Windows test task');
    await phone.click('Delete');
    await phone.wait("(()=>{const b=document.querySelector('dialog.editor-confirm[open] button.danger');if(!b)return false;b.click();return true})()",'confirm task deletion');
    await phone.wait("!document.body.innerText.includes('Windows test task')",'removed test task');
    await phone.wait('('+hasTask+').then(found=>!found)','durable deletion');
    await backup();
    assert.equal((await recoveryCopies()).at(-1)[0],savedKey,'Newest backup changed after deletion');
    await phone.wait(`(()=>{const d=[...document.querySelectorAll('details')].find(e=>e.textContent.includes('Restore backup'));if(!d?.querySelector('button'))return false;d.open=true;d.querySelector('button').click();return true})()`,'manual copy');
    await phone.wait("document.body.innerText.includes('Review backup')",'review');
    await phone.click('Replace local data');
    await phone.click('Replace');
    // Replacement first saves a safety copy and commits IndexedDB. On a busy
    // guest an early route change can be overwritten by the return to Today.
    await phone.wait("!!document.querySelector('main[data-page=Today]:not([hidden])')",'restore committed and returned home');
    await phone.wait(hasTask,'durable task after restore');
    console.log('Verified the manual copy, durable deletion and durable restore');
    await findOriginal();
    await phone.wait("document.body.innerText.includes('Windows test task')",'restored task');
    await phone.shot('restored');
    console.log('Android manual backup, deletion and recovery passed');
  }
  phone.close();
}
