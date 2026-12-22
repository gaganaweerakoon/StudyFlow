// Browser-only persistence test. Serve android/build/web on loopback.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_CORE||'playwright-core');
const profile=await mkdtemp(join(tmpdir(),'studyflow-synthetic-'));
const origin='http://127.0.0.1:'+(process.env.QA_PORT||4182);
let context;
async function launch(){
  await context?.close();
  context=await chromium.launchPersistentContext(profile,{
    executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    viewport:{width:360,height:740},permissions:[],
  });
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=context.pages()[0];
  page.setDefaultTimeout(60000);
  await page.goto(origin);
  await page.getByRole('button',{name:'Add task',exact:true}).first().waitFor();
  return page;
}
async function state(page){
  return page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('studyflow-standalone',1);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const tx=request.result.transaction('phone');
      const table=tx.objectStore('phone'),data=table.get('data'),journal=table.get('sync-v2');
      tx.oncomplete=()=>{resolve({tasks:data.result.tasks,journal:journal.result});request.result.close()};
    };
  }));
}
async function saved(page,count){
  for(let i=0;i<100;i++){
    const result=await state(page);
    if(result.journal.pending.length===count)return result;
    await page.waitForTimeout(100);
  }
  throw Error('Local save did not complete.');
}
try{
  let page=await launch();
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  const rename=async title=>{
    await page.locator('main:not([hidden]) input').first().fill(title);
    await button('Save task').click();
  };
  await button('Add task').click();
  await rename('Offline task');
  const first=await saved(page,1);
  assert.equal(first.tasks.length,1);
  page=await launch();
  assert.deepEqual(await state(page),first);
  await button('Edit Offline task').click();
  await rename('පාඩම');
  const edited=await saved(page,2);
  assert.equal(edited.tasks[0].id,first.tasks[0].id);
  page=await launch();
  assert.deepEqual(await state(page),edited);
  await button('Edit පාඩම').click();
  page.once('dialog',dialog=>dialog.accept());
  await button('Delete').click();
  const deleted=await saved(page,3);
  assert.equal(deleted.journal.pending[2].deleted,true);
  assert.equal(deleted.tasks.length,0);
  page=await launch();
  assert.deepEqual(await state(page),deleted);
  console.log('Chromium unpaired cold launch, add/edit/delete and three process restarts passed.');
}finally{
  await context?.close();
  await rm(profile,{recursive:true,force:true});
}
