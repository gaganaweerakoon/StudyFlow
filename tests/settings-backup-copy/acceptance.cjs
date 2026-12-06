// Real Settings UI; disposable account browser IDB, synthetic desktop writer.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const origin = process.env.BACKUP_COPY_ORIGIN || 'http://127.0.0.1:4641';
const url = origin + '/tests/settings-backup-copy/fixture.html';
const uid = 'settings-backup-copy-fixture';
const desktopKey = 'settings-backup-copy-desktop-fixture';
const button=(host,name)=>host.getByRole('button',{name,exact:true});
const region=(page,name)=>page.getByRole('region',{name,exact:true});
const prefs=page=>page.getByTestId('settings-fixture-preferences').textContent().then(JSON.parse);
const automatic=page=>page.getByRole('switch',{name:'Automatic daily JSON snapshot',exact:true});
const portable=page=>region(page,'Portable study backup');

async function observe(page,desktop){
  return page.evaluate(({uid,desktop,desktopKey})=>{
    if(desktop)return {workspace:JSON.parse(localStorage.getItem(desktopKey)),slot:null};
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('studyflow-browser-workspaces',1);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        const transaction=db.transaction('account-workspaces');
        const store=transaction.objectStore('account-workspaces');
        const workspace=store.get(uid);
        const slot=store.get(['local-recovery',uid]);
        transaction.onabort=()=>{db.close();reject(transaction.error);};
        transaction.oncomplete=()=>{db.close();resolve({workspace:workspace.result,slot:slot.result??null});};
      };
    });
  },{uid,desktop,desktopKey});
}
async function until(get,test,label){
  for(let i=0;i<120;i++){
    const value=await get();
    if(test(value))return value;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out: '+label);
}
async function openProfile(root,desktop,blocked){
  const context=await chromium.launchPersistentContext(root,{viewport:{width:1280,height:950},timezoneId:'UTC',
    serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin!==origin) {blocked.external++;return route.abort();}
    if(target.pathname.endsWith('/status')&&route.request().method()==='GET'&&!route.request().postData()){
      return route.fulfill({json:{geminiConfigured:false,enabled:false,connected:false}});
    }
    if(target.pathname.startsWith('/api/')||route.request().method()!=='GET'){
      blocked.uploads.push(route.request().method()+' '+target.pathname);
      return route.abort();
    }
    return route.fallback();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2028-02-29T10:00:00.000Z'));
  await page.goto(url+(desktop?'?desktop':''));
  await button(page,'Data & Backup').click();
  await page.getByRole('heading',{name:'Data & Backup',exact:true}).waitFor();
  return {context,page};
}
async function download(page,where,name){
  const [file]=await Promise.all([page.waitForEvent('download'),button(where,name).click()]);
  return {name:file.suggestedFilename(),bytes:await fs.readFile(await file.path())};
}
async function chooseJson(page,bytes){
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button(portable(page),'Choose study backup to restore').click()]);
  await chooser.setFiles({name:'disposable-study-backup.json',mimeType:'application/json',buffer:bytes});
}
function canaries(preferences,flag){
  assert.equal(preferences.localBackupAuto,flag);
  assert.equal(preferences.major,'SYNTHETIC_LOCAL_SETTINGS_CANARY');
  assert.deepEqual(preferences.pipMemory,{feedback:'SYNTHETIC_LOCAL_MEMORY_CANARY'});
}

async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const blocked={external:0,uploads:[]};
  for(const desktop of (process.env.BACKUP_COPY_BASELINE==='1'?[false]:[false,true])){
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-settings-backup-copy-'));
    let fixture;
    try {
      fixture=await openProfile(root,desktop,blocked);
      let {page}=fixture;
      if(process.env.BACKUP_COPY_BASELINE==='1'){
        await automatic(page).waitFor();
        assert.equal(await automatic(page).getAttribute('aria-checked'),'true');
        const before=(await observe(page,false)).workspace.data;
        await automatic(page).click();
        const changed=await until(()=>observe(page,false),r=>r.workspace?.data.preferences.localBackupAuto===false,'inert boolean persisted');
        assert.deepEqual(changed.workspace.data.tasks,before.tasks);
        assert.equal(changed.slot,null);
        assert.deepEqual(blocked.uploads,[]);
        console.log('RED: actual Settings defaults the unavailable daily backup switch on; toggling wrote only a preference and created no checkpoint');
        continue;
      }

      assert.equal(await automatic(page).count(),0);
      for (const hidden of ['Same-browser recovery','Legacy SQLite import']) {
        assert.equal(await region(page,hidden).count(),0);
      }
      assert.equal(await button(page,'Load Demo Data').count(),0);
      assert.equal(await region(page,'Portable restore undo').count(),0);
      const rawCard=region(page,'Workspace data export');
      await rawCard.getByText(/can(?:not|.t) (?:be )?restore|not restorable|not a restorable/iu).waitFor();
      const flag=!desktop;
      canaries(await prefs(page),flag);
      const raw=await download(page,rawCard,'Export Workspace JSON');
      assert.match(raw.name,/^studyflow-workspace-.*[.]json$/u);
      const rawData=JSON.parse(raw.bytes.toString('utf8'));
      canaries(rawData.preferences,flag);
      assert.equal(rawData.tasks[0].id,'settings-fixture-task');
      assert.equal(Object.hasOwn(rawData,'format'),false);

      if(desktop){
        assert.equal(await portable(page).count(),0);
      } else {
        const study=await download(page,portable(page),'Download study backup');
        assert.match(study.name,/^studyflow-study-backup-.*[.]json$/u);
        const data=JSON.parse(study.bytes.toString('utf8'));
        assert.equal(data.format,'studyflow-portable-study-backup');
        assert.equal(data.version,1);
        assert.deepEqual(Object.keys(data.data),['subjects','tasks','sessions','goals']);
        assert.equal(data.data.tasks[0].id,'settings-fixture-task');
        assert.doesNotMatch(study.bytes.toString('utf8'),/SYNTHETIC_LOCAL_(?:SETTINGS|MEMORY)_CANARY/u);
        const checkpoint=await observe(page,false);
        assert.equal(checkpoint.slot,null,'opening backup settings must not create a recovery slot');
        await chooseJson(page,raw.bytes);
        await portable(page).getByRole('alert').getByText(/not a valid StudyFlow portable study backup/u).waitFor();
        assert.deepEqual(await observe(page,false),checkpoint);
        await chooseJson(page,study.bytes);
        const review=page.getByRole('dialog',{name:'Review portable study restore',exact:true});
        await review.waitFor();
        assert.deepEqual(await review.getByRole('row',{name:/^Tasks/u}).getByRole('cell').allTextContents(),['1','1']);
        await button(review,'Cancel').click();
        await review.waitFor({state:'hidden'});
        assert.deepEqual(await observe(page,false),checkpoint);
      }
      await fixture.context.close();
      fixture=await openProfile(root,desktop,blocked);page=fixture.page;
      canaries(await prefs(page),flag);
      const reopened=await observe(page,desktop);
      canaries(reopened.workspace.data.preferences,flag);
      assert.equal(reopened.workspace.data.tasks[0].title,'Synthetic study record');
      if(!desktop)assert.equal(reopened.slot,null);
      assert.deepEqual(blocked.uploads,[]);
      console.log('PASS: '+(desktop?'desktop raw export; unsupported panels hidden':'browser raw/portable distinction, preview/Cancel; retired controls hidden')+'; cold prefs/data preserved, zero upload');
    } finally {
      if(fixture)await fixture.context.close();
      await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});
    }
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
