/* Local synthetic browser acceptance for real StudyGeneration + AppProvider.
 * PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/path/to/chromium node tests/notes/studyGenerationAcceptance.cjs
 */
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const root=path.resolve(__dirname,'../..');

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const note=(page)=>page.getByRole('combobox',{name:'Source Note',exact:true});
const scope=(page)=>page.getByRole('combobox',{name:'Scope / Section',exact:true});

async function selectScope(page, pattern) {
  const option=scope(page).locator('option').filter({hasText:pattern});
  assert.equal(await option.count(),1,'one current option must match');
  const value=await option.getAttribute('value');
  assert.ok(value);
  await scope(page).selectOption(value);
}
const text=(page,value)=>page.getByText(value,{exact:true}).waitFor({state:'visible'});
const calls=page=>page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.calls());
const outcomes=page=>page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.outcomes());
const release=(page,index)=>page.evaluate(i=>window.__NOTE_GENERATION_ACCEPTANCE__.release(i),index);
const ready=(page,isQuiz)=>button(page,isQuiz?'Generate Practice Test':'Generate Flashcards');
async function start(page,isQuiz,index,expected) {
  const generate=ready(page,isQuiz);
  await generate.evaluate(el=>{el.click();el.click();});
  await page.waitForFunction(index=>window.__NOTE_GENERATION_ACCEPTANCE__.calls().length===index,index);
  const call=(await calls(page))[index-1];
  assert.match(call.source,expected);
  assert.equal(call.kind,isQuiz?'practice':'flashcards');
  assert.ok(call.source.length<=28_000);
  assert.doesNotMatch(call.source,/never-fetch|UNREADABLE_LAYER|ATTACHMENT_MARKDOWN/u);
  return call;
}
async function finishStale(page,index,isQuiz) {
  await release(page,index);
  await ready(page,isQuiz).waitFor();
  assert.deepEqual(await outcomes(page),{quizzes:[],cards:[]});
}

async function quizExplicit(page) {
  await scope(page).waitFor();
  assert.equal(await scope(page).inputValue(),'');
  assert.ok(await ready(page,true).isDisabled());
  await page.getByText(/entire note text exceeds the/u).waitFor();
  assert.equal(await scope(page).locator('option').filter({hasText:/Entire note text/u}).count(),0);
  assert.equal((await calls(page)).length,0);
  await selectScope(page,/^Heading: Final review/u);
  await text(page,'Review exact source text (no images)');
  await page.getByText('Review exact source text (no images)',{exact:true}).click();
  const preview=await page.locator('pre').textContent();
  const sent=await start(page,true,1,/LATE_HEADING_CANARY/u);
  assert.equal(sent.source,preview);
  assert.doesNotMatch(sent.source,/FIRST_HEADING_PRIVATE_CANARY/u);
  assert.deepEqual(await outcomes(page),{quizzes:[],cards:[]});
  await release(page,1);
  await text(page,'Practice test created and added to your library.');
  const after=await outcomes(page);
  assert.equal(after.quizzes.length,1);
  assert.equal(after.quizzes[0].sourceNoteId,'manual-long');
  assert.equal(after.quizzes[0].sourceSection,'Heading: Final review');
  assert.equal(after.cards.length,0);

  await note(page).selectOption('small-manual');
  assert.equal(await scope(page).inputValue(),'');
  assert.ok(await ready(page,true).isDisabled());
  await selectScope(page,/Entire note text/u);
  const whole=await start(page,true,2,/Plain explicit whole note/u);
  assert.equal(whole.source,'Note text\n Plain explicit whole note. \n');
  await release(page,2);
  await page.waitForFunction(()=>window.__NOTE_GENERATION_ACCEPTANCE__.outcomes().quizzes.length===2);
  assert.equal((await outcomes(page)).quizzes[0].sourceSection,'Entire note text');
}

async function quizStale(page) {
  await scope(page).waitFor();
  await selectScope(page,/^Heading: Final review/u);
  await start(page,true,1,/LATE_HEADING_CANARY/u);
  await page.getByText(/does not stop an analysis already started/u).waitFor();
  await note(page).selectOption('other-same-title');
  assert.equal(await scope(page).inputValue(),'');
  await finishStale(page,1,true);

  await selectScope(page,/^Heading: Final review/u);
  await start(page,true,2,/SAME_TITLE_OTHER_NOTE/u);
  await selectScope(page,/^Heading: First topic/u);
  await finishStale(page,2,true);

  await start(page,true,3,/DEC0Y_START/u);
  await page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.changeSubject('other-same-title'));
  await page.waitForFunction(()=>document.querySelector('select[aria-label="Scope / Section"]').value==='');
  await finishStale(page,3,true);

  await selectScope(page,/^Heading: Final review/u);
  await start(page,true,4,/SAME_TITLE_OTHER_NOTE/u);
  await page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.replaceNote('other-same-title'));
  await page.waitForFunction(()=>document.querySelector('select[aria-label="Scope / Section"]').value==='');
  await finishStale(page,4,true);
  await selectScope(page,/^Heading: Final review/u);
  await start(page,true,5,/NEW_CONTENT_IDENTICAL_TITLE/u);
  await page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.moveRoute());
  await text(page,'Different route');
  await release(page,5);
  await page.evaluate(()=>window.__NOTE_GENERATION_ACCEPTANCE__.restoreRoute());
  await scope(page).waitFor();
  assert.deepEqual(await outcomes(page),{quizzes:[],cards:[]});
}

