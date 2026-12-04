// Runs against the real, locally mounted Pip components with synthetic workspace records.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');

const origin = process.env.PIP_PICKER_ORIGIN || 'http://127.0.0.1:4173';
const TITLE = 'Shared worksheet';
const DAY = '2028-02-29';

async function setup(browser, surface, viewport) {
  assert.match(origin, /^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const context = await browser.newContext({ viewport, timezoneId:'UTC', serviceWorkers:'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const provider = [];
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.fallback() : route.abort());
  await page.route('**/api/study-assistant/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/study-assistant/status') return route.fulfill({ json:{ geminiConfigured:false } });
    provider.push(path);
    return route.abort();
  });
  await page.clock.setFixedTime(new Date(DAY + 'T10:00:00Z'));
  await page.goto(origin + '/tests/pip/picker-fixture.html?surface=' + surface);
  if (surface === 'floating') await page.getByRole('button', {name:'Open Pip chat', exact:true}).click();
  const box = page.getByRole('textbox', {name:'Message Pip'});
  await box.waitFor();
  await page.locator('html[data-theme=dark]').waitFor({state:'attached'});
  const snapshot = async () => JSON.parse(await page.getByTestId('workspace-records').textContent());
  const base = await snapshot();
  const last = () => page.getByRole('article', {name:'Pip', exact:true}).last();
  const destination = async () => JSON.parse(await page.getByTestId('command-destination').textContent());
  const send = async () => page.getByRole('button',{name:'Send message',exact:true}).click();
  const edit = async value => {
    await box.fill(value);
    // Selecting the caret gives React the same input/select events as a typed draft.
    await box.press('End');
  };
  const clean = async () => {
    assert.deepEqual(provider,[],'local reads and picker interactions never call a provider');
    assert.deepEqual(await snapshot(),base);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('pip-picker-unexpected-write')),null);
  };
  return {context,page,box,last,destination,send,edit,clean};
}

async function assertFocusAndActive(f, menu, expected) {
  const active = menu.getByRole('option',{selected:true});
  assert.equal(await active.count(),1);
  assert.equal(await active.getAttribute('tabindex'),'-1');
  if (expected) assert.equal(await active.locator('.pip-popover-option-label').textContent(),expected);
  const state = await f.box.evaluate(input => ({
    focused: document.activeElement === input,
    listId: input.getAttribute('aria-controls'),
    optionId: input.getAttribute('aria-activedescendant'),
  }));
  assert.equal(state.focused,true);
  assert.equal(state.listId,await menu.getAttribute('id'));
  assert.equal(state.optionId,await active.getAttribute('id'));
  assert.ok(state.optionId && state.listId);
  assert.deepEqual(await active.evaluate(option=>{
    const label = document.getElementById(option.getAttribute('aria-labelledby'));
    const detail = document.getElementById(option.getAttribute('aria-describedby'));
    return [Boolean(label?.textContent.trim()),Boolean(detail?.textContent.trim())];
  }),[true,true]);
  return state.optionId;
}

async function assertOneVisibleDescription(option) {
  await option.scrollIntoViewIfNeeded();
  const boxMetrics=await option.evaluate(el=>{
    const label=el.querySelector('.pip-popover-option-label');
    const detail=el.querySelector('.pip-popover-option-detail');
    const clip=el.closest('.pip-popover-list').getBoundingClientRect();
    const outer=el.getBoundingClientRect();
    const r=detail.getBoundingClientRect(), top=label.getBoundingClientRect();
    const range=document.createRange(); range.selectNodeContents(detail);
    const text=range.getBoundingClientRect(), style=getComputedStyle(detail);
    return { line:parseFloat(style.lineHeight), height:r.height, wrap:style.whiteSpace,
      ellipsis:style.textOverflow, width:r.width, contentWidth:detail.scrollWidth,
      rowContained:r.top>=top.bottom-0.5 && r.bottom<=outer.bottom+0.5,
      scrollContained:r.top>=clip.top-1 && r.bottom<=clip.bottom+1,
      glyphContained:text.height>0 && text.top>=r.top-1 && text.bottom<=r.bottom+1,
    };
  });
  assert.ok(boxMetrics.height>=boxMetrics.line-0.5,JSON.stringify(boxMetrics));
  assert.equal(boxMetrics.rowContained,true,JSON.stringify(boxMetrics));
  assert.equal(boxMetrics.scrollContained,true,JSON.stringify(boxMetrics));
  assert.equal(boxMetrics.glyphContained,true,JSON.stringify(boxMetrics));
  assert.equal(boxMetrics.wrap,'nowrap');
  assert.equal(boxMetrics.ellipsis,'ellipsis');
  return boxMetrics;
}

