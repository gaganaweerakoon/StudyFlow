// Disposable prepared app. Physical window events are synthetic.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const {sample, bridge, button} = require('./acceptance.cjs');
const url = process.env.STUDYFLOW_ORIGIN || 'http://127.0.0.1:4399/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
async function check(browser, native) {
  const page = await browser.newPage({viewport:{width:1366,height:768},deviceScaleFactor:1.5});
  const data = sample(2,'light');
  data.preferences.focusAlwaysOnTop = native;
  await bridge(page,data);
  let token;
  await page.exposeFunction('nativeCall', (cmd,args)=>{
    if(cmd==='sync_focus_overlay_state') token=args.payload.token;
  });
  await page.addInitScript(()=>{
    localStorage.setItem('studyflow_floating_pip_pos',JSON.stringify({x:1250,y:676}));
    localStorage.setItem('studyflow_floating_mini_timer_pos',JSON.stringify({x:1060,y:678}));
  });
  await page.goto(url);
  await button(page,/Focus Timer/).first().click();
  const launcher=page.locator('.pip-launcher-fixed');
  const start=await launcher.boundingBox();
  assert.equal(start.y,676);
  await button(page,/Start Focus/).first().click();
  await button(page,'Pause').click();
  await button(page,/Study Planner/).click();
  const mini=page.getByRole('region',{name:'Floating Focus Mini-Timer'});
  async function clear(top) {
    await page.waitForFunction(y=>document.querySelector('.pip-launcher-fixed').getBoundingClientRect().bottom<=y,top,{timeout:3000});
  }
  if (native) {
    assert.ok(token);
    assert.equal(await mini.count(),0);
    for(const y of [675,530]){
      await page.evaluate(({y,token})=>window.fire('focus-timer-bounds',{
        token,left:1050*1.5,top:y*1.5,right:1350*1.5,bottom:750*1.5,
      }),{y,token});
      await clear(y);
    }
    await page.evaluate(token=>window.fire('focus-timer-command',{token,command:'hide'}),token);
  } else {
    await mini.waitFor();
    await clear((await mini.boundingBox()).y);
    await button(mini,'Expand mini timer').click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Floating Focus Mini-Timer"]').getBoundingClientRect().bottom<=innerHeight);
    await clear((await mini.boundingBox()).y);
    await button(mini,'Hide floating timer without stopping').click();
  }
  await page.waitForFunction(y=>document.querySelector('.pip-launcher-fixed').getBoundingClientRect().top===y,start.y);
  assert.equal(await mini.count(),0);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('studyflow_floating_pip_pos'))),{x:1250,y:676});
  await page.close();
  console.log('PASS paused timer, Pip clearance, expansion, dismissal and saved position',native?'physical bridge fixture':'DOM');
}
(async()=>{
  const browser=await chromium.launch({args:['--no-sandbox']});
  try {await check(browser,false);await check(browser,true);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
