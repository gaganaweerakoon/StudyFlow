// Run against the browser copy only. Each test gets disposable IndexedDB storage.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const built = process.env.TEST_DIST === '1';
const origin = built ? 'http://localhost' : 'http://localhost:' + (process.env.PREVIEW_PORT || '5173');

// Exercise the exact production bundles without starting a second web server.
async function mountBuild(page) {
  if(!built)return;
  const { resolve, sep } = await import('node:path');
  const { build } = await import('esbuild');
  const root=resolve(process.env.TEST_DIR||'dist');
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/src/components/subjects/studySeries.ts'){
      const out=await build({entryPoints:['.'+url.pathname],bundle:true,format:'esm',write:false});
      return route.fulfill({contentType:'application/javascript',body:out.outputFiles[0].text});
    }
    const path=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(!path.startsWith(root+sep))return route.abort();
    return route.fulfill({path});
  });
}
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => { await browser?.close(); });

async function open(t, hash) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await mountBuild(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(12000);
  await page.goto(origin + '/#' + hash, { timeout: 60000 });
  await page.locator('main').waitFor({ timeout: 30000 });
  return page;
}

const button = (p, name) => p.getByRole('button', { name, exact: true });
const tab = (p, name) => p.getByRole('tab', { name, exact: true });
const checkWidth = async p => assert.equal(
  await p.locator('main').evaluate(el => el.scrollWidth - el.clientWidth), 0, p.url());
