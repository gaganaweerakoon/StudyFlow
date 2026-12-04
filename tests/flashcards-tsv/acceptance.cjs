// Real Flashcards download/upload and browser IndexedDB in a disposable profile.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.FLASHCARDS_TSV_ORIGIN||'http://127.0.0.1:4609';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const baseline=process.env.FLASHCARDS_BASELINE==='1';
const source='fixture-source';
const title='Imported exact fixture';
const btn=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
const dialog=p=>p.getByRole('dialog',{name:/Import (Anki )?Flashcards/});
const ui=async p=>JSON.parse(await p.getByTestId('flashcards-tsv-state').textContent());
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open('studyflow-browser-workspaces');
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result;
    const stored=db.transaction('account-workspaces').objectStore('account-workspaces').get('synthetic-flashcards-tsv');
    stored.onerror=()=>reject(stored.error);
    stored.onsuccess=()=>{
      const d=stored.result?.data;
      db.close();
      resolve(d?{decks:d.decks,cards:d.flashcards}:null);
    };
  };
}));
const withoutUndefined=x=>JSON.parse(JSON.stringify(x));
async function waitDisk(p,accept){
  for(let i=0;i<50;i++){
    const v=await disk(p);
    if(v&&accept(v))return v;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.fail('Timed out waiting for requested durable Flashcards state');
}
async function launch(dir,traffic){
  const context=await chromium.launchPersistentContext(dir,{acceptDownloads:true,viewport:{width:1250,height:950},
    timezoneId:'Asia/Colombo',reducedMotion:'reduce',serviceWorkers:'block',args:['--no-sandbox']});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:false}});
    if(url.pathname.startsWith('/api/')){traffic.push(url.pathname);return route.abort();}
    return route.fallback();
  });
  const p=await context.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(origin+'/tests/flashcards-tsv/fixture.html');
  await p.getByTestId('flashcards-tsv-state').waitFor({state:'attached'});
  return {p,context};
}
async function upload(d,name,buffer){
  await d.locator('input[type=file]').setInputFiles({name,mimeType:'text/plain',buffer});
}
async function showImport(p){
  await btn(p,baseline?'Import Anki':'Import flashcards').click();
  await dialog(p).waitFor();
  return dialog(p);
}
const content=card=>({front:card.front,back:card.back,...(Object.hasOwn(card,'hint')?{hint:card.hint}:{})});
const sameExisting=(v,before)=>{
  assert.deepEqual(v.decks.filter(d=>d.id===source),before.decks);
  assert.deepEqual(v.cards.filter(c=>c.deckId===source),before.cards);
};

