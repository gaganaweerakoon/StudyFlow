import assert from 'node:assert/strict';
import test from 'node:test';

// Start Vite on loopback port 4617, as in tests/focus-elapsed/acceptance.cjs.
test('Connected dial geometry and corrected history survive real IndexedDB reload', async t=>{
  const {chromium} = await import(process.env.PIP_DRIVER + '/index.mjs');
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  t.after(()=>browser.close());
  const page = await browser.newPage({timezoneId:'UTC'});
  const origin = 'http://127.0.0.1:4617';
  await page.route('**/*',route=>new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.clock.setFixedTime(new Date('2028-02-29T10:00:00Z'));
  await page.goto(origin+'/tests/focus-elapsed/fixture.html?scenario=scheduled');
  for (const width of [1300,960,390,320]) {
    await page.setViewportSize({width,height:850});
    let first;
    for (const name of ['Scheduled','Pomodoro','Custom']) {
      await page.getByRole('tab',{name,exact:true}).click();
      const {bounds,overflow} = await page.getByTestId('focus-timer-readout').evaluate(el=>{
        const {x,y,width,height} = el.parentElement.parentElement.getBoundingClientRect();
        const panel = document.querySelector('.focus-mode-panels');
        return {bounds:[x,y+el.closest('main').scrollTop,width,height],overflow:panel.scrollWidth-panel.clientWidth};
      });
      first ??= bounds;
      assert.deepEqual(bounds,first,name+' at '+width);
      assert.ok(overflow<=1);
      if (name==='Pomodoro' && process.env.TIMER_SHOTS)
        await page.screenshot({path:process.env.TIMER_SHOTS+'/connected'+width+'.png'});
    }
  }
  await page.setViewportSize({width:1300,height:940});
  await page.getByRole('button',{name:'Start Focus',exact:true}).click();
  await page.clock.setFixedTime(new Date('2028-03-01T06:00:00Z'));
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.getByText('Choose actual end time').click();
  await page.locator('.focus-recovery input').fill('2028-02-29T11:00');
  await page.getByText('Save corrected session').click();
  await page.waitForFunction(async ()=>{
    const db=await new Promise(resolve=>{
      const request=indexedDB.open('studyflow-browser-workspaces');
      request.onsuccess=()=>resolve(request.result);
    });
    const read=db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-focus-elapsed');
    return new Promise(resolve=>{
      read.onsuccess=()=>{db.close();resolve(read.result?.data.xpPoints===64);};
    });
  });
  await page.reload();
  const state = JSON.parse(await page.getByTestId('focus-elapsed-state').textContent());
  assert.deepEqual(state.history.map(r=>r.durationMinutes),[60,25]);
  assert.equal(state.history[1].id,'preserve-old-history');
  assert.equal(state.xp,64);
});