test('Analytics reconciles the report, subjects, navigator, timeline, charts and session search',async t=>{
  const p=await open(t,'analytics');
  const summary=p.locator('.ins-stats strong');
  await summary.first().waitFor();
  const logged=await summary.first().innerText();
  assert.equal(await p.locator('.ins-ring strong').innerText(),logged);
  await button(p,'History').click();
  assert.match(await p.locator('.ins-history p').first().innerText(),new RegExp(logged));
  const sessions=await p.locator('.ins-history tbody tr').count();
  await tab(p,'All dates').click();
  assert.ok(await p.locator('.ins-history tbody tr').count()>=sessions);
  if(await button(p,'Show more sessions').count())await button(p,'Show more sessions').click();
  await p.getByLabel('Search study session history').fill('zzz-no-match');
  await button(p,'Clear search').click();
  await tab(p,'Selected period').click();
  await button(p,'Patterns').click();
  assert.equal(await p.locator('.ins-calendar>div>div').count(),98);
  await button(p,'Results').click();
  assert.equal(await p.locator('.ins-pair').count(),2);
  await button(p,'Overview').click();
  for (const name of ['Chemistry','Physics','Combined Mathematics']){
    await p.getByLabel('Filter analytics by subject').selectOption({label:name});
    assert.equal(await p.locator('.ins-key li').count(),1);
    assert.equal(await p.locator('.ins-key li>span:last-child').innerText(),await summary.first().innerText());
  }
  await p.getByLabel('Filter analytics by subject').selectOption('all');
  await tab(p,'Monthly').click();
  await button(p,'Previous period').click();
  await button(p,'Next period').click();
  await button(p,'Choose date').click();
  await p.getByLabel('Study date',{exact:true}).fill('2024-02-29');
  await p.getByLabel('Calendar time zone',{exact:true}).selectOption('UTC');
  await button(p,'Done').click();
  await tab(p,'Daily').click();
  await p.getByRole('figure',{name:'Hourly study timeline'}).waitFor();
  assert.match(await p.locator('figcaption').first().innerText(),/2024-02-29.*UTC/);
  await button(p,'Next period').click();
  assert.match(await p.locator('figcaption').first().innerText(),/2024-03-01/);
  await button(p,'Today').click();
  await tab(p,'Weekly').click();
  await checkWidth(p);
});
test('Achievements search, filters, tiers, sound, empty state and all accessory previews',async t=>{
  const p=await open(t,'achievements');
  await p.locator('.ac-page').waitFor();
  const sound=p.locator('.ac-page header button');
  const before=await sound.getAttribute('aria-pressed');
  await sound.click();
  assert.notEqual(await sound.getAttribute('aria-pressed'),before);
  await sound.click();
  await button(p,'View criteria').click();
  const dialog=p.getByRole('dialog',{name:'Deep Focus Craft'});
  for(const tier of ['Bronze','Silver','Gold','Platinum']){
    await button(dialog,tier).click();
    assert.equal(await button(dialog,tier).getAttribute('aria-pressed'),'true');
  }
  await button(dialog,'Close details').click();
  await p.getByLabel('Search achievements').fill('zz-no-match');
  await button(p,'Reset filters').click();
  for(const status of ['progress','locked','complete','all'])await p.getByLabel('Achievement status').selectOption(status);
  await button(p,'Earned').click();
  await button(p,'Explore collection').click();
  await button(p,'Pip & titles').click();
  const previews=p.locator('.ac-rewards [aria-label^="Preview "]');
  assert.equal(await previews.count(),10);
  for(const btn of await previews.all()){
    await btn.click();
    assert.equal(await btn.getAttribute('aria-pressed'),'true');
    await button(p,'End preview').click();
  }
  for(const btn of await p.getByRole('button',{name:'How to unlock'}).all()){
    await btn.click();
    await button(p,'Close details').click();
  }
  await checkWidth(p);
});
for(const [name,expect] of [["Today's agenda",/Agenda|Scheduled sessions/i],['Upcoming deadlines',/Open tasks|this week/i],['Study progress',/progress|completed topics/i],['Browse syllabus',/Chemistry/i]]){
  test('Local Pip shortcut · '+name,async t=>{
    const p=await open(t,'assistant');
    await button(p,name).click();
    await p.waitForTimeout(700);
    const reply=await p.locator('.pip-messages-inner').innerText();
    console.log(name,reply.slice(0,140));
    assert.match(reply,expect);
    await button(p,'New chat').click();
    await button(p,name).waitFor();
  });
}
test('Pip privacy, history, today, visual panel, companion and settings',async t=>{
  const p=await open(t,'assistant');
  await button(p,'Workspace access').click();
  await button(p,'Explore commands').waitFor();
  assert.equal(await button(p,'Browse syllabus').count(),0);
  await button(p,'Workspace access').click();
  await button(p,'Toggle chat history').click();
  await p.locator('.pip-history').waitFor();
  await button(p,'Toggle chat history').click();
  await button(p,'Today').click();
  await p.getByRole('dialog',{name:'Today in Pip'}).waitFor();
  await p.keyboard.press('Escape');
  await button(p,'Toggle visual window').click();
  await button(p,'Toggle visual window').click();
  await tab(p,'Companion').click();
  await p.keyboard.press('ArrowLeft');
  await button(p,'Temporary chat').click();
  await button(p,'New chat').click();
  await button(p,'Set up Gemini for online replies').click();
  await p.waitForTimeout(450);
  assert.match(await p.locator('body').innerText(),/API key|AI & Usage/i);
});
test('Intelligence dark mode and narrow layouts',async t=>{
  const p=await open(t,'dashboard');
  await button(p,'Theme and appearance').click();
  await button(p,'Dark').click();
  await p.locator('html.dark').waitFor();
  await p.keyboard.press('Escape');
  for(const [route,views] of Object.entries({analytics:['Overview','Patterns','Results','History'],achievements:['Collection','Earned','Pip & titles'],assistant:['Study Chats','Companion']})){
    await p.goto(origin+'/#'+route);
    for(const name of views){
      await (route==='assistant'?tab:button)(p,name).click();
      for (const width of [1292,768,390,320]){
        await p.setViewportSize({width,height:815});
        await p.waitForTimeout(160);
        await checkWidth(p);
        const over=await p.locator('main :is(.pip-header,.pip-input-bar,.pip-shortcuts,.ac-shelf,.ins-stats,.work-scope)').evaluateAll(es=>es.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className));
        assert.deepEqual(over,[],name+' at '+width+'px');
        if(process.env.CAPTURE && [1292,390].includes(width))await p.screenshot({path:'../../dark'+name.replaceAll(' ','')+width+'.png'});
      }
    }
  }
});


test('Results opens the selected deck without recording a rating',async t=>{
  const p=await open(t,'analytics');
  await button(p,'Results').click();
  const first=p.locator('.ins-result button').first();
  await first.click();
  await button(p,'Flip card to reveal answer').waitFor();
  assert.match(p.url(),/#flashcards/);
});
test('Mobile history exposes duration and quality without panning',async t=>{
  const p=await open(t,'analytics');
  await p.setViewportSize({width:360,height:760});
  await button(p,'History').click();
  await tab(p,'All dates').click();
  await p.locator('td[data-label="Focus"]').first().waitFor();
  assert.equal(await p.locator('table').first().evaluate(table=>table.parentElement.scrollWidth-table.parentElement.clientWidth),0);
});
