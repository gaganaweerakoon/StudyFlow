// Run against Vite with WEB_FIXTURE=1 or against the disposable prepared build.
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const {bridge,button,sample}=require('./acceptance.cjs');
const assert=require('node:assert/strict');
const url=process.env.STUDYFLOW_ORIGIN||'http://127.0.0.1:4399/';
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
const web=process.env.WEB_FIXTURE==='1';
async function check(browser){
  const p=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  p.setDefaultTimeout(8000);
  await p.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  if(!web){
    const d=sample(2,'light');
    d.preferences.autoCheckUpdates=false;
    await bridge(p,d);
    await p.exposeFunction('nativeCall',()=>null);
    await p.addInitScript(()=>{
      const invoke=window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke=async (cmd,args)=>{
        if(cmd==='check_for_app_update')return {available:true,version:'2.6.0',current_version:'2.5.0'};
        if(cmd==='download_app_update'){window.requested=args;return new Promise(resolve=>{window.complete=resolve;});}
        if(cmd.includes('install'))window.installed=true;
        return invoke(cmd,args);
      };
    });
  }
  await p.goto(url+(web?'?demo=1':''));
  if(!web){
    await button(p,/Focus Timer/).first().click();
    await button(p,/Start focus/i).first().click();
    await button(p,'Pause').click();
    await button(p,'Resume').waitFor();
  }
  await button(p,/^Settings/).first().click();
  await button(p,/Updates & About/).first().click();
  if(web){
    await p.getByText(/Windows update checks are available/).waitFor();
    assert.equal(await button(p,'Check for updates').count(),0);
    assert.doesNotMatch(await p.locator('body').innerText(),/is up to date|Last checked:/i);
    console.log('PASS web demo Settings has no native check, fabricated success or timestamp');
  }else{
    await p.getByText(/No update check confirmed/).waitFor();
    await button(p,'Check for updates').press('Enter');
    await button(p,'Download Update').click();
    const progress=p.getByRole('progressbar',{name:'Update download'});
    await progress.waitFor();
    assert.deepEqual(await p.evaluate(()=>window.requested),{targetVersion:'2.6.0',full:true});
    assert.equal(await progress.getAttribute('value'),null);
    await p.evaluate(()=>window.fire('update-download-progress',{downloaded:300,total:1000,speed_bps:100}));
    await p.waitForFunction(()=>document.querySelector('progress[aria-label="Update download"]')?.value===30);
    await p.evaluate(()=>window.complete());
    await p.getByText('Finish your focus session before restarting.').waitFor();
    assert.ok(await button(p,'Restart & Update').isDisabled());
    assert.ok(!await p.evaluate(()=>window.installed));
    console.log('PASS prepared Settings, idle, indeterminate and 30% progress, restart deferred on immediate pause');
  }
}
(async()=>{
 const b=await chromium.launch({args:['--no-sandbox']});
 try{await check(b);}catch(e){console.error((await b.contexts()[0].pages()[0].locator('body').innerText()).slice(0,600));throw e;}
 finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
