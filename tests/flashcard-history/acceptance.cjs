const assert=require('node:assert/strict');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const origin=process.env.FLASHCARD_HISTORY_ORIGIN||'http://127.0.0.1:4965';
const red=process.env.FLASHCARD_HISTORY_BASELINE==='1';
const now=new Date('2028-02-28T19:00:00Z'), day='2028-02-29', previous='2028-02-21';
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'});
const exactDeck=p=>p.getByRole('article').filter({has:p.getByRole('heading',{name:'Exact deck',exact:true})});
const session=p=>p.getByRole('button',{name:'Back to Decks',exact:true});
const grade=(p,rating)=>button(p,new RegExp('^'+rating+' [0-9]+d$','u'));
const counter=(p,n)=>p.getByText(n+' active recall reviews completed this week',{exact:true});
const state=p=>p.getByTestId('flashcard-history-state').textContent().then(JSON.parse);
const disk=p=>p.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('studyflow-browser-workspaces',1);
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
    const db=open.result,tx=db.transaction('account-workspaces','readonly');
    const row=tx.objectStore('account-workspaces').get('synthetic-flashcard-history');
    tx.oncomplete=()=>{db.close();resolve(row.result.data);};
    tx.onabort=()=>{db.close();reject(tx.error);};
  };
}));
async function until(read,match,label) {
  for(let i=0;i<130;i++) {
    const data=await read();if(match(data))return data;
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.fail('Timed out waiting for '+label);
}
async function study(p){
  await button(exactDeck(p),'Study Deck').click();
  await session(p).waitFor();
}
async function fresh(br,fn,mode=''){
  const c=await br.newContext({locale:'en-US',timezoneId:'Asia/Colombo',viewport:{width:1440,height:1000},serviceWorkers:'block'});
  const api=[];
  await c.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname.startsWith('/api/')){
      api.push(url.pathname);
      if(url.pathname==='/api/study-assistant/status')return route.fulfill({json:{geminiConfigured:false}});
      return route.abort();
    }
    return route.fallback();
  });
  const p=await c.newPage();
  p.setDefaultTimeout(10000);
  await p.clock.setFixedTime(now);
  await p.goto(origin+'/tests/flashcard-history/fixture.html?mode='+encodeURIComponent(mode));
  await p.getByRole('heading',{name:'Flashcards & Active Recall'}).waitFor();
  try{ await fn(p);assert.ok(api.every(path=>path==='/api/study-assistant/status')); }
  finally{await c.close();}
}
const count=d=>d.cardReviews?.[day]??0;
const exact=d=>d.flashcards.filter(c=>c.deckId==='fixture-deck');
async function checkFour(br){
  await fresh(br,async p=>{
    const initial=await disk(p);
    await counter(p,0).waitFor();
    await study(p);
    for(const [i,rating] of ['Good','Hard','Easy','Again'].entries()){
      await p.getByText(new RegExp('Card '+(i+1)+' / 4','u')).waitFor();
      await grade(p,rating).click();
    }
    await button(p,'Return to Library').click();
    const saved=await until(()=>disk(p),d=>exact(d).every(card=>card.reviewCount===1),'all four card ratings saved');
    assert.deepEqual(exact(saved).map(c=>[c.id,c.intervalDays,c.nextReviewDate,c.reviewCount,c.lapses]),[
      ['a',3,'2028-03-03',1,0],['b',1,'2028-03-01',1,0],['c',5,'2028-03-05',1,0],['d',1,day,1,1],
    ]);
    assert.deepEqual(saved.flashcards.find(c=>c.id==='unrelated'),initial.flashcards.find(c=>c.id==='unrelated'));
    assert.equal(saved.cardReviews[previous],2);
    assert.equal(saved.xpPoints,initial.xpPoints);
    assert.deepEqual(saved.rewardLedger??{},initial.rewardLedger??{});
    await counter(p,red?0:4).waitFor();
    assert.equal(count(saved),red?0:4);
    await p.reload();
    await counter(p,red?0:4).waitFor();
    assert.deepEqual(await disk(p),saved);
    if(red){console.log('RED actual four ratings persist all four exact intervals and counts; the library and IndexedDB daily history both remain zero after reload.');return;}
    await study(p);
    await grade(p,'Good').press('Enter');
    const fifth=await until(()=>disk(p),d=>count(d)===5,'fifth real accepted rating and daily row');
    assert.deepEqual(exact(fifth).map(c=>c.reviewCount),[2,1,1,1]);
    await button(p,'Back to Decks').click();
    await counter(p,5).waitFor();
    console.log('PASS real durable browser 4 → cold 4 → 5, local day, exact SRS intervals, unrelated deck, historical day and XP untouched.');
  });
}
async function negativeCases(br){
  await fresh(br,async p=>{
    const before=await disk(p);
    await button(p,'Fixture malformed grade').click();
    assert.deepEqual(await disk(p),before);
    assert.ok((await state(p)).cards.every(c=>!c.reviewCount));
    await study(p);
    await grade(p,'Good').evaluate(el=>{window.fixtureOldGrade=el;el.click();el.click();});
    await p.getByText(/Card 2 \/ 4/u).waitFor();
    await p.evaluate(()=>setTimeout(()=>window.fixtureOldGrade.click(),120));
    await p.waitForTimeout(180);
    const saved=await until(()=>disk(p),d=>count(d)===1,'exact first rating accepted once');
    assert.deepEqual(exact(saved).map(c=>c.reviewCount??0),[1,0,0,0]);
    const offered=await p.evaluate(()=>window.fixtureFlashcardOffers());
    assert.ok(offered.some(row=>row.counts[day]===1));
    assert.ok(offered.every(row=>row.cards.reduce((sum,[,n])=>sum+n,0)===(row.counts[day]??0)),
      'every offered rating snapshot holds counts and card state together');
    await grade(p,'Good').dblclick();
    await p.getByText(/Card 3 \/ 4/u).waitFor();
    const two=await until(()=>disk(p),d=>count(d)===2,'genuine double click accepted once');
    assert.deepEqual(exact(two).map(c=>c.reviewCount??0),[1,1,0,0]);
    console.log('PASS same-event and retained delayed old clicks count once in one atomic writer snapshot; real rapid double-click cannot grade next card.');
  });
  await fresh(br,async p=>{
    const before=await disk(p);
    await study(p);
    await grade(p,'Good').click();
    const data=await until(()=>state(p),s=>s.toasts.some(t=>/This rating was not recorded/u.test(t.text)),'duplicate stable ID guidance');
    assert.deepEqual(data.cards.map(c=>c.reviewCount??0),[0,0,0,0,0]);
    assert.deepEqual(await disk(p),before);
    assert.equal(await p.getByText(/Card 1 \/ 4/u).count(),1);
    assert.ok(!(await p.evaluate(()=>window.fixtureFlashcardOffers())).some(row=>row.counts[day]));
    console.log('PASS duplicate exact ID never targets another deck or advances; malformed rating produces no count or write.');
  },'duplicate');
  await fresh(br,async p=>{
    await study(p);
    await button(p,'Fixture queue exact card removal then old rating').click();
    await until(()=>state(p),s=>s.toasts.some(t=>/This rating was not recorded/u.test(t.text)),'same-event stale target notice');
    const changed=await until(()=>disk(p),row=>!exact(row).some(c=>c.id==='a'),'earlier queued deletion persisted');
    assert.equal(count(changed),0);
    assert.ok(exact(changed).every(c=>!c.reviewCount));
    assert.ok(!(await p.evaluate(()=>window.fixtureFlashcardOffers())).some(row=>row.counts[day]));
    assert.equal(await p.getByText(/Card 1 \/ 3/u).count(),1);
    console.log('PASS previous queued real removal wins: stale old grade does not advance or offer any fake history.');
  });
}
async function policyChecks(br){
  for(const mode of ['desktop','demo']){
    await fresh(br,async p=>{
      await study(p);
      await grade(p,'Good').click();
      const prefix=await until(()=>state(p),s=>s.cards.find(c=>c.id==='a')?.reviewCount===1,'existing local SRS review');
      assert.equal(prefix.counts[day]??0,mode==='desktop'?1:0);
      if(mode==='desktop'){
        const saved=await until(()=>disk(p),d=>count(d)===1&&d.rewardLedger?.['review:'+day+':0'],'desktop-shaped persisted review and reward');
        assert.equal(saved.cardReviews[previous],2);
        assert.deepEqual(Object.keys(saved.rewardLedger).filter(key=>key.startsWith('review:'+day)),['review:'+day+':0']);
      }
      console.log('PASS '+mode+' retains existing date/history policy (synthetic renderer only).');
    },mode);
  }
}
async function main(){
  assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
  const br=await chromium.launch({args:['--no-sandbox']});
  try { await checkFour(br); if(!red){await negativeCases(br);await policyChecks(br);} } finally { await br.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
