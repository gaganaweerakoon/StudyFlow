// Run against a prepared production build. Tauri IPC is a disposable CAS fixture.
// Real SQLite rotation is tested in studyflow-storage and the Windows updater job.
const {chromium} = require(process.env.PIP_DRIVER);
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('dist');
const server = createServer((req,res)=>{
  const file=path.resolve(root,'.'+(req.url==='/'?'/index.html':req.url.split('?')[0]));
  if (!file.startsWith(root+path.sep)|| !fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader('Content-Type',({'.html':'text/html','.js':'application/javascript','.css':'text/css','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  const page=await browser.newPage({timezoneId:'Asia/Colombo',viewport:{width:1440,height:920}});
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  const task='Chemical Kinetics – Day 01';
  try {
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.addInitScript(title=>{
      const seed={subjects:[{id:'chem',name:'Chemistry',code:'CHEM',color:'#4060ac',units:[],chapters:[],weeklyGoalHours:4}],
        tasks:[{id:'day1',subjectId:'chem',title,status:'todo',priority:'medium',dueDate:'2026-12-01',description:'',dueLabel:'2026-12-01',estimatedMinutes:150,subtasks:[]}],
        goals:[],notes:[],sessions:[],focusHistory:[],preferences:{lastSeenReleaseVersion:'2.1.7',name:'QA',email:'',major:'',reducedMotion:true,pomodoroFocusMin:25,localBackupAuto:true}};
      if (!localStorage.workspace) localStorage.workspace=JSON.stringify({revision:1,data:seed});
      window.isTauri=true;
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
        transformCallback:()=>1,unregisterCallback:()=>{},invoke:async(cmd,args={})=>{
          const key=args.document;
          if(cmd==='load_snapshot') return JSON.parse(localStorage[key]||'null');
          if(cmd==='save_snapshot'){
            if (sessionStorage.fail && key==='workspace') throw Error('Disk full');
            if ((JSON.parse(localStorage[key]||'null')?.revision??0)!==args.revision) throw Error('CAS conflict');
            const revision=args.revision+1;
            localStorage[key]=JSON.stringify({revision,data:args.data});
            return revision;
          }
          if(cmd==='offline_copy'){
            if (args.revision!==JSON.parse(localStorage.workspace).revision) throw Error('Stale backup');
            localStorage[args.action]=localStorage.workspace;
            return 'synthetic.sqlite';
          }
          if(cmd==='backup_info')return args.index!=null?{name:'synthetic.sqlite',modified:Date.now(),workspace:JSON.parse(localStorage.backup).data}:{path:'synthetic.sqlite',times:[Date.now()]};
          if(cmd==='assistant_saved_providers')return [];
          if(cmd==='check_for_app_update')return {available:false};
          if(cmd==='plugin:event|listen') return 1;
          return null;
        }};
    },task);
    await page.goto(origin);
    const click=async (text)=>page.getByText(text,{exact:true}).first().click();
    const read=()=>page.evaluate(()=>JSON.parse(localStorage.workspace).data);
    const history=async()=>{await click('Focus Timer'); await page.getByRole('tab',{name:/History/}).click();};
    await page.getByText('Dashboard',{exact:true}).first().waitFor();
    const version = require('../package.json').version;
    await page.getByText('What’s New in StudyFlow v'+version,{exact:true}).waitFor();
    await page.getByRole('button',{name:"Close What's New dialog"}).click();
    await click('Achievements');
    await page.getByText('Deep Focus Craft',{exact:true}).first().waitFor();
    await click('Pip & titles');
    await page.getByText('Lantern Scarf',{exact:true}).first().waitFor();
    await click('AI Assistant');
    await click('Set up Gemini for online replies');
    await page.getByText('Save settings',{exact:true}).first().waitFor();
    await click('Updates & About');
    await click('Check for updates');
    await page.getByText('StudyFlow v'+version+' is up to date').first().waitFor();
    await click('Subjects');
    await page.getByText('Chemistry',{exact:true}).first().waitFor();
    await history();
    await click('Log time');
    const form=page.getByRole('dialog');
    await form.locator('[name=date]').fill('2026-11-30');
    await form.locator('[name=time]').fill('09:00:00');
    await form.locator('[name=hours]').fill('2');
    await form.locator('[name=minutes]').fill('30');
    await form.locator('select').last().selectOption('day1');
    await page.evaluate(()=>sessionStorage.fail='yes');
    await click('Save study time');
    await form.getByRole('alert').waitFor();
    assert.equal((await read()).focusHistory.length,0);
    await page.evaluate(()=>delete sessionStorage.fail);
    await click('Save study time');
    await form.waitFor({state:'detached'});
    await page.waitForFunction(()=>JSON.parse(localStorage.backup).data.focusHistory[0]?.durationMinutes===150);
    const id=(await read()).focusHistory[0].id;
    async function check(seconds){
      const data=await read();
      assert.equal(data.tasks[0].status,'todo');
      assert.deepEqual(data.focusHistory.map(r=>[r.id,r.taskId,r.subjectId,r.durationMinutes*60]),[[id,'day1','chem',seconds]]);
    }
    await page.reload(); await history(); await check(9000);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await click('Data & Backup');
    await click('Restore backup'); await click('Preview backup');
    await page.getByText(/I understand this replaces/).click();
    await page.getByRole('button',{name:/Replace Workspace/i}).click();
    await page.getByText(/switched atomically/).waitFor();
    await page.reload(); await history(); await check(9000);
    await page.getByRole('button',{name:'Edit study record '+task}).click();
    await form.locator('[name=minutes]').fill('45');
    await click('Save study time');
    await form.waitFor({state:'detached'});
    await check(9900);
    await page.reload(); await history(); await check(9900);
    await click('Analytics');
    await page.getByRole('button',{name:'History',exact:true}).click();
    await page.getByRole('tab',{name:'All dates'}).click();
    const table=page.locator('.ins-history');
    await table.getByRole('searchbox').fill('CHEM');
    const edit=table.getByRole('button',{name:/Edit session/});
    await edit.click();
    await form.locator('[name=title]').fill('Review');
    await page.keyboard.press('Escape');
    await form.waitFor({state:'detached'});
    assert.equal((await read()).focusHistory[0].taskTitle, task);
    await edit.click();
    await form.locator('[name=title]').fill('Chemistry MCQ');
    await form.locator('[name=hours]').fill('0');
    await form.locator('[name=minutes]').fill('0');
    await form.locator('[name=seconds]').fill('25');
    await form.getByRole('radio',{name:'60%'}).check();
    await click('Save study time');
    await form.waitFor({state:'detached'});
    await check(25);
    await table.getByText('25s',{exact:true}).waitFor();
    await page.reload();
    await history();
    await check(25);
    const saved=(await read()).focusHistory[0];
    assert.equal(saved.taskTitle,'Chemistry MCQ');
    assert.equal(saved.qualityRating,3);
    assert.equal(await page.getByText(/sign in with google/i).count(),0);
    await click('Start focus');
    await page.waitForFunction(()=>JSON.parse(localStorage.workspace).data.focusClock?.timer.elapsedSeconds>=10,null,{timeout:16000});
    const before=(await read()).focusClock.timer;
    assert.ok(before.running && before.runId && before.activeSpans.length);
    await page.reload();
    await page.getByText('Interrupted focus session',{exact:true}).waitFor();
    const recovered=(await read()).focusClock.timer;
    assert.equal(recovered.runId,before.runId);
    assert.equal(recovered.elapsedSeconds,before.elapsedSeconds);
    await page.getByRole('dialog').getByText('Discard',{exact:true}).click();
    await click('Confirm discard');
    await check(25);
    assert.deepEqual(errors,[]);
    console.log('PASS prepared Offline History, failed write, retry, restart, backup and restore, 9000 → 9900 → 25 seconds pending');
  } catch(e){console.error(errors,(await page.locator('body').innerText()).slice(-1400)); throw e;}
  finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
