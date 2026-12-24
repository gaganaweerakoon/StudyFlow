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
const nav=(p,name)=>button(p.locator('.pref-grid>nav'),name).click()
const tabs=['General','Appearance','Notifications','Pip','Data & Backup','Updates & About']
test('Six settings views fit desktop and narrow screens',async t=>{
 const p=await open(t,'settings')
 for(const w of [1366,1096,390,320,880]){
   await p.setViewportSize({width:w,height:820})
   for(const name of tabs){
     await nav(p,name)
     await p.waitForTimeout(120)
     if(process.env.CAPTURE&&w!==880&&w!==320)await p.screenshot({path:'../../'+name.split(' ')[0]+w+'.png'})
     const overflow=await p.locator('.pref-panel *').evaluateAll(els=>els.filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+4).map(e=>[e.tagName,e.className.toString().slice(0,35),e.scrollWidth-e.clientWidth]).slice(0,6))
     if(overflow.length)console.log(w,name,overflow)
     if(process.env.CAPTURE&&w===1366)console.log(name,await p.locator('.pref-panel :is(button,select)').evaluateAll(els=>els.map(e=>e.getAttribute('aria-label')||e.id||e.innerText.slice(0,32)).join(' / ')))
     await checkWidth(p)
   }
 }
})
test('Backup, export, inspect, restore and undo a restore in isolated IndexedDB',async t=>{
 const p=await open(t,'settings')
 await p.locator('#pref-name').fill('Original profile')
 await nav(p,'Data & Backup')
 const press=async name=>button(p.locator('.pref-panel'),name).first().click()
 p.on('console',msg=>{if(msg.type()==='error')console.log(msg.text().slice(0,195))})
 try{
 await press('Reset Data')
 await p.locator('dialog[open]').waitFor()
 await press('Close reset dialog')
 await press('Back up now')
 await button(p,'Restore').waitFor()
 await press('Restore')
 await press('Cancel')
 const files=[]
 for(const type of ['JSON','SQLite']){
   const [download]=await Promise.all([p.waitForEvent('download'),press('Export '+type)])
   assert.equal(await download.failure(),null)
   files.push(await download.path())
 }
 const input=p.locator('input[aria-label="Choose database"]')
 await input.setInputFiles({name:'invalid.sqlite',mimeType:'application/octet-stream',buffer:Buffer.from('invalid')})
 await p.locator('.pref-panel [role=alert]').waitFor()
 await nav(p,'General')
 await p.locator('#pref-name').fill('Later profile')
 await nav(p,'Data & Backup')
 await input.setInputFiles(files[1])
 await p.getByRole('dialog',{name:'Review backup'}).waitFor()
 await Promise.all([p.waitForEvent('load'),press('Restore workspace')])
 assert.equal(await p.locator('#pref-name').inputValue(),'Original profile')
 await nav(p,'Data & Backup')
 await p.locator('.pref-copy').filter({hasText:'Before restore'}).waitFor()
 await press('Restore')
 await Promise.all([p.waitForEvent('load'),press('Restore workspace')])
 assert.equal(await p.locator('#pref-name').inputValue(),'Later profile')
 }catch(e){console.log((await p.locator('main').innerText()).slice(-1050));throw e}
})
async function toggleGroup(p){
 const switches=p.locator('.pref-panel').getByRole('switch')
 for(const el of await switches.all()){
   const state=await el.getAttribute('aria-checked')
   await el.click()
   assert.notEqual(await el.getAttribute('aria-checked'),state,await el.getAttribute('aria-label'))
   await el.click()
   assert.equal(await el.getAttribute('aria-checked'),state)
 }
}
test('Profile, region, search, notifications and preferences survive reload',async t=>{
 const p=await open(t,'settings')
 await p.locator('#pref-name').fill('Trial Profile')
 await p.locator('#pref-major').fill('Physics')
 await p.locator('#pref-email').fill('student@example.com')
 await p.locator('#pref-app-lang').click()
 await p.getByRole('option',{name:/Sinhala/}).first().click()
 await p.locator('#pref-pip-lang').click()
 await p.getByRole('option',{name:/Sinhala/}).first().click()
 await p.locator('#pref-zone').click()
 await p.getByLabel('Search timezones').fill('Tokyo')
 await p.getByRole('option',{name:/Tokyo/}).first().click()
 await toggleGroup(p)
 await p.reload()
 assert.equal(await p.locator('#pref-name').inputValue(),'Trial Profile')
 assert.match(await p.locator('#pref-zone').innerText(),/Tokyo/)
 assert.match(await p.locator('#pref-app-lang').innerText(),/Sinhala/)
 const search=p.getByRole('combobox',{name:'Search settings'})
 await search.fill('no matches here')
 await button(p.locator('.sf-pref-search'),'Clear search').click()
 await search.fill('fallback')
 await search.press('Enter')
 assert.match(await p.locator('#pip-primary-lang').innerText(),/Sinhala/)
 await search.fill('sound')
 await p.getByRole('option',{name:/Sounds/}).click()
 await toggleGroup(p)
 await button(p,'Test chime').click()
 await p.goto(origin+'/')
 await p.locator('#pref-name').waitFor()
 await p.getByRole('switch',{name:'Reopen last active view'}).click()
 await p.waitForTimeout(400)
 await p.goto(origin+'/')
 await p.locator('.metrics').waitFor()
})
test('Themes, accents, density, type and streak visibility',async t=>{
 const p=await open(t,'settings')
 await nav(p,'Appearance')
 for(const el of await p.locator('.pref-themes button,.pref-colors button').all()){
   await el.click()
   assert.equal(await el.getAttribute('aria-pressed'),'true')
 }
 await button(p,'Dark').click()
 await p.getByLabel('Accent hex value').fill('654abc')
 await p.getByLabel('Accent hex value').blur()
 assert.equal(await p.getByLabel('Custom accent').inputValue(),'#654abc')
 await toggleGroup(p)
 for(const el of await p.locator('[data-pref=type] select').all())await el.selectOption({index:1})
 await button(p,'Increase text size').click()
 await button(p,'Decrease text size').click()
 await button(p,'Reset text and corners').click()
 assert.equal(await p.locator('#sf-zoom').inputValue(),'100')
 for(const label of ['Compact','Comfortable'])await tab(p,label).click()
 await p.getByRole('switch',{name:/Show focus streak/}).click()
 if(process.env.CAPTURE){
   await nav(p,'General')
   await p.getByRole('combobox',{name:'Search settings'}).fill('language')
   await p.screenshot({path:'../../dark27.png'})
 }
 await p.goto(origin+'/#dashboard')
 await p.locator('.metric-today').waitFor()
 assert.equal(await p.locator('.metric-streak').count(),0)
})
test('Pip privacy, appearance, local controls, usage and about links',async t=>{
 const p=await open(t,'settings')
 await nav(p,'Pip')
 await button(p,'Customize Pip').click()
 await button(p,'Generate random avatar').click()
 await button(p,'Cancel customization').click()
 await button(p,'Show API key').click()
 await button(p,'Hide API key').click()
 await button(p,'Save settings').click()
 await toggleGroup(p)
 for(const el of await p.locator('.pref-ai [role=combobox]:not(select)').all()){
   await el.click()
   await p.keyboard.press('Escape')
 }
 for(const el of await p.locator('.pref-ai input[type=radio]').all())await el.check()
 await p.getByRole('button',{name:/What Pip Remembers/}).click()
 for(const name of ['Rate limits','View usage']){
   await button(p,name).click()
   await button(p,'Close API usage and rate limits').click()
 }
 await nav(p,'Data & Backup')
 await toggleGroup(p)
 await nav(p,'Updates & About')
 await button(p,'Open What’s New').click()
 await button(p,"Close What's New dialog").click()
 await p.evaluate(()=>{window.urls=[];window.open=url=>window.urls.push(url)})
 for(const name of ['GitHub Repository','GitHub Releases'])await button(p,name).click()
 assert.equal(await p.evaluate(()=>window.urls.filter(url=>url.startsWith('https://github.com/')).length),2)
})
test('Recovery retention, deletion and selective reset use only the disposable workspace',async t=>{
 const p=await open(t,'settings')
 await nav(p,'Data & Backup')
 for(let i=1;i<=9;i++){
   await button(p,'Back up now').click()
   await p.locator('.pref-copy').nth(Math.min(8,i)-1).waitFor()
 }
 const copies=p.locator('.pref-copy')
 assert.equal(await copies.count(),8)
 await copies.first().getByRole('button',{name:/Delete backup from/}).click()
 await button(p,'Cancel').click()
 assert.equal(await copies.count(),8)
 await copies.first().getByRole('button',{name:/Delete backup from/}).click()
 await button(p,'Delete backup').click()
 await copies.nth(7).waitFor({state:'detached'})
 await button(p,'Reset Data').click()
 const dialog=p.getByRole('dialog',{name:'Reset workspace data'})
 assert.equal(await button(dialog,'Delete selected data').isDisabled(),true)
 await dialog.getByLabel('Select all categories').check()
 assert.equal(await dialog.locator('input:checked').count(),5)
 await dialog.getByLabel('Select all categories').uncheck()
 await dialog.getByRole('checkbox',{name:/^Tasks/}).check()
 await Promise.all([p.waitForEvent('load'),button(dialog,'Delete selected data').click()])
 await nav(p,'Data & Backup')
 await copies.nth(6).waitFor()
 await button(p,'Reset Data').click()
 assert.match(await dialog.getByRole('checkbox',{name:/^Tasks/}).locator('..').innerText(),/Tasks\s*0/)
 await button(dialog,'Cancel').click()
})
test('Sunday summary and automatic backup use the scheduled clock',async t=>{
 const p=await open(t,'settings')
 await p.clock.install({time:new Date('2026-12-27T13:00:00Z')})
 await p.reload()
 await p.getByText(/This week · .*logged · .*planned/).first().waitFor()
 await nav(p,'Data & Backup')
 await p.getByRole('switch',{name:'Automatic backups'}).check()
 await p.waitForTimeout(850)
 await p.clock.fastForward('15:01')
 await p.locator('.pref-copy').filter({hasText:'Automatic'}).first().waitFor()
})
test('Exam reminders honor the switch and show once in the selected zone',async t=>{
 const p=await open(t,'settings')
 await p.clock.setFixedTime(new Date('2026-12-22T19:15:00Z'))
 await p.locator('#pref-zone').click()
 await p.getByLabel('Search timezones').fill('Tokyo')
 await p.getByRole('option',{name:/Tokyo/}).first().click()
 await nav(p,'Notifications')
 assert.equal(await button(p,'Send test notification').count(),0)
 const toggle=p.getByRole('switch',{name:'Exam in one week'})
 if(await toggle.getAttribute('aria-checked')==='true')await toggle.click()
 await p.goto(origin+'/#exams')
 await button(p,'Edit exam').click()
 await p.locator('.exam-edit input[name=date]').fill('2026-12-30')
 await button(p,'Save exam').click()
 await p.goto(origin+'/#settings')
 await nav(p,'Notifications')
 const toast=p.locator('.sf-alert').getByText('Exam in one week')
 assert.equal(await toast.count(),0)
 await toggle.click()
 await toast.waitFor()
 await p.reload()
 await p.locator('#pref-name').waitFor()
 assert.equal(await toast.count(),0)
})
