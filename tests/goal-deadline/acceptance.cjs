const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.GOAL_DEADLINE_ORIGIN||'http://127.0.0.1:4955';
const red=process.env.GOAL_DEADLINE_BASELINE==='1';
const localDay='2028-02-29';
const first=new Date('2028-02-28T19:00:00Z'), next=new Date('2028-02-29T19:00:00Z');
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const createForm=p=>p.getByRole('dialog').filter({has:p.getByRole('heading',{name:'Create Study Goal',exact:true})});
const edit=p=>p.getByRole('dialog',{name:'Edit Goal',exact:true});
const field=d=>d.locator('input[type=date]').first();
const state=p=>p.getByTestId('fixture-goal-state').textContent().then(JSON.parse);
const head=p=>p.getByRole('heading',{name:'Goals & Targets',exact:true});
const portable=p=>p.evaluate(()=>window.fixturePortableGoalRoundTrip());
const all=p=>button(p.getByRole('group',{name:'Filter goals by status'}),/^All Goals/u);
const overdue=p=>button(p.getByRole('group',{name:'Filter goals by status'}),/^Overdue/u);
const cards=p=>p.getByRole('group',{name:'Goals view mode'});
const goal=(rows,title,id)=>rows.find(g=>g.title===title&&(!id||g.id===id));
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const opened=indexedDB.open('studyflow-browser-workspaces',1);
  opened.onerror=()=>reject(opened.error);
  opened.onsuccess=()=>{
    const db=opened.result,tx=db.transaction('account-workspaces');
    const row=tx.objectStore('account-workspaces').get('synthetic-goal-civil-deadline');
    tx.oncomplete=()=>{db.close();resolve(row.result.data.goals);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function until(read,check,label){
  for(let i=0;i<130;i++){
    const value=await read();
    if(check(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out waiting for '+label);
}
async function fresh(br,locale,fn,variant=''){
  const c=await br.newContext({locale,timezoneId:'Asia/Colombo',viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const api=[];
  await c.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.startsWith('/api/')){api.push(url.pathname);return route.abort();}
    return route.fallback();
  });
  const p=await c.newPage();
  p.setDefaultTimeout(10000);await p.clock.setFixedTime(first);
  await p.goto(origin+'/tests/goal-deadline/fixture.html?variant='+encodeURIComponent(variant));
  await head(p).waitFor();
  try{await fn(p);assert.deepEqual(api,[]);}finally{await c.close();}
}
async function draft(p,title,date){
  await button(p,'New Goal').click();const d=createForm(p);await d.waitFor();
  await d.getByPlaceholder('e.g., Complete the next practice set').fill(title);
  await d.locator('select:has(option[value=exact-chemistry])').selectOption('exact-chemistry');
  await field(d).fill(date);return d;
}
async function add(p,title,date){
  const d=await draft(p,title,date);
  await d.locator('button[type=submit]').click();await d.waitFor({state:'hidden'});
  const same=await until(()=>disk(p),rows=>rows.some(g=>g.title===title&&g.subjectId==='exact-chemistry'),'created exact Goal');
  return same.find(g=>g.title===title&&g.subjectId==='exact-chemistry');
}
async function openEdit(p,title){
  await button(p,'Edit goal '+title).first().click();
  await edit(p).waitFor();return edit(p);
}
async function save(d){
  await button(d,'Save Changes').click();await d.waitFor({state:'hidden'});
}
async function redRun(br){
  for(const locale of ['si-LK','en-US']){
    await fresh(br,locale,async p=>{
      const added=await add(p,'Exact civil goal',localDay);
      assert.notEqual(added.deadline,localDay);
      const none=await add(p,'No deadline goal','');
      assert.equal(none.deadline,'No deadline');
      assert.ok((await portable(p)).error);
      await p.clock.setFixedTime(next);
      await p.reload();await head(p).waitFor();
      await overdue(p).click();
      if(locale==='si-LK')assert.equal(await p.getByRole('heading',{name:added.title,exact:true}).count(),0);
      await all(p).click();
      const d=await openEdit(p,none.title);
      await field(d).fill(localDay);await save(d);
      const edited=await until(()=>disk(p),rows=>goal(rows,none.title)?.deadline!=='No deadline','old formatted edit');
      const written=goal(edited,none.title).deadline;
      if(locale==='en-US'){
        const reopen=await openEdit(p,none.title);
        assert.equal(await field(reopen).inputValue(),localDay);
        await field(reopen).fill('');await save(reopen);
        assert.equal(goal(await disk(p),none.title).deadline,written);
      }
      console.log('RED '+locale+': create saved localized text and empty marker, portable rejected; '+(locale==='si-LK'?'dated goal not overdue next local day.':'explicit edit clear leaves original date.'));
    });
  }
}
const exactTitle='Exact civil goal', noneTitle='No deadline goal';
const formatDate=(p,date)=>p.evaluate(day=>new Date(day+'T00:00:00Z').toLocaleDateString(undefined,{
  year:'numeric',month:'short',day:'numeric',calendar:'gregory',timeZone:'UTC',
}),date);
const subjectFilter=p=>p.getByRole('combobox',{name:'Filter goals by subject',exact:true});
async function runLocale(br,locale) {
  await fresh(br,locale,async p=>{
    const decoy=goal(await disk(p),exactTitle,'phys-decoy');
    const added=await add(p,exactTitle,localDay);
    const none=await add(p,noneTitle,'');
    assert.equal(added.deadline,localDay);
    assert.equal(none.deadline,'');
    await subjectFilter(p).selectOption('exact-chemistry');
    const formatted=await formatDate(p,localDay);
    await p.getByText('weekly goal · CHEM · '+formatted,{exact:true}).first().waitFor();
    await button(cards(p),'List').click();
    await p.getByText(formatted,{exact:true}).first().waitFor();
    await button(cards(p),'Cards').click();
    await overdue(p).click();
    assert.equal(await p.getByRole('heading',{name:exactTitle,exact:true}).count(),0,'not overdue during local due day');
    await p.clock.setFixedTime(next);
    await p.reload();await head(p).waitFor();
    await overdue(p).click();
    await p.getByRole('heading',{name:exactTitle,exact:true}).waitFor();
    assert.equal(await p.getByRole('heading',{name:noneTitle,exact:true}).count(),0);
    assert.equal((await disk(p)).find(g=>g.id===added.id).deadline,localDay);
    const originalFile=await portable(p);
    assert.ok(!originalFile.error,originalFile.error);
    assert.equal(originalFile.goals.find(g=>g.id===added.id)?.date,localDay);
    assert.equal(originalFile.goals.find(g=>g.id===none.id)?.date,'');
    await all(p).click();
    const d=await openEdit(p,exactTitle);
    assert.equal(await field(d).inputValue(),localDay);
    await field(d).fill('2028-03-15');
    await button(d,'Cancel').click();
    assert.equal((await disk(p)).find(g=>g.id===added.id).deadline,localDay);
    const d2=await openEdit(p,exactTitle);
    await field(d2).fill('');await save(d2);
    const changed=await until(()=>disk(p),rows=>rows.find(g=>g.id===added.id)?.deadline==='','explicit clear persisted');
    assert.deepEqual(changed.find(g=>g.id==='phys-decoy'),decoy);
    await overdue(p).click();
    assert.equal(await p.getByRole('heading',{name:exactTitle,exact:true}).count(),0,'cleared deadline not overdue');
    await all(p).click();
    const d3=await openEdit(p,noneTitle);
    const newDate='2028-03-04';
    await field(d3).fill(newDate);await save(d3);
    await until(()=>disk(p),rows=>rows.find(g=>g.id===none.id)?.deadline===newDate,'valid edit persisted');
    await p.reload();await head(p).waitFor();
    const reread=await portable(p);
    assert.ok(!reread.error,reread.error);
    assert.equal(reread.goals.find(g=>g.id===added.id)?.date,'');
    assert.equal(reread.goals.find(g=>g.id===none.id)?.date,newDate);
    assert.deepEqual((await disk(p)).find(g=>g.id==='phys-decoy'),decoy);
    console.log('PASS '+locale+': create/edit/clear/Cancel, local midnight vs UTC, Cards/List, exact cross-subject decoy and portable file round-trip after reload.');
  });
}
async function runLegacy(br){
  await fresh(br,'si-LK',async p=>{
    const before=await disk(p);
    await overdue(p).click();
    await p.getByRole('heading',{name:'Legacy readable',exact:true}).waitFor();
    assert.equal(await p.getByRole('heading',{name:'Legacy impossible',exact:true}).count(),0);
    assert.equal(await p.getByRole('heading',{name:'Legacy opaque',exact:true}).count(),0);
    await all(p).click();
    const opaque=await openEdit(p,'Legacy opaque');
    assert.equal(await field(opaque).inputValue(),'');
    await opaque.locator('input[type=text]').first().fill('Renamed legacy opaque');
    await save(opaque);
    const renamed=await until(()=>disk(p),rows=>Boolean(goal(rows,'Renamed legacy opaque')),'ordinary title edit persisted');
    assert.equal(goal(renamed,'Renamed legacy opaque').deadline,goal(before,'Legacy opaque').deadline);
    assert.equal(goal(renamed,'Legacy impossible').deadline,goal(before,'Legacy impossible').deadline);
    const readable=await openEdit(p,'Legacy readable');
    assert.equal(await field(readable).inputValue(),'2028-02-28');
    await field(readable).fill('');await save(readable);
    await until(()=>disk(p),rows=>goal(rows,'Legacy readable').deadline==='','readable legacy explicit clear');
    const late=await openEdit(p,'Late deadline target');
    await field(late).fill('2028-03-05');
    await button(p,'Fixture newer deadline').evaluate(el=>el.click());
    await until(()=>disk(p),rows=>goal(rows,'Late deadline target').deadline==='2028-03-09','actual newer deadline persisted');
    await button(late,'Save Changes').click();
    await late.getByRole('alert').getByText(/This goal changed/u).waitFor();
    assert.equal(goal(await disk(p),'Late deadline target').deadline,'2028-03-09');
    await button(late,'Cancel').click();
    const invalid=await draft(p,'Invalid extended year','10000-01-01');
    await invalid.locator('button[type=submit]').click();
    await invalid.getByText('Choose a valid goal deadline or leave it blank.',{exact:true}).waitFor();
    assert.equal(goal(await disk(p),'Invalid extended year'),undefined);
    console.log('PASS opaque legacy preserved, exact readable legacy clears, impossible legacy not guessed, newer date protected and invalid new civil date refused.');
  },'legacy');
  await fresh(br,'en-US',async p=>{
    const before=await disk(p);
    await button(p,'Edit goal Duplicate identity original').click();
    await until(()=>state(p),s=>s.toasts.some(t=>/This goal cannot be edited/u.test(t.text)),'ambiguous exact ID notice');
    assert.equal(await edit(p).count(),0);
    assert.deepEqual(await disk(p),before);
    console.log('PASS duplicate stable id rejected without editing either row.');
  },'duplicate');
}
async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({args:['--no-sandbox']});
  try {
    if(red){await redRun(br);return;}
    for(const locale of ['si-LK','en-US'])await runLocale(br,locale);
    await runLegacy(br);
  }finally{await br.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