async function flashcardsScoped(page) {
  await note(page).selectOption('legacy-mixed');
  await page.getByText(/PDF coverage is unverified/u).waitFor();
  await text(page,'1 unreadable or missing PDF page was excluded.');
  assert.equal(await scope(page).locator('option').filter({hasText:/Entire note text|viewer page 1|viewer page 900/u}).count(),0);
  assert.equal(await scope(page).locator('option').filter({hasText:/Bounded note excerpt.*coverage unverified/u}).count(),1);
  await selectScope(page,/^PDF 1, viewer page 3/u);
  const cache=await start(page,false,1,/CACHED_PAGE_3_TAIL_CANARY/u);
  assert.equal(cache.source,'PDF 1, viewer page 3\nReadable later text CACHED_PAGE_3_TAIL_CANARY');
  assert.doesNotMatch(cache.source,/CACHED_EARLY_PRIVATE_CANARY/u);
  await release(page,1);
  await text(page,'Source: PDF 1, viewer page 3');
  assert.deepEqual(await outcomes(page),{quizzes:[],cards:[]},'preview alone cannot save cards');
  await selectScope(page,/^PDF 1, viewer page 2/u);
  assert.equal(await button(page,'Save 1 Cards').count(),0);
  assert.deepEqual(await outcomes(page),{quizzes:[],cards:[]});

  await page.getByRole('combobox',{name:'Target Deck',exact:true}).selectOption('deck-a');
  await start(page,false,2,/CACHED_EARLY_PRIVATE_CANARY/u);
  await page.getByRole('combobox',{name:'Target Deck',exact:true}).selectOption('deck-b');
  await finishStale(page,2,false);
  assert.equal(await button(page,'Save 1 Cards').count(),0);
  await start(page,false,3,/CACHED_EARLY_PRIVATE_CANARY/u);
  await release(page,3);
  await text(page,'Source: PDF 1, viewer page 2');
  await button(page,'Save 1 Cards').evaluate(el=>{el.click();el.click();});
  await page.waitForFunction(()=>window.__NOTE_GENERATION_ACCEPTANCE__.outcomes().cards.length===1);
  const saved=await outcomes(page);
  assert.equal(saved.cards[0].deckId,'deck-b');
  assert.equal(saved.cards[0].front,'Synthetic card 3');
  assert.equal(saved.quizzes.length,0);
}

async function main(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studyflow-study-generation-test-'));
  let server,browser;
  try{
    const [{createServer},{default:react}]=await Promise.all([import('vite'),import('@vitejs/plugin-react')]);
    server=await createServer({root,configFile:false,cacheDir:path.join(temp,'vite'),plugins:[react()],
      resolve:{alias:[{find:/^(?:\.\.\/)+assistant\/AssistantContext$/u,replacement:path.join(__dirname,'studyGenerationAcceptanceProvider.tsx')}]},
      server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,
        fs:{allow:[root,fs.realpathSync(path.join(root,'node_modules')),temp]}}});
    await server.listen();
    const origin='http://127.0.0.1:'+server.httpServer.address().port;
    browser=await chromium.launch({headless:true,executablePath:process.env.PIP_CHROMIUM_PATH,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    for(const [check,query] of [[quizExplicit,''],[quizStale,''],[flashcardsScoped,'?kind=cards']]){
      const context=await browser.newContext({serviceWorkers:'block'});
      const outside=[],api=[],errors=[];
      try{
        await context.route('**/*',action=>{
          const url=new URL(action.request().url());
          if(url.origin!==origin){outside.push(url.href);return action.abort('blockedbyclient');}
          if(url.pathname.startsWith('/api/')){api.push(url.href);return action.abort('blockedbyclient');}
          return action.continue();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(12_000);
        page.on('pageerror',error=>errors.push(error));
        await page.goto(origin+'/tests/notes/studyGenerationAcceptance.html'+query);
        try {await check(page);}
        catch(error){console.error('Fixture:',(await page.locator('body').innerText()).slice(0,1900),errors);throw error;}
        assert.deepEqual(outside,[]);assert.deepEqual(api,[]);assert.deepEqual(errors,[]);
        console.log('PASS '+check.name);
      }finally{await context.close();}
    }
    console.log('StudyGeneration browser acceptance passed; no external or API request.');
  }finally{await browser?.close();await server?.close();fs.rmSync(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
