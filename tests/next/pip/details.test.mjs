import assert from 'node:assert/strict';
import test from 'node:test';
import pagesPdf from './pages.cjs';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {mountPip,send,waitForPip} from '../../pip/context/mount.mjs';

const seed={subjects:[],tasks:[],notes:[],goals:[],sessions:[],focusHistory:[],decks:[],quizzes:[],flashcards:[],
  preferences:{name:'Synthetic',pipPrivacy:{confirmBeforeSend:true}}};
const image={mime:'image/png',detail:'standard',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
const pdf=pagesPdf(['First page','Second page']).toString('base64');
const files=[
  {id:'c',name:'sample.pdf',sizeBytes:pdf.length,sizeLabel:'1 KB',kind:'pdf',mime:'application/pdf',
    document:{name:'sample.pdf',kind:'pdf',mime:'application/pdf',pdfBase64:pdf}},
  {id:'a',name:'lesson.png',sizeBytes:68,sizeLabel:'68 bytes',kind:'image',mime:image.mime,image},
  {id:'b',name:'lesson.txt',sizeBytes:16,sizeLabel:'16 bytes',kind:'text',mime:'text/plain',
    document:{name:'lesson.txt',kind:'text',mime:'text/plain',text:'<script>LOCAL_BODY</script>'}},
];
// Exercise the real thread as soon as the interface branch is present.
const mounted=['src','.studyflow-preview/src'].map(root=>
  readFileSync(resolve(root,'assistant/AssistantChat.tsx'),'utf8').includes('<SentAttachments'));
assert.equal(mounted[0],mounted[1],'Both chat surfaces must expose the same sent-file controls');
const inThread=mounted[0];
const extraImports=inThread?'':"import {TurnActivity,SentAttachments} from './assistant/components/TurnDetails';";
const extraUi=inThread?'':`<aside aria-label="Test consumer">{assistant.active.messages.map(m=>m.role==='user'
  ? <SentAttachments key={m.id} message={m}/>
  : <TurnActivity key={m.id} steps={assistant.activityFor(m.id)}/>)}</aside>`;

async function connected(page) {
  const bundle=await build({
    stdin:{resolveDir:resolve('src'),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {AppProvider,useApp} from './context/AppContext';
      import {AssistantProvider,useAssistant} from './assistant/AssistantContext';
      import {AssistantChat} from './assistant/AssistantChat';
      ${extraImports}
      function Surface(){
        const assistant=window.assistant=useAssistant();
        window.app=useApp();
        return <>${extraUi}<AssistantChat/></>;
      }
      createRoot(document.getElementById('root')).render(<AppProvider demo>
        <AssistantProvider browserScope="synthetic-test"><Surface/></AssistantProvider>
      </AppProvider>);
    `},
    plugins:[{name:'synthetic-user',setup(b){
      b.onResolve({filter:/firebase\/AuthContext$/},()=>({path:'auth',namespace:'double'}));
      b.onLoad({filter:/.*/,namespace:'double'},()=>({contents:'export function useAuth(){return {user:null}}'}));
    }}],
    write:false,bundle:true,format:'esm',jsx:'automatic',outfile:'app.js',minify:true,
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
    loader:{'.wasm':'dataurl','.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl'},
  });
  const origin='http://127.0.0.1:3245';
  const requests=[];
  await page.route('**/*',route=>{
    const url=route.request().url();
    if (url===origin+'/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>'});
    for(const ext of ['css','js']) if(url===origin+'/app.'+ext)
      return route.fulfill({contentType:ext==='css'?'text/css':'text/javascript',body:bundle.outputFiles.find(f=>f.path.endsWith('.'+ext)).text});
    if(url===origin+'/api/study-assistant/status') return route.fulfill({json:{geminiConfigured:true}});
    if(url===origin+'/api/study-assistant/chat'){
      const request=route.request().postDataJSON();
      requests.push(request);
      if(request.prompt==='Retry fixture' && requests.filter(row=>row.prompt===request.prompt).length===1)
        return route.fulfill({status:413,body:'Gemini PRIVATE_DIAGNOSTIC'});
      const text=request.studyGeneration==='turn_intent'
        ? JSON.stringify({routingText:'Explain',explicitWrite:false,detailed:false,reminder:'none'}) : 'Synthetic reply';
      return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'text',text})+'\n{"type":"done"}\n'});
    }
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(()=>window.assistant?.configured.includes('gemini'));
  await page.evaluate(()=>assistant.updatePipPrivacy({confirmBeforeSend:true}));
  await page.waitForFunction(()=>assistant.pipPrivacy.confirmBeforeSend);
  return requests;
}

for(const offline of [true,false]) test((offline?'Desktop':'Connected')+' activity and sent files '+(inThread?'in chat':'with a stub consumer'),{
  skip:!process.env.PIP_DRIVER||!process.env.PIP_CHROMIUM,
},async()=>{
  const {chromium}=await import(process.env.PIP_DRIVER+'/index.mjs');
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:600,height:760}});
    page.setDefaultTimeout(25000);
    const errors=[];
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.message);});
    const requests=offline ? await mountPip(page,seed,{extraImports,extraUi}) : await connected(page);
    await page.route('**/pdfjs/pdf.worker.min.mjs',route=>route.fulfill({
      path:resolve(offline?'.studyflow-preview/public/pdfjs/pdf.worker.min.mjs':'public/pdfjs/pdf.worker.min.mjs'),
      contentType:'text/javascript',
    }));
    const scope=inThread?page.locator('.pip-messages-inner'):page.getByRole('complementary',{name:'Test consumer'});
    const read=()=>offline?page.evaluate(()=>window.requests):requests;
    const add=async()=>{
      await page.waitForFunction(()=>assistant.pipPrivacy.files && !assistant.busy);
      await page.evaluate(rows=>rows.forEach(item=>assistant.addAttachment(item)),files);
      await page.waitForFunction(n=>assistant.attachments.length===n,files.length);
    };
    const review=page.getByRole('dialog',{name:'What Pip will send'});
    await add();
    await send(page,'Explain');
    await review.waitFor();
    assert.equal((await read()).length,0);
    await review.getByRole('button',{name:'Send online'}).click();
    await page.waitForFunction(()=>!assistant.busy);
    assert.equal((await read()).length,1);
    assert.equal((await read())[0].documents[0].pdfBase64,pdf);
    assert.equal((await read())[0].documents[1].text,files[2].document.text);
    if(inThread) assert.doesNotMatch(await page.locator('body').innerText(),/Gemini online|Thinking…/i);
    await scope.locator('.pip-turn-activity > summary').first().click();
    await scope.getByText('Prepared attachments',{exact:true}).waitFor();
    await scope.getByRole('button',{name:'Open sample.pdf'}).click();
    const pdfViewer=page.getByRole('dialog',{name:'Attachment · sample.pdf'});
    await pdfViewer.getByRole('button',{name:'Next'}).click();
    await page.waitForFunction(()=>document.querySelector('canvas[aria-label="PDF page 2"]')?.width===800);
    await pdfViewer.getByRole('button',{name:'Previous'}).click();
    await page.keyboard.press('Escape');
    await scope.getByRole('button',{name:'Open lesson.png'}).click();
    await page.getByRole('button',{name:'Enlarge image'}).click();
    await page.getByRole('button',{name:'Fit image'}).waitFor();
    await page.keyboard.press('Escape');
    await scope.getByRole('button',{name:'Open lesson.txt'}).click();
    const preview=page.getByRole('dialog',{name:/Attachment · lesson.txt/});
    assert.equal(await preview.locator('pre').textContent(),files[2].document.text);
    assert.equal(await preview.locator('script').count(),0);
    assert.equal(await preview.getByRole('link').getAttribute('download'),'lesson.txt');
    await page.evaluate(()=>assistant.updatePipPrivacy({files:false}));
    await preview.getByText(/File access is off/).waitFor();
    assert.equal(await preview.locator('pre,a').count(),0);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>assistant.updatePipPrivacy({files:true}));
    // Attachment admission checks the committed policy and active chat.
    await page.waitForFunction(()=>assistant.pipPrivacy.files);
    if(offline){
      await page.evaluate(()=>host.flush());
      await page.reload();
      await waitForPip(page);
      await page.evaluate(()=>assistant.switchChat(assistant.conversations.find(chat=>chat.messages.length).id));
      await page.waitForFunction(()=>assistant.active.messages.length===2);
    }
    await add();
    await scope.getByRole('button',{name:'Open lesson.txt'}).click();
    await preview.getByText(/Only the file details/).waitFor();
    if(!offline) {
      await page.keyboard.press('Escape');
      await preview.waitFor({state:'hidden'});
      await send(page,'Retry fixture');
      await review.getByRole('checkbox',{name:'Include Attachments'}).uncheck();
      await review.getByRole('button',{name:'Send online'}).click();
      await page.waitForFunction(()=>assistant.failedAttempts.length===1);
      const failed=await page.evaluate(()=>assistant.failedAttempts[0]);
      assert.match(failed.errorMessage,/too large/);
      assert.deepEqual(failed.attachments,[]);
      assert.doesNotMatch(JSON.stringify(failed),/PRIVATE_DIAGNOSTIC|LOCAL_BODY/);
      await page.evaluate(id=>{assistant.retryFailedAttempt(id);assistant.retryFailedAttempt(id);},failed.id);
      await review.waitFor();
      assert.doesNotMatch(await review.textContent(),/lesson.txt|sample.pdf/);
      await review.getByRole('button',{name:'Send online'}).click();
      await page.waitForFunction(()=>!assistant.busy);
      assert.equal(requests.length,3);
      for(const request of requests.slice(1)){
        assert.equal(request.documents,undefined);
        assert.equal(request.image,undefined);
        assert.deepEqual(request.history,[]);
        assert.equal(request.workspaceActions,false);
      }
      assert.equal(await page.evaluate(()=>assistant.active.messages.length),4);
      await page.evaluate(()=>assistant.updatePipPrivacy({confirmBeforeSend:false}));
      await page.waitForFunction(()=>!assistant.pipPrivacy.confirmBeforeSend);
      await page.evaluate(item=>assistant.addAttachment(item),files[1]);
      await page.waitForFunction(()=>assistant.attachments.length===1);
      await page.evaluate(()=>{void assistant.send();});
      await review.getByRole('checkbox',{name:'Include Attachments'}).uncheck();
      const accept=review.getByRole('button',{name:'Send online'});
      assert.equal(await accept.isDisabled(),true);
      await review.getByRole('checkbox',{name:'Include Attachments'}).check();
      await accept.click();
      await page.waitForFunction(()=>!assistant.busy);
      assert.equal(requests.length,4);
      assert.deepEqual(requests.at(-1).image,image);
      assert.deepEqual(requests.at(-1).history,[]);
      assert.equal(requests.at(-1).context,'');
      assert.equal(requests.at(-1).workspaceActions,false);
      await send(page,'Explain the water cycle');
      await page.waitForFunction(()=>!assistant.busy);
      assert.equal(requests.at(-1).prompt,'Explain the water cycle');
    }
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
