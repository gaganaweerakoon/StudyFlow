import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { mountPip, waitForPip } from '../../pip/context/mount.mjs';

const root = resolve(import.meta.dirname,'../../../.studyflow-preview');
const styles = build({
  root, configFile:false, logLevel:'error', plugins:[tailwind()],
  build:{write:false,rollupOptions:{input:resolve(root,'src/index.css')}},
}).then(r=>r.output.find(asset=>asset.fileName.endsWith('.css')).source);

const start = Date.parse('2027-01-10T23:30Z');
const minute = 60000;
const timer = {
  runId:'study', mode:'Custom', phase:'focus', startedAtMs:start, running:true,
  elapsedSeconds:1200, secondsLeft:600, totalSeconds:1800, cycleCount:0,
  phaseStartedAtMs:start+40*minute, phaseBaseElapsedSeconds:1200, phaseBaseSecondsLeft:600,
  activeSpans:[{start,end:start+20*minute}], taskTitle:'Topology', subjectId:'math',
};
const profile = {
  goals:[], subjects:[{id:'math',name:'Mathematics',code:'M',chapters:[]}], tasks:[], sessions:[],
  notes:[], decks:[], flashcards:[], exams:[], quizzes:[], focusHistory:[], xpPoints:12,
  preferences:{name:'Synthetic', calendarZone:'UTC', soundAlerts:false},
  focusClock:{at:start+40*minute, timer},
};

async function setup(t, minutes) {
  const {chromium} = await import(process.env.PIP_DRIVER + '/index.mjs');
  const browser = await chromium.launch({executablePath: process.env.PIP_CHROMIUM});
  t.after(()=>browser.close());
  const page = await browser.newPage({timezoneId:'UTC',viewport:{width:375,height:667}});
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>console.error(e.message));
  await page.clock.setFixedTime(new Date(start+minutes*minute));
  await mountPip(page,profile);
  await page.addStyleTag({content:await styles});
  return page;
}

test('Restart with a paused gap, correct across midnight, reload and replay', async t=>{
  const page = await setup(t,510);
  const dialog = page.getByRole('dialog',{name:'Still studying?'});
  await dialog.waitFor();
  assert.match(await dialog.innerText(),/Mathematics/);
  assert.match(await dialog.innerText(),/Topology/);
  assert.match(await dialog.innerText(),/8h 10m/);
  await dialog.getByText('Choose actual end time').click();
  const input = dialog.locator('input');
  const save = dialog.getByText('Save corrected session');
  for (const bad of ['', '2027-01-10T23:30','2027-01-11T08:01']) {
    await input.fill(bad);
    assert.ok(await save.isDisabled());
  }
  await input.fill('2027-01-11T00:30');
  if (process.env.TIMER_SHOTS) await dialog.screenshot({path:process.env.TIMER_SHOTS+'/recovery.png'});
  assert.match(await dialog.innerText(),/Corrected focus 40m/);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await save.click();
  await dialog.waitFor({state:'hidden'});
  await page.evaluate(()=>window.app.saveWorkspace());
  for (let i=0;i<2;i++) {
    await page.reload();
    await waitForPip(page);
    const {focusHistory,xpPoints} = await page.evaluate(()=>window.disk.workspace.data);
    assert.equal(focusHistory.length,1);
    const [row] = focusHistory;
    assert.equal(row.id,'study');
    assert.equal(row.durationMinutes,40);
    assert.equal(row.endedAtMs,start+60*minute);
    assert.equal(row.completedAt,'2027-01-11');
    assert.equal(row.interval.breaks.length,1);
    assert.equal(xpPoints,72);
    if (!i) await page.evaluate(clock=>{
      const data=JSON.parse(localStorage.syntheticDisk);
      data.workspace.data.focusClock=clock;
      localStorage.syntheticDisk=JSON.stringify(data);
    },profile.focusClock);
    if (!i) {
      await page.reload();
      await waitForPip(page);
      if (await dialog.isVisible()) await dialog.getByText('End focus now').click();
    }
  }
});

test('Acknowledge once through wake and restart, then end a different multi-day run', async t=>{
  const page = await setup(t,3000);
  await page.getByText('Continue studying',{exact:true}).click();
  await page.evaluate(()=>window.app.saveWorkspace());
  await page.reload();
  await waitForPip(page);
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('resume'));
    window.dispatchEvent(new Event('pageshow'));
  });
  assert.equal(await page.locator('.focus-recovery').count(),0);
  assert.equal(await page.evaluate(()=>window.app.focusTimer.running),true);
  await page.evaluate(()=>window.app.resetFocusTimer());
  await page.evaluate(()=>window.app.toggleFocusRunning());
  await page.clock.setFixedTime(new Date(start+6000*minute));
  await page.evaluate(()=>document.dispatchEvent(new Event('resume')));
  await page.getByText('End focus now',{exact:true}).click();
  await page.evaluate(()=>window.app.saveWorkspace());
  await page.reload();
  await waitForPip(page);
  assert.deepEqual(await page.evaluate(()=>window.app.focusHistory.map(r=>r.durationMinutes)),[3000]);
});
