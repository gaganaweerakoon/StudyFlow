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
const capture=async (p,name,where='main')=>{
  if(!process.env.CAPTURE)return;
  await p.mouse.move(1,1);
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForTimeout(360);
  await p.locator(where).screenshot({path:process.env.CAPTURE+'/Pip-'+name+'.png',animations:'disabled'});
};
async function setup(t,dark=false){
  const p=await open(t,dark?'dashboard':'assistant');
  if(dark){
    await button(p,'Theme and appearance').click();
    await button(p,'Dark').click();
    await p.locator('html.dark').waitFor();
    await p.keyboard.press('Escape');
    await p.goto(origin+'/#assistant');
  }
  await p.locator('.pip-input textarea').waitFor();
  return p;
}
async function sendCommand(p,command){
  const input=p.locator('.pip-input textarea');
  await input.fill(command);
  await input.press('Enter');
  await p.waitForTimeout(650);
  console.log(command,(await p.locator('.pip-messages').innerText()).slice(0,165));
}
const fit=async p=>{
  await checkWidth(p);
  assert.deepEqual(await p.locator('.pip-message,.pip-input,.pip-input-bar,.pip-chat-content,.pip-messages,.pip-agenda,.pip-data,.pip-snippet,.pip-composer').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.className,e.scrollWidth,e.clientWidth])),[]);
}
test('Linked agenda, edit, copy, note and regenerate controls',async t=>{
  const p=await setup(t,true);
  await p.setViewportSize({width:1207,height:909});
  await button(p,"Today's agenda").click();
  await p.locator('.pip-agenda').waitFor();
  await capture(p,'Agenda');
  await fit(p);
  assert.ok(await p.locator('.pip-agenda a').count());
  await p.setViewportSize({width:390,height:845});
  await capture(p,'Mobile');
  await fit(p);
  await button(p,'Edit message').click();
  await p.getByLabel('Edit your message').press('Escape');
  await p.setViewportSize({width:1207,height:909});
  await p.context().grantPermissions(['clipboard-read','clipboard-write']);
  await button(p,'Copy reply').click();
  assert.match(await p.evaluate(()=>navigator.clipboard.readText()),/Agenda/);
  await button(p,'Regenerate reply').click();
  await p.locator('.pip-agenda').waitFor();
  await button(p,'Save reply as note').click();
  await p.waitForTimeout(350);
  assert.match(await p.locator('main').innerText(),/Saved to Notes|Added to preview/);
});
test('Local worked example, readable math, charts, code, clipboard and line wrap',async t=>{
  const p=await setup(t,true);
  await p.setViewportSize({width:1270,height:1290});
  await sendCommand(p,'/example');
  await capture(p,'ExampleTable');
  await p.locator('.pip-data').waitFor();
  assert.ok(await p.locator('.katex').count());
  await button(p,'Line chart').click();
  await p.locator('.pip-data .recharts-line-curve').waitFor();
  await capture(p,'Example');
  await fit(p);
  await button(p,'Bar chart').click();
  await p.locator('.pip-data .recharts-bar').waitFor();
  await button(p,'Table').click();
  assert.equal(await p.locator('.pip-data tbody tr').count(),5);
  await p.context().grantPermissions(['clipboard-read','clipboard-write']);
  await button(p,'Copy code').click();
  assert.match(await p.evaluate(()=>navigator.clipboard.readText()),/\n    return 0.5/);
  await button(p,'Wrap lines').click();
  assert.equal(await p.locator('.pip-snippet pre').getAttribute('data-wrap'),'true');
  await button(p,'Line chart').click();
  for(const width of [768,390,320]){
    await p.setViewportSize({width,height:830});
    await p.waitForTimeout(300);
    await fit(p);
  }
});
test('Progress chart and subject filters',async t=>{
  const p=await setup(t);
  await p.setViewportSize({width:1280,height:1150});
  await button(p,'Study progress').click();
  await p.locator('.pip-week .recharts-bar').first().waitFor();
  await capture(p,'Progress');
  await fit(p);
  await p.getByLabel('Progress subject').selectOption({label:'Chemistry'});
  await p.getByLabel('AI review focus').selectOption('Tasks');
  await p.setViewportSize({width:360,height:800});
  await p.waitForTimeout(350);
  await fit(p);
});
test('Composer commands preserve draft, keyboard, mentions, data controls, recovery',async t=>{
  const p=await setup(t,true);
  await p.setViewportSize({width:1207,height:909});
  const input=p.locator('.pip-input textarea');
  await input.fill('tomorrow');
  await button(p,'Browse commands').click();
  await p.locator('.pip-command-popover').waitFor();
  await input.press('Escape');
  assert.equal(await input.inputValue(),'tomorrow');
  await button(p,'Browse commands').click();
  await p.locator('.pip-popover-option').filter({hasText:'/agenda'}).first().click();
  assert.equal((await input.inputValue()).trim(),'/agenda tomorrow');
  await input.press('Shift+Enter');
  assert.ok((await input.inputValue()).includes('\n'));
  await input.fill('');
  await button(p,'Mention subject, unit, or chapter').click();
  await p.locator('.pip-command-popover').waitFor();
  await input.press('Escape');
  await input.fill('');
  await button(p,'Tag workspace channel').click();
  await p.locator('.pip-command-popover').waitFor();
  await input.press('Escape');
  await input.fill('/agenda');
  await input.press('Enter');
  await p.locator('.pip-agenda').waitFor();
  await button(p,'Browse commands').click();
  await capture(p,'Composer');
  await input.press('Escape');
  await button(p,'Context and privacy controls').click();
  await p.getByRole('dialog',{name:'Context and privacy'}).waitFor();
  await capture(p,'Privacy');
  await p.keyboard.press('Escape');
  await p.locator('.pip-preferences').waitFor({state:'hidden'});
  await button(p,'Recover a missed lesson').click();
  await p.locator('dialog[open],[role=dialog]:visible').first().waitFor();
});

