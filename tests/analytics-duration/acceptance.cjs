const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright');
const origin = process.env.FIXTURE_ORIGIN || 'http://127.0.0.1:4191';
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const sinhala = 'රසායන විද්‍යාව සහ විශ්ලේෂණය දිගු විෂය නාමය';
const latin = 'LongLatinSubjectNameWithNoWhitespaceAndNoWrappingHint';
(async () => {
  const runner = process.env.CHROMIUM_PACKAGE ? require(process.env.CHROMIUM_PACKAGE) : null;
  const browser = await chromium.launch({
    ...(runner ? { executablePath: await runner.executablePath(), args: runner.args } : {}),
  });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
    await page.route('**/*', r => {
      const u = new URL(r.request().url());
      return u.origin === origin && !u.pathname.startsWith('/api/') ? r.continue() : r.abort();
    });
    for (const viewport of [{ width: 320, height: 840 }, { width: 1250, height: 960 }]) {
      await page.setViewportSize(viewport);
      for (const scenario of [false, true]) {
        const expected = scenario ? '1h 2m' : '1h 10m';
        const own = scenario ? ['1h 2m', '0m'] : ['5m', '1h 5m'];
        await page.goto(origin + '/tests/analytics-duration/fixture.html' + (scenario ? '?split' : ''));
        await page.getByText(expected + ' logged across all dates', { exact: true }).waitFor();
        const legend = page.getByRole('list', { name: 'Study time by subject' });
        const cells = legend.getByRole('listitem');
        assert.equal(await cells.count(), 2);
        for (const [i, name] of [sinhala, latin].entries()) {
          const li = cells.nth(i);
          await li.getByText(name, { exact: true }).waitFor();
          await li.getByText(own[i], { exact: true }).waitFor();
          const layout = await li.evaluate(el => {
            const row = el.getBoundingClientRect();
            const name = el.querySelector('span > span:last-child').getBoundingClientRect();
            const number = el.lastElementChild.getBoundingClientRect();
            return [name.right <= number.left, number.right <= row.right + 1];
          });
          assert.deepEqual(layout, [true, true], 'label and value do not overlap');
        }
        const panel = legend.locator('..');
        const sector = panel.locator('path.recharts-sector').first();
        await sector.scrollIntoViewIfNeeded();
        const point = await sector.evaluate(p => {
          const b=p.getBBox(), m=p.getScreenCTM(), svg=p.ownerSVGElement;
          for(let yi=1;yi<15;yi++) for(let xi=1;xi<15;xi++){
            const pt=svg.createSVGPoint(); pt.x=b.x+b.width*xi/15;pt.y=b.y+b.height*yi/15;
            if(p.isPointInFill(pt)){const s=pt.matrixTransform(m); return {x:s.x,y:s.y};}
          }
          return null;
        });
        assert.ok(point, 'visible chart sector has an interior point');
        await page.mouse.move(point.x,point.y);
        const tip = panel.locator('.recharts-tooltip-wrapper');
        await tip.getByText(own[0], { exact: true }).waitFor({timeout:5000});
        console.log(viewport.width, scenario ? 'split tie' : 'mixed subjects', 'header, legend, real hover pass');
      }
    }
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