(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studyflow-flashcards-tsv-'));
  let fixture;
  const traffic=[];
  try{
    fixture=await launch(dir,traffic);
    let p=fixture.p;
    const before=await disk(p);
    assert.equal(before.decks.length,1);
    assert.equal(before.cards.length,4);
    const downloaded=p.waitForEvent('download');
    await btn(p,baseline?'Anki TSV':'StudyFlow TSV').click();
    const download=await downloaded;
    const bytes=await fs.readFile(await download.path());
    const text=bytes.toString('utf8');
    if(baseline){
      assert.match(text,/^#separator:tab/);
      assert.doesNotMatch(text,/ඉලෙක්ට්‍රෝන\tහුවමාරුව/);
      assert.match(text,/ඔක්සිකරණය ඉලෙක්ට්‍රෝන හුවමාරුව/);
      const d=await showImport(p);
      await upload(d,download.suggestedFilename(),bytes);
      await d.getByText('Preview & Approve',{exact:false}).waitFor();
      assert.equal(await d.getByText('# Oxidation',{exact:true}).count(),0);
      assert.equal(await d.getByRole('checkbox').count(),2);
      assert.deepEqual(await disk(p),before);
      console.log('RED: actual download folds Sinhala multiline/tabs and its actual import preview drops both hash fronts');
      return;
    }
    assert.match(text,/^#studyflow-flashcards:1\n/);
    assert.match(text,/"# Oxidation"\t"/);
    assert.ok(text.includes('  ඔක්සිකරණය\nඉලෙක්ට්‍රෝන\tහුවමාරුව  '));
    assert.ok(text.includes('""redox""\r\nපියවර\t1'));
    let d=await showImport(p);
    assert.equal(await d.getByLabel('Destination Deck').inputValue(),'__new__');
    await upload(d,download.suggestedFilename(),bytes);
    await d.getByText('StudyFlow TSV · card text only',{exact:true}).waitFor();
    const front=d.getByText('# Oxidation',{exact:true});
    await front.first().waitFor();
    assert.equal(await front.count(),2);
    const items=d.locator('label').filter({has:p.getByRole('checkbox')});
    assert.equal(await items.count(),4);
    assert.ok((await items.first().textContent()).includes(before.cards[0].back));
    assert.ok((await items.first().textContent()).includes(before.cards[0].hint));
    assert.deepEqual(await disk(p),before);
    await btn(d,'Cancel').click();
    await d.waitFor({state:'hidden'});
    assert.deepEqual(await disk(p),before);

    d=await showImport(p);
    await upload(d,'broken.tsv',Buffer.from('#studyflow-flashcards:1\n"Good"\t"Card"\n"Bad"\t"Unclosed'));
    await d.getByRole('alert').getByText(/quoted field/i).waitFor();
    assert.equal(await btn(d,/Approve & Import/).isDisabled(),true);
    assert.equal(await d.getByRole('checkbox').count(),0);
    assert.deepEqual(await disk(p),before);
    await upload(d,'future.tsv',Buffer.from('#studyflow-flashcards:99\nFront\tBack'));
    await d.getByRole('alert').getByText(/version/i).waitFor();
    await upload(d,'invalid.tsv',Buffer.from([0xff,0xfe,0x00]));
    await d.getByRole('alert').getByText(/UTF-8/i).waitFor();
    assert.equal(await btn(d,/Approve & Import/).isDisabled(),true);

    for(const [name,source] of [
      ['reversed.tsv','#separator:tab\n#columns:Back\tFront\tHint\nActual answer\tActual question\thint'],
      ['tags.csv','Front,Back,Tags\nActual question,Actual answer,Private tag'],
      ['extra.tsv','#columns:Front\tBack\tExtra\nActual question\tActual answer\tPrivate column'],
    ]){
      await upload(d,name,Buffer.from(source));
      await d.getByRole('alert').getByText(/flashcard columns/i).waitFor();
      assert.equal(await d.getByRole('checkbox').count(),0);
      assert.equal(await btn(d,/Approve & Import/).isDisabled(),true);
      assert.deepEqual(await disk(p),before);
    }

    await upload(d,'legacy.csv',Buffer.from('Front,Back,Hint\n"<img src=x onerror=window.csvExecuted=1>","Quoted, text",hint'));
    await d.getByRole('checkbox').first().waitFor();
    assert.equal(await d.locator('img').count(),0);
    await d.getByText('<img src=x onerror=window.csvExecuted=1>',{exact:true}).waitFor();
    assert.equal(await p.evaluate(()=>window.csvExecuted),undefined);
    await btn(d,'Cancel').click();
    assert.deepEqual(await disk(p),before);

    // An old file-promise from a cancelled modal must not replace the new
    // visible approval snapshot, even if it resolves after the new upload.
    await p.evaluate(()=>{
      const original=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=function(){
        if(this.name!=='held.tsv')return original.call(this);
        return new Promise(resolve=>{ window.finishHeldFixtureRead=()=>resolve(new TextEncoder().encode('Stale front\tStale back').buffer); });
      };
    });
    d=await showImport(p);
    await upload(d,'held.tsv',Buffer.from('Held read fixture'));
    await d.getByRole('status').getByText('Reading file…',{exact:true}).waitFor();
    assert.equal(await btn(d,/Approve & Import/).isDisabled(),true);
    await btn(d,'Cancel').click();
    d=await showImport(p);
    await upload(d,download.suggestedFilename(),bytes);
    await d.getByText('StudyFlow TSV · card text only',{exact:true}).waitFor();
    await p.evaluate(()=>window.finishHeldFixtureRead());
    assert.equal(await d.getByText('Stale front',{exact:true}).count(),0);
    assert.equal(await d.getByRole('checkbox').count(),4);
    await d.getByLabel('Destination Deck').selectOption('__new__');
    await d.getByLabel('New Deck Title').fill(title);
    assert.deepEqual(await disk(p),before);
    await btn(d,'Approve & Import (4)').click();
    await d.waitFor({state:'hidden'});
    const imported=await waitDisk(p,s=>s.decks.some(d=>d.title===title)&&s.cards.length===8);
    const newDeck=imported.decks.find(d=>d.title===title);
    assert.notEqual(newDeck.id,source);
    sameExisting(imported,before);
    const newCards=imported.cards.filter(c=>c.deckId===newDeck.id);
    assert.deepEqual(newCards.map(content),before.cards.map(content));
    assert.ok(newCards.every(c=>c.mastery==='new'&&c.reviewCount===undefined&&c.lastReviewedAt===undefined));
    assert.equal(new Set(imported.cards.map(c=>c.id)).size,8);
    await fixture.context.close();
    fixture=await launch(dir,traffic);
    p=fixture.p;
    assert.deepEqual(await disk(p),imported);
    assert.deepEqual(await ui(p),withoutUndefined(imported));
    assert.deepEqual(traffic,[]);
    console.log('PASS: exact StudyFlow file bytes through preview, explicit new deck, malformed/unsupported/cancel refusal and cold reload');
  } finally {
    if(fixture)await fixture.context.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
