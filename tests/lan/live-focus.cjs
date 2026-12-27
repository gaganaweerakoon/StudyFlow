// Exercise the real desktop provider and phone UI over the paired test transport.
const assert = require('node:assert/strict');
module.exports=async function liveFocus({pc,phone,live,read,connection,click,sql,skew}){
  const initial=await pc.evaluate(()=>fixture.xpPoints);
  const desktop=async predicate=>pc.waitForFunction(predicate,undefined,{timeout:12000});
  const mobile=async (check,label)=>{
    for(let n=0;n<100;n++){
      const data=await read();
      if(check(data))return data;
      await phone.waitForTimeout(120);
    }
    throw Error('Android timeout: '+label);
  };
  // Compare the effective zero points at the same instant. Sequential UI
  // reads can cross a second boundary even when both clocks agree.
  async function checkClocks(label, started) {
    const timer=(await read()).timer;
    const desktop=await pc.evaluate(()=>fixture.focusTimer);
    assert.equal(desktop.runId,timer.id);
    const delta = (timer.since - timer.spent - skew) -
      (desktop.phaseStartedAtMs - desktop.phaseBaseElapsedSeconds * 1000);
    console.log(label, {skew, anchorGapMs:delta, observedAfterMs:Date.now()-started});
    assert.ok(Math.abs(delta) < 250, 'Shared timer clocks diverged');
  }
  async function verify(n,id){
    await mobile(d=>!d.timer&&d.logs.length===n,'completed log '+n);
    await pc.waitForFunction(n=>fixture.focusHistory.length===n&&!fixture.focusTimer.runId,n,{timeout:12000});
    await live();
    const snapshot=(await sql({action:'load_snapshot'})).data;
    const data=await mobile(d=>d.progress?.xp===initial+n*60,"confirmed XP "+n);
    assert.equal(snapshot.focusHistory.length,n);
    assert.equal(snapshot.xpPoints,initial+n*60);
    const entries=data.logs.filter(l=>l.id===id);
    assert.equal(entries.length,1);
    assert.equal(entries[0].ms,Math.round(snapshot.focusHistory.find(l=>l.id===id).durationMinutes*60000));
    assert.equal(await phone.locator('dialog[data-sync-review][open]').count(),0);
    assert.equal(await pc.evaluate(()=>!!reviews.read().plan),false);
  }
  await mobile(d=>d.progress?.xp===initial,'initial shared XP');
  await pc.evaluate(()=>fixture.updatePreferences({name:'Study Tester'}));
  await mobile(d=>d.preferences?.name==='Study Tester','Windows profile');
  await click('Home');
  await click('Settings');
  await click('General');
  await connection(false);
  await phone.getByPlaceholder('What you study').fill('Chemistry');
  await mobile(d=>d.preferences?.field==='Chemistry','offline Android profile');
  await pc.evaluate(()=>fixture.updatePreferences({email:'study@example.org'}));
  await connection(true);
  await mobile(d=>d.preferences?.field==='Chemistry'&&d.preferences?.email==='study@example.org','merged profile');
  await desktop(()=>fixture.preferences.major==='Chemistry');
  console.log('Live name and two offline profile edits merged without a prompt');
  await click('Focus');
  const fromPC=Date.now();
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  const id=(await mobile(d=>d.timer?.mode==='focus','PC start')).timer.id;
  await checkClocks('Windows start',fromPC);
  await phone.waitForFunction(()=>window.syncService);
  await phone.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.mode==='paused','background PC pause');
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.mode==='focus','background PC resume');
  await phone.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await click('Pause');
  await desktop(()=>fixture.focusTimer.runId&&!fixture.focusTimer.running);
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.mode==='focus','PC resume');
  await phone.waitForTimeout(1400);
  // A failed finish cannot clear the clock or mint a reward. Retrying
  // the same action must still save exactly one session.
  await phone.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if(key==='revision'){
        IDBObjectStore.prototype.put=put;
        throw new DOMException('Full','QuotaExceededError');
      }
      return put.call(this,value,key);
    };
  });
  await click('Complete');
  await phone.getByText(/Change not applied/).waitFor({timeout:8000});
  assert.equal((await read()).timer?.id,id);
  assert.equal(await pc.evaluate(()=>fixture.xpPoints),initial);
  await click('Complete');
  await verify(1,id);
  console.log('PC start, Android pause, PC resume, Android finish, one XP grant passed');
  const fromPhone=Date.now();
  await click('Start focus');
  await desktop(()=>fixture.focusTimer.running);
  await checkClocks('Android start',fromPhone);
  const second=(await read()).timer.id;
  await phone.waitForTimeout(1500);
  await click('5 min break');
  await desktop(()=>fixture.focusTimer.phase==='break'&&fixture.focusTimer.running);
  const rest=await pc.evaluate(()=>fixture.focusTimer);
  const phoneRest=(await read()).timer;
  assert.equal(rest.totalSeconds,300);
  assert.equal(rest.pausedFocus.elapsedSeconds,Math.floor(phoneRest.spent/1000));
  assert.ok(Math.abs(rest.phaseStartedAtMs-phoneRest.since+skew)<250);
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.rest?.paused,'Windows paused break');
  await click('Resume break');
  await desktop(()=>fixture.focusTimer.phase==='break'&&fixture.focusTimer.running);
  await pc.evaluate(()=>fixture.endFocusBreak());
  await mobile(d=>d.timer?.mode==='paused','Windows ended break');
  await pc.evaluate(()=>fixture.takeFocusBreak(7));
  const seven=await mobile(d=>d.timer?.rest?.total===420,'seven-minute Windows break');
  assert.equal(seven.breakMinutes,5);
  await click('Pause break');
  await desktop(()=>fixture.focusTimer.phase==='break'&&!fixture.focusTimer.running);
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.mode==='break'&&!d.timer.rest.paused,'Windows resumed break');
  await click('End break');
  await desktop(()=>fixture.focusTimer.phase==='focus'&&!fixture.focusTimer.running);
  assert.equal(await pc.evaluate(()=>fixture.focusTimer.elapsedSeconds),rest.pausedFocus.elapsedSeconds);
  assert.equal((await read()).timer.id,second);
  await click('Resume');
  await desktop(()=>fixture.focusTimer.phase==='focus'&&fixture.focusTimer.running);
  console.log('Both devices started, paused, resumed and ended breaks without adding study time');
  await pc.evaluate(()=>fixture.toggleFocusRunning());
  await mobile(d=>d.timer?.mode==='paused','PC pause');
  await connection(false);
  await click('Resume');
  await mobile(d=>d.timer?.mode==='focus','offline resume');
  await phone.waitForTimeout(1500);
  await connection(true);
  await desktop(()=>fixture.focusTimer.running&&fixture.focusTimer.elapsedSeconds>=1);
  await pc.evaluate(()=>fixture.triggerCompleteFocusSession());
  await verify(2,second);
  console.log('Android start, PC pause, offline resume, reconnect and PC finish passed');
  await click('Start focus');
  await desktop(()=>fixture.focusTimer.running);
  const third=(await read()).timer.id;
  await phone.waitForTimeout(1800);
  await connection(false);
  await pc.reload();
  await pc.waitForFunction(id=>window.fixture?.focusTimer.runId===id&&fixture.focusTimer.running,third);
  await connection(true);
  await live();
  await connection(false);
  await click('Complete');
  await mobile(d=>!d.timer,'offline finish');
  await pc.evaluate(()=>fixture.triggerCompleteFocusSession());
  await desktop(()=>fixture.focusHistory.length===3);
  await connection(true);
  await verify(3,third);
  await connection(false);
  await Promise.all([pc.reload(),phone.reload()]);
  await pc.waitForFunction(()=>window.fixture?.focusHistory.length===3);
  await connection(true);
  await verify(3,third);
  await desktop(()=>fixture.preferences.phoneMedals?.includes('First session'));
  await pc.evaluate(()=>fixture.updatePreferences({phoneBadge:'First session'}));
  await mobile(d=>d.pinnedBadge==='First session'&&d.progress.phoneAwards.filter(t=>t==='First session').length===1,'phone badge');
  console.log('Dual offline finish, replay and durable XP across reload passed');
};