test('Command picker accepts typing, returns to draft, example survives thread switches',async t=>{
  const p=await setup(t);
  const input=p.locator('.pip-input textarea');
  await button(p,'Browse commands').click();
  await input.pressSequentially('exa');
  assert.equal(await input.inputValue(),'/exa');
  await input.press('Enter');
  assert.equal((await input.inputValue()).trim(),'/example');
  await input.press('Enter');
  await p.locator('.pip-snippet').waitFor();
  assert.match(await p.locator('.pip-header').innerText(),/Motion under constant acceleration/);
  await button(p,'New chat').click();
  await button(p,'Toggle chat history').click();
  await p.locator('.pip-history-thread').filter({hasText:'Motion under constant acceleration'}).click();
  await p.locator('.pip-snippet').waitFor();
  await p.reload();
  await button(p,"Toggle chat history").waitFor();
  if(!await p.locator(".pip-history").isVisible()) await button(p,"Toggle chat history").click();
  await p.locator(".pip-history-thread").filter({hasText:"Motion under constant acceleration"}).click();
  await p.locator('.pip-snippet').waitFor();
});
test('Progress respects workspace privacy and mobile popover boundaries',async t=>{
  const p=await setup(t);
  await button(p,'Study progress').click();
  await p.locator('.pip-week').waitFor();
  await button(p,'Workspace access').click();
  await p.getByText(/Study data access is paused/).waitFor();
  assert.equal(await p.locator('.pip-week').count(),0);
  await button(p,'Workspace access').click();
  await p.locator('.pip-week').waitFor();
  await p.setViewportSize({width:320,height:660});
  await button(p,'Context and privacy controls').click();
  const dialog=p.locator('.pip-preferences');
  await dialog.waitFor();
  await p.waitForTimeout(280);
  const box=await dialog.boundingBox();
  assert.ok(box.x>=0 && box.x+box.width<=321 && box.y>=0 && box.y+box.height<=661);
  await dialog.getByRole('checkbox').first().click();
  await p.keyboard.press('Escape');
  await p.getByText(/Study data access is paused/).waitFor();
  await fit(p);
});
test('Agenda links lead to the scheduled item',async t=>{
  const p=await setup(t);
  await button(p,"Today's agenda").click();
  await p.locator('.pip-agenda a').first().click();
  await p.waitForURL(/#planner/);
});

test('Floating chat composes local commands and opens the same thread on the full page',async t=>{
  const p=await open(t,'dashboard');
  await button(p,'Open Pip chat').click();
  const floating=p.locator('.pip-chat-floating');
  await floating.waitFor();
  await floating.locator('.pip-input textarea').fill('/agenda');
  await button(floating,'Send message').click();
  await floating.locator('.pip-agenda').waitFor();
  await p.setViewportSize({width:360,height:790});
  await p.waitForTimeout(380);
  const bar=await floating.locator('.pip-input-bar').evaluate(e=>e.scrollWidth-e.clientWidth);
  assert.ok(bar<2);
  await capture(p,'Float','.pip-chat-floating');
  assert.ok(await floating.locator('.pip-header').evaluate(e=>e.scrollWidth<=e.clientWidth));
  await button(floating,'Open full assistant').click();
  await p.locator('.pip-chat-page .pip-agenda').waitFor();
});
