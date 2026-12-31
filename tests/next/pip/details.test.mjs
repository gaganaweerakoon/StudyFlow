import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {mountPip,send,waitForPip} from '../../pip/context/mount.mjs';

const seed={subjects:[],tasks:[],notes:[],goals:[],sessions:[],focusHistory:[],decks:[],quizzes:[],flashcards:[],
  preferences:{name:'Synthetic',pipPrivacy:{confirmBeforeSend:true}}};
const image={mime:'image/png',detail:'standard',base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='};
const files=[
  {id:'a',name:'lesson.png',sizeBytes:68,sizeLabel:'68 bytes',kind:'image',mime:image.mime,image},
  {id:'b',name:'lesson.txt',sizeBytes:16,sizeLabel:'16 bytes',kind:'text',mime:'text/plain',
    document:{name:'lesson.txt',kind:'text',mime:'text/plain',text:'<script>LOCAL_BODY</script>'}},
];
const extraImports="import {TurnActivity,SentAttachments} from './assistant/components/TurnDetails';";
const extraUi=`<aside aria-label="Test consumer">{assistant.active.messages.map(m=>m.role==='user'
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

for(const offline of [true,false]) test((offline?'Desktop':'Connected')+' activity and sent files with a stub consumer',{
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
    const scope=page.getByRole('complementary',{name:'Test consumer'});
    const read=()=>offline?page.evaluate(()=>window.requests):requests;
    const add=()=>page.evaluate(rows=>rows.forEach(item=>assistant.addAttachment(item)),files);
    const review=page.getByRole('dialog',{name:'What Pip will send'});
    await add();
    await send(page,'Explain');
    await review.waitFor();
    assert.equal((await read()).length,0);
    await review.getByRole('button',{name:'Send online'}).click();
    await page.waitForFunction(()=>!assistant.busy);
    assert.equal((await read()).length,1);
    assert.equal((await read())[0].documents[0].text,files[1].document.text);
    await scope.locator('summary').click();
    await scope.getByText('Prepared attachments',{exact:true}).waitFor();
    await scope.getByRole('button',{name:'Open lesson.png'}).click();
    await page.getByRole('button',{name:'Enlarge image'}).click();
    await page.getByRole('button',{name:'Fit image'}).waitFor();
    await page.keyboard.press('Escape');
    await scope.getByRole('button',{name:'Open lesson.txt'}).click();
    const preview=page.getByRole('dialog',{name:/Attachment · lesson.txt/});
    assert.equal(await preview.locator('pre').textContent(),files[1].document.text);
    assert.equal(await preview.locator('script').count(),0);
    assert.equal(await preview.getByRole('link').getAttribute('download'),'lesson.txt');
    await page.evaluate(()=>assistant.updatePipPrivacy({files:false}));
    await preview.getByText(/File access is off/).waitFor();
    assert.equal(await preview.locator('pre,a').count(),0);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>assistant.updatePipPrivacy({files:true}));
    if(offline){
      await page.evaluate(()=>host.flush());
      await page.reload();
      await waitForPip(page);
      await page.evaluate(()=>assistant.switchChat(assistant.conversations.find(chat=>chat.messages.length).id));
    }
    await add();
    await scope.getByRole('button',{name:'Open lesson.txt'}).click();
    await preview.getByText(/Only the file details/).waitFor();
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
