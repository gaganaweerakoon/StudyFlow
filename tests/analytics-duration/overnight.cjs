const assert = require('node:assert/strict');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright');
const origin = process.env.FIXTURE_ORIGIN || 'http://127.0.0.1:4191';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
(async()=>{
  const b=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const p=await b.newPage({serviceWorkers:'block',timezoneId:'Asia/Colombo'});
    await p.route('**/*',r=>r.request().url().startsWith(origin+'/') ? r.continue():r.abort());
    const url=origin+'/tests/analytics-duration/fixture.html?overnight';
    await p.goto(url);
    await p.getByRole('button',{name:/^daily$/i}).click();
    const timeline=p.getByRole('figure',{name:'Hourly study timeline'});
    for(const [day,text] of [['12','10m'],['13','15m']]){
      await p.getByLabel('Study date').fill('2026-12-'+day);
      await timeline.getByText('Timed study · '+text,{exact:true}).waitFor();
    }
    await p.getByLabel('Calendar time zone').selectOption('UTC');
    await p.getByLabel('Study date').fill('2026-12-12');
    await timeline.getByText('Timed study · 25m',{exact:true}).waitFor();
    await p.getByLabel('Study date').fill('2026-12-06');
    await timeline.getByText(/1h 10m logged without an exact time/).waitFor();
    await p.goto(url+'#focus/history/F1');
    await p.reload();
    const row=p.locator('[id="focus/history/F1"][aria-current="true"]');
    await row.getByText('Overnight study').waitFor();
    assert.match(await row.innerText(),/25m/);
    console.log('PASS Colombo 10/15, UTC 25, legacy unplaced, exact Recent target after IndexedDB reopen');
  } finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
