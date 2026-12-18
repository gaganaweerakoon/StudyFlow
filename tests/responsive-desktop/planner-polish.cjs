// Prepared offline app only. The in-memory Tauri bridge does not test native windows.
const assert = require('node:assert/strict');
const {sample, bridge, button} = require('./acceptance.cjs');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const url = process.env.STUDYFLOW_ORIGIN || 'http://127.0.0.1:4399/';
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
async function check(browser) {
  const page = await browser.newPage({timezoneId:'America/New_York', viewport:{width:1366,height:768}});
  const data = sample(4, 'light');
  data.preferences.calendarZone = 'Asia/Colombo';
  const event = data.sessions.find(s=>s.title==='Chemical kinetics');
  data.sessions.push({...event, id:'overlap', title:'Overlap', startHour:15.5});
  await bridge(page, data);
  await page.exposeFunction('nativeCall',()=>null);
  await page.clock.setFixedTime(new Date('2026-12-17T05:18:00Z'));
  await page.goto(url);
  await button(page,/Study Planner/).click();
  const calendar = page.locator('.planner-calendar');
  await calendar.waitFor();
  assert.equal(await calendar.locator('[title="Asia/Colombo"]').textContent(), 'UTC+05:30');
  const block = title=>calendar.locator('.planner-event').filter({has:button(page,new RegExp('^'+title+','))});
  for (const [width,height] of [[1366,768],[640,520],[1080,1500],[683,384],[390,844],[1920,1080]]) {
    await page.setViewportSize({width,height});
    const cell = page.locator('[data-planner-cell="2026-12-17/15"]');
    await cell.scrollIntoViewIfNeeded();
    const hour = await cell.boundingBox();
    const left = await block(event.title).boundingBox();
    const right = await block('Overlap').boundingBox();
    assert.ok(left.x + left.width <= right.x);
    assert.ok(Math.abs(left.y-hour.y-hour.height/4)<1);
    assert.ok(Math.abs(left.height - (2*hour.height-2))<1);
    assert.ok(await page.locator('main').evaluate(el=>el.scrollWidth===el.clientWidth && el.scrollHeight===el.clientHeight));
    assert.ok(await calendar.evaluate(el=>el.clientHeight>100));
  }
  await button(calendar,'Extend Chemical kinetics by 30 minutes').press('Space');
  await page.waitForFunction(()=>window.latest?.sessions.some(s=>s.id==='block8' && s.durationHours===2.5));
  const saved = await page.evaluate(()=>window.latest.sessions.find(s=>s.id==='block8'));
  assert.deepEqual([saved.id,saved.startHour,saved.date],[event.id,15.25,event.date]);
  console.log('PASS Colombo on New York device, resize/overlap geometry, keyboard extension and exact stored identity');
}
(async()=>{
  const b=await chromium.launch({args:['--no-sandbox'],executablePath:process.env.PIP_CHROMIUM});
  try { await check(b); } finally { await b.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