async function checkPickerLayout(browser,surface,width) {
  const f=await setup(browser,surface,{width,height:812});
  try {
    await f.edit('/');
    const menu=f.page.getByRole('listbox',{name:'Pip commands',exact:true});
    await menu.waitFor();
    const firstId=await assertFocusAndActive(f,menu,'/due');
    await assertOneVisibleDescription(menu.getByRole('option',{name:'/due',exact:true}));
    await f.box.press('ArrowDown');
    assert.notEqual(await assertFocusAndActive(f,menu,'/tasks'),firstId);
    await assertOneVisibleDescription(menu.getByRole('option',{name:'/tasks',exact:true}));
    await f.box.press('ArrowUp');
    assert.equal(await assertFocusAndActive(f,menu,'/due'),firstId);
    let ellipsized=false;
    for(const label of ['/due','/tasks','/syllabus','/find','/agenda','/progress']) {
      const option=menu.getByRole('option',{name:label,exact:true});
      const metric=await assertOneVisibleDescription(option);
      if(metric.contentWidth>metric.width+1) ellipsized=true;
      if(surface==='full') assert.ok(metric.contentWidth<=metric.width+1,label+' desktop text should fit');
    }
    const layout=await menu.evaluate(el=>{
      const r=el.closest('.pip-command-popover').getBoundingClientRect();
      return {left:r.left,right:r.right,viewport:document.documentElement.clientWidth};
    });
    assert.ok(layout.left>=-1 && layout.right<=layout.viewport+1,JSON.stringify(layout));
    if(surface==='floating') assert.equal(ellipsized,true,'narrow descriptions use horizontal ellipsis');
    await f.box.press('Escape');
    await menu.waitFor({state:'hidden'});
    await f.box.waitFor({state:'visible'});
    assert.equal(await f.box.evaluate(el=>el===document.activeElement),true);
    assert.equal(await f.box.getAttribute('aria-activedescendant'),null);
    assert.equal(await f.box.getAttribute('aria-controls'),null);

    await f.edit('');
    await f.edit('/tas');
    const filtered=f.page.getByRole('listbox',{name:'Pip commands',exact:true});
    await filtered.waitFor();
    await assertFocusAndActive(f,filtered,'/tasks');
    await f.box.press('Enter');
    await filtered.waitFor({state:'hidden'});
    assert.equal(await f.box.inputValue(),'/tasks ');
    assert.equal(await f.box.evaluate(el=>el===document.activeElement),true);
    await f.clean();
  } finally {await f.context.close();}
}

async function startRead(f,input) {
  const before=await f.page.getByRole('article',{name:'Pip',exact:true}).count();
  await f.edit(input);
  await f.send();
  await f.page.waitForFunction(count=>document.querySelectorAll('article[aria-label="Pip"]').length===count+1,before);
  await f.last().locator('.pip-command-result').waitFor();
  return f.last();
}

async function refuseRead(f,input) {
  const before=await f.page.getByRole('article',{name:'Pip',exact:true}).count();
  await f.edit(input);
  await f.send();
  await f.page.locator('.pip-notice').filter({hasText:/supports subject filters only, not units or chapters/}).waitFor();
  assert.equal(await f.page.getByRole('article',{name:'Pip',exact:true}).count(),before);
  assert.equal(await f.box.inputValue(),input);
}

async function checkScope(f) {
  for(const name of ['tasks','due','agenda']) {
    await f.edit('/'+name+' @');
    const subjects=f.page.getByRole('listbox',{name:'Mention a subject',exact:true});
    await subjects.waitFor();
    await assertFocusAndActive(f,subjects,'Physics');
    assert.match(await f.page.locator('.pip-popover-subtitle').textContent(),/subject only/);
    if(name==='due') await subjects.getByRole('option',{name:'Physics',exact:true}).click();
    else await f.box.press('Enter');
    await subjects.waitFor({state:'hidden'});
    assert.equal(await f.box.inputValue(),'/'+name+' @Physics ');
    assert.equal(await f.box.evaluate(el=>el===document.activeElement),true);
    assert.equal(await f.page.getByRole('listbox').count(),0);
    await f.edit('/'+name+' @Physics @');
    assert.equal(await f.page.getByRole('listbox').count(),0);
    await refuseRead(f,'/'+name+' @Physics @Foundations');
  }

  await f.edit('/syllabus @');
  const subjects=f.page.getByRole('listbox',{name:'Mention a subject',exact:true});
  await subjects.waitFor();
  await f.box.press('Enter');
  const units=f.page.getByRole('listbox',{name:'Units in Physics',exact:true});
  await units.waitFor();
  await f.box.press('Tab');
  await units.waitFor({state:'hidden'});
  assert.equal(await f.box.evaluate(el=>el===document.activeElement),true);
  assert.equal(await f.box.inputValue(),'/syllabus @Physics ');
  await f.box.press('@');
  await units.waitFor();
  await assertFocusAndActive(f,units,'Foundations');
  await f.box.press('ArrowDown');
  await assertFocusAndActive(f,units,'Applied topics');
  await f.box.press('Enter');
  const chapters=f.page.getByRole('listbox',{name:'Chapters in Applied topics',exact:true});
  await chapters.waitFor();
  await assertFocusAndActive(f,chapters,'Shared chapter');
  await f.box.press('Enter');
  await chapters.waitFor({state:'hidden'});
  assert.equal(await f.box.evaluate(el=>el===document.activeElement),true);
  assert.match(await f.box.inputValue(),/@Physics @Applied topics @Shared chapter/);
  await f.send();
  const link=f.last().getByRole('link',{name:'Open chapter',exact:true});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),'#subjects?item=synthetic-phys-chapter-b&subject=synthetic-phys');
  await link.click();
  const chosen=await f.destination();
  assert.deepEqual([chosen.route,chosen.subjectId,chosen.chapterId],['subjects','synthetic-phys','synthetic-phys-chapter-b']);
  await f.page.getByRole('button',{name:'Return to fixture Pip'}).click();
  await f.box.waitFor();
  await refuseRead(f,'/tasks'); // inherited chapter cannot silently widen to subject rows
}

