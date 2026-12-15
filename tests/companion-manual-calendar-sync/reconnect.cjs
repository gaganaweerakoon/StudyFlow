// Exercise the installed web entry with a serialized, synthetic Android bridge.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const {installFakePc} = require('../companion-binding/fakePc.cjs');
const origin = process.env.COMPANION_SWITCH_ORIGIN || 'http://127.0.0.1:4974';
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);

(async () => {
  const browser = await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(10000);
    await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    await page.addInitScript(installFakePc);
    await page.goto(origin);
    await page.evaluate(() => {
      window.fixturePc.select('A');
      const bridge = window.StudyFlowPairing;
      const request = bridge.request;
      window.requests = 0;
      bridge.request = (id, endpoint, token) => {
        if (token && ++window.requests === 1) {
          window.finishOld = () => request(id, endpoint, token);
          return;
        }
        request(id, endpoint, token);
      };
    });
    await page.getByRole('navigation',{name:'Android bottom navigation'}).getByRole('button',{name:'Settings'}).click();
    await page.getByText('PC sync',{exact:true}).click();
    await page.getByRole('button',{name:'Pair a Windows PC'}).click();
    await page.waitForFunction(() => !!window.finishOld);
    const concurrent = await page.evaluate(() => {
      for (const event of ['offline','online','focus','online']) window.dispatchEvent(new Event(event));
      const calls = window.requests;
      window.finishOld();
      return calls;
    });
    assert.equal(concurrent,1);
    await page.waitForFunction(() => window.requests >= 2);
    assert.equal(await page.evaluate(() => window.requests),2);
    assert.deepEqual(await page.evaluate(() => window.fixturePc.calls().map(x => x.type)),
      ['pair','authenticated','authenticated']);
    console.log('PASS reconnect during a busy pull yields one fresh authenticated request');
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1});
