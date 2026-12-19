// Run only as a local integration test. Every browser request is intercepted.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export async function record({origin,query,request,token,redirect_uri,code_verifier,password,rpc}) {
  const root = process.env.REVIEW_FRAMES;
  mkdirSync(root,{recursive:true});
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM});
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  const listing = JSON.parse(readFileSync(new URL('./plugin.json', import.meta.url)));
  const cases = listing.extensions['com.openai'].review.test_cases;
  let frame=0;
  const capture=()=>page.screenshot({path:join(root,String(frame++).padStart(2,'0')+'.png')});
  const date='2026-01-02';
  const note={subject:'Chemistry',title:'Ions',content:'Atoms with a charge'};
  let code;
  try {
    await page.route('**/*',async route=>{
      const req=route.request();
      const u = new URL(req.url());
      if(u.origin !== origin || u.pathname!=='/authorize')return route.abort();
      const headers=await req.allHeaders();
      const res=await request(u.pathname+u.search,{
        method:req.method(),headers,body:req.postData()??undefined,
      });
      if(res.status===302){
        const location = new URL(res.headers.get('location'));
        if(location.origin+location.pathname===redirect_uri && location.searchParams.get('state')==='test')
          code=location.searchParams.get('code');
        return route.fulfill({status:200,contentType:'text/html',body:'<p>Local callback received</p>'});
      }
      await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
    });
    await page.goto(origin+'/authorize?'+query);
    await page.getByText('Reviewer demo',{exact:true}).waitFor();
    await capture();
    await page.locator('summary').click();
    await page.getByLabel('Allow creating demo notes').check();
    await page.getByRole('button',{name:'Connect demo'}).scrollIntoViewIfNeeded();
    await capture(); // Never capture credentials or a callback.
    await page.getByLabel('Demo username').fill('reviewer');
    await page.getByLabel('Demo password').fill(password);
    await page.getByRole('button',{name:'Connect demo'}).click();
    await page.getByText('Local callback received').waitFor({timeout:5000});
    assert.ok(code);
    const result=await token({grant_type:'authorization_code',code,redirect_uri,code_verifier});
    assert.equal(result.status,200);
    const auth=await result.json();
    const logo=readFileSync(new URL('../../src-tauri/icons/icon.png',import.meta.url)).toString('base64');
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{font:22px/1.45 Arial,sans-serif;margin:0;padding:50px 80px;background:#f2f7f6;color:#143b40}
    header,footer{display:flex;align-items:center;gap:15px}header{font-weight:bold;font-size:25px}
    img{height:48px}aside{margin-left:auto;font:18px Arial;color:#425f61}
    main{margin:36px 0 26px;border:1px solid #ccdeda;border-radius:20px;background:white;padding:38px 46px;height:536px}
    label{font:bold 16px Arial;color:#247263;letter-spacing:2px}h1{max-width:990px;font-size:36px;line-height:1.2;margin:10px 0 23px}
    section{border-radius:12px;background:#12363b;color:white;padding:21px 27px}
    code{font:21px monospace;color:#90e6c4}pre{font:20px/1.32 monospace;margin:15px 0 0;white-space:pre-wrap;word-break:break-word}
    footer{font-size:19px}strong{color:#126150}progress{width:235px;height:12px;accent-color:#197365;margin-left:auto}
    </style><header><img src="data:image/png;base64,${logo}">StudyFlow Offline<aside>Local MCP test client &nbsp; / &nbsp; Synthetic workspace</aside></header>
    <main><label></label><h1></h1><section><code></code><pre></pre></section></main>
    <footer><strong>Verified response</strong><span></span><progress max="9"></progress></footer>`);
    const display=async(prompt,name,args,caption,rejected=false)=>{
      const data=await rpc(auth,name,args);
      if(rejected)assert.equal(data.code,-32602);
      else assert.ok(data.demo && !data.error);
      const report=Object.hasOwn(data,'rows')?data.rows:[data];
      const lines=report.map(row=>JSON.stringify(row).replaceAll(',"',', "')).join('\n\n');
      await page.evaluate(({prompt,method,lines,caption,index,rejected})=>{
        const set=(tag,value)=>document.querySelector(tag).textContent=value;
        set('label',(rejected?'PERMISSION AND INPUT CHECK':'TOOL REQUEST')+'   /   '+index+' OF 9');
        set('h1',prompt);set('code',method);set('pre',lines);set('span',caption);
        document.querySelector('progress').value=index;
        if(document.querySelector('section').getBoundingClientRect().bottom>641)throw Error('layout');
      },{prompt,method:name+'  '+JSON.stringify(args),lines,caption,index:frame-1,rejected});
      await capture();
      return data;
    };
    const args=[{}, {subject:'Chemistry'}, {date}, {subject:'Chemistry',from:date,to:date}, note];
    const captions=['One of two Chemistry topics complete.','One open task with a deadline.','One hour of Chemistry at 14:00 in Colombo.','20 minutes recorded.','One new demo note saved.'];
    for (const [i,c] of cases.positive.entries()) await display(c.prompt,c.tools_triggered,args[i],captions[i]);
    assert.equal((await display('Repeat the same save request.','create_note',note,'The original receipt prevents a second note.')).duplicate,true);
    for(const [i,c] of cases.negative.entries()){
      await display(c.prompt,['list_notes','delete_note','create_note'][i],
        [{},{title:'Ions'},{title:'Revision',content:'Review on Friday'}][i],
        ['No existing note text returned.','No note deleted.','A subject is required before saving.'][i],true);
    }
    assert.equal((await token({token:auth.refresh_token,token_type_hint:'refresh_token'})).status,200);
  } finally {await browser.close();}
}