async function checkOneResult(f,input,expected,footer) {
  const reply=await startRead(f,input);
  const rows=reply.locator('.pip-command-result .pip-result-row');
  const entries=await rows.evaluateAll(nodes=>nodes.flatMap(row=>{
    const link=row.querySelector('a');
    return link ? [{ href:link.getAttribute('href'),title:link.textContent, row: row.textContent }] : [];
  }));
  assert.equal(entries.length,expected.length);
  assert.equal(await reply.getByRole('link',{name:TITLE,exact:true}).count(),expected.length);
  const foot=reply.locator('.pip-result-links');
  // Result entry links must never repeat in the footer.
  assert.equal(await foot.getByRole('link',{name:TITLE,exact:true}).count(),0);
  const footerLinks=await reply.locator('.pip-result-links a').allTextContents();
  assert.deepEqual(footerLinks,footer ? ['Open in Tasks'] : []);
  assert.equal(await reply.getByRole('button',{name:TITLE,exact:true}).count(),0);
  const mapped=entries.map(entry=>{
    const [route,query]=entry.href.slice(1).split('?');
    const params=new URLSearchParams(query);
    return {route,id:params.get('item'),subject:params.get('subject'),scope:params.get('scope'),row:entry.row,href:entry.href,title:entry.title};
  });
  assert.deepEqual(mapped.map(entry=>entry.id).sort(),expected.map(row=>row.id).sort());
  for(const spec of expected) {
    const entry=mapped.find(row=>row.id===spec.id);
    assert.equal(entry.route,spec.route);
    assert.equal(entry.subject,spec.subject??null);
    assert.equal(entry.scope,spec.scope??null);
    assert.equal(entry.title,TITLE);
    if(spec.row) assert.match(entry.row,spec.row);
    await f.last().locator('a').filter({hasText:TITLE}).and(f.page.locator('a[href='+JSON.stringify(entry.href)+']')).click();
    const actual=await f.destination();
    assert.equal(actual.route,spec.route);
    if(spec.route==='tasks') {
      assert.deepEqual(actual.task,{scope:spec.scope??'all',subjectId:spec.subject,taskId:spec.id});
    } else assert.deepEqual(actual.calendar,{id:spec.id,date:DAY});
    await f.page.getByRole('button',{name:'Return to fixture Pip'}).click();
    await f.box.waitFor();
  }
  if(footer) {
    await f.last().getByRole('link',{name:'Open in Tasks',exact:true}).click();
    const actual=await f.destination();
    assert.deepEqual(actual.task,{scope:footer,subjectId:'synthetic-phys'});
    await f.page.getByRole('button',{name:'Return to fixture Pip'}).click();
    await f.box.waitFor();
  }
}

async function checkScopeAndResults(browser) {
  const f=await setup(browser,'full',{width:1280,height:900});
  try {
    await checkScope(f);
    const tasks=(ids,scope,row)=>ids.map(id=>({id,route:'tasks',subject:'synthetic-phys',scope,row}));
    await checkOneResult(f,'/tasks @Physics all',tasks(['phys-a','phys-b','phys-c'],'all',/\(2028-0[23]-\d{2}\)$/u),'all');
    await checkOneResult(f,'/due @Physics today',tasks(['phys-a','phys-b'],'due-today',/\(2028-02-29\)$/u),'due-today');
    await checkOneResult(f,'/find @Physics Shared worksheet',tasks(['phys-a','phys-b','phys-c'],null,/Task ·/u));
    await checkOneResult(f,'/agenda @Physics today',[
      {id:'session-a',route:'planner',row:/09:00/u},
      {id:'session-b',route:'planner',row:/11:00/u},
      ...tasks(['phys-a','phys-b'],'due-today'),
    ]);
    await f.clean();
  } finally {await f.context.close();}
}

if(require.main===module) {
  (async()=>{
    const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM,args:['--no-sandbox']});
    try {
      await checkPickerLayout(browser,'full',1280);
      await checkPickerLayout(browser,'floating',375);
      await checkScopeAndResults(browser);
      console.log('PASS: Pip full/floating dark picker, accessible keyboard focus, honest read scope, and duplicate-title inline exact links with no writes/provider.');
    } finally {await browser.close();}
  })().catch(error=>{console.error(error.stack);process.exitCode=1;});
}
