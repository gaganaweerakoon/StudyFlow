import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

test('mounted AppProvider uses one offline lane, reconciles a lost ACK and displays the reopened selection', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const {chromium} = await import(process.env.PIP_DRIVER + '/index.mjs');
  const ui = await build({
    stdin:{resolveDir:fileURLToPath(new URL('.',import.meta.url)),loader:'tsx',contents:`
      import {useState} from 'react';
      import {flushSync} from 'react-dom';
      import {batchHandle} from './reconcile';
      import BatchReview from './BatchReview';
      import {createRoot} from 'react-dom/client';
      import {AppProvider,useApp} from '../../../context/AppContext';
      import {snapshotWriter} from '../../../desktop/storage';
      import {startTurn} from '../controller';
      import {proposePreference} from '../memory/preferences';
      const root = createRoot(document.getElementById('root'));
      function Mounted() {
        const app = window.app = useApp();
        const [review,setReview]=useState();
        window.review=setReview;
        return <>
          <p>{app.flashcards.length} cards / {app.savedSessions.length} sessions</p>
          {review && <BatchReview key={review.batch.operation} {...review}
            onSubmitting={handle=>window.handle=handle}
            onReconcile={handle=>window.reconcile=handle}
            onOpen={link=>window.link=link}
            onSaved={receipt=>window.receipt=receipt}
            onCancel={()=>setReview(undefined)}/>}
        </>;
      }
      let disk = {revision:7,data:{
        subjects:[{id:'chem',name:'Chemistry',chapters:[{id:'ch',topics:[{id:'topic',title:'Rates'}]}]}],
        decks:[{id:'deck',title:'Revision',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}],
        tasks:[],goals:[],notes:[],sessions:[],flashcards:[],focusHistory:[],preferences:{},
      }};
      window.writes = 0;
      let launch = 0;
      window.mount = () => {
        window.app = null;
        const writer = window.writer = snapshotWriter('workspace',disk.revision,{
          load:async()=>structuredClone(disk),
          save:async(_,revision,data)=>{
            if (disk.revision!==revision) throw Error('Stale writer');
            disk = {revision:revision+1,data:JSON.parse(JSON.stringify(data))};
            if (window.interrupt && data.pipWriteReceipts && Object.keys(data.pipWriteReceipts).length) {
              window.interrupt=false;
              window.writes++;
              throw Error('lost ACK');
            }
            return disk.revision;
          }
        });
        root.render(<AppProvider key={++launch} workspace={{initial:structuredClone(disk.data),writer,offlineAchievements:true}}>
          <Mounted/>
        </AppProvider>);
      };
      window.show=async (mode,lookup)=>{
        // Model an ordinary shell refresh without changing any preference.
        if (lookup) flushSync(()=>window.app.updatePreferences({}));
        await window.app.saveWorkspace();
        window.receipt=null;
        window.valid=true;
        const expectedRevision=window.writer.getRevision();
        const profile='synthetic',subject='chem',revision=String(expectedRevision);
        const now=()=>Date.parse('2027-01-01T00:00:00Z');
        const expiresAt=now()+60000;
        const live=['topic','deck','chem',...disk.data.sessions.map(s=>s.id)]
          .map(id=>({id,subject,profile,revision}));
        const turn=startTurn({
          scope:()=>({profile,workspaceRevision:revision,epoch:1,turn:mode,expiresAt,transport:'local',retention:'normal'}),
          signal:new AbortController().signal,now,permittedSources:()=>({study:true,memory:true}),
          current:()=>({prompt:'Review',mode:'source',language:'en',selection:{documents:[],preferences:[],live}}),
          page:()=>undefined,reviewed:()=>false,
        });
        const host={turn,workspace:()=>'desk',now,zone:()=>'Asia/Colombo',calendar:()=>true,valid:()=>window.valid};
        if (mode==='inspect') return window.app.inspectPipBatch(lookup??window.reconcile,host);
        const card={kind:'card',topicId:'topic',deckId:'deck',front:'Second card',back:'Mole'};
        const rows=mode==='undo' ? (await window.app.inspectPipBatch(window.handle,host)).inverses : [
          {id:'first',requires:[],change:{...card,front:'First card'}},
          {id:'second',requires:[],change:card},
          {id:'child',requires:['first'],change:{...card,front:'Dependent card'}},
          {id:'review',requires:[],change:{kind:'block',title:'Study rates',date:'2027-01-03',
            start:540,end:565,zone:'Asia/Colombo'}},
        ];
        const batch={profile,workspace:'desk',subject,operation:mode,expectedRevision,expiresAt,
          selected:rows.map(r=>r.id),rows};
        window.review({batch,host});
        return batchHandle(batch);
      };
      window.preference=async(mode)=>{
        await window.app.saveWorkspace();
        const expectedRevision=window.writer.getRevision();
        const profile='synthetic', subject='chem', workspace='desk', revision=String(expectedRevision);
        const now=()=>Date.parse('2027-01-01T00:00:00Z');
        const expiresAt=now()+60000;
        const turn=startTurn({
          scope:()=>({profile,workspaceRevision:revision,
            epoch:mode==='publish' && window.app.preferences.pipScopedMemory ? 2 : 1,
            turn:mode,expiresAt,transport:'local',retention:'normal'}),
          signal:new AbortController().signal,now,permittedSources:()=>({study:true,notes:true,memory:true}),
          current:()=>({prompt:'Manage checkpoint',mode:'source',language:'en',selection:{documents:[],preferences:[],
            live:[{id:subject,subject,profile,revision}]}}),
          page:()=>undefined,reviewed:()=>false,
        });
        let access=mode!=='forget';
        const permits=(source,page)=>access && source.id==='n' && source.revision==='v1' && source.edition==='4' && page===2;
        const prefHost={state:()=>({profile,subject,workspace,now:now(),enabled:true,temporary:false,permits}),
          read:()=>window.app.preferences.pipScopedMemory??null};
        const entry={profile,subject,workspace,id:'pin',revision:'1',
          source:{kind:'note',id:'n',revision:'v1',edition:'4'},rule:{kind:'checkpoint',pageIndex:2,cue:'Private cue'}};
        const change=proposePreference(turn,prefHost,'pin',mode==='forget'?null:entry).take();
        const host={turn,workspace:()=>workspace,now,permits};
        const op={profile,workspace,subject,operation:mode,expectedRevision,expiresAt,
          selected:['pin'],rows:[{id:'pin',requires:[],change}]};
        if (mode==='publish') {
          window.receipt=null;
          window.review({batch:op,host});
          return;
        }
        const review=window.app.previewPipBatch(op,host);
        const token=turn.approve(review,expiresAt);
        if(mode==='revoke') access=false;
        await window.app.commitPipBatch(op,host,token);
        return {diff:review.diff,preferences:disk.data.preferences,receipts:disk.data.pipWriteReceipts};
      };
      window.exercise=async()=>{
        await window.app.saveWorkspace();
        const expectedRevision=window.writer.getRevision();
        const profile='synthetic', subject='chem', revision=String(expectedRevision);
        const now=()=>Date.parse('2027-01-01T00:00:00Z');
        const expiresAt=now()+60000;
        const turn=startTurn({
          scope:()=>({profile,workspaceRevision:revision,epoch:1,turn:'review',expiresAt,transport:'local',retention:'normal'}),
          signal:new AbortController().signal,now,permittedSources:()=>({study:true}),
          current:()=>({prompt:'Review',mode:'source',language:'en',selection:{documents:[],preferences:[],
            live:['topic','deck','chem'].map(id=>({id,subject,profile,revision}))}}),
          page:()=>undefined,reviewed:()=>false,
        });
        const host={turn,workspace:()=>'desk',now,calendar:()=>true,zone:()=>'Asia/Colombo'};
        const card={kind:'card',topicId:'topic',deckId:'deck',front:'Unit?',back:'Mole'};
        const op={profile,workspace:'desk',subject,operation:'mixed',expectedRevision,expiresAt,selected:['b','c'],rows:[
          {id:'a',requires:[],change:{...card,front:'Skipped'}},
          {id:'b',requires:[],change:card},
          {id:'c',requires:['b'],change:{kind:'block',title:'Review',date:'2027-01-02',start:540,end:565,zone:'Asia/Colombo'}},
        ]};
        const review=window.app.previewPipBatch(op,host);
        const token=turn.approve(review,expiresAt);
        window.interrupt=true;
        const apply=()=>window.app.commitPipBatch(op,host,token);
        const [one,two]=await Promise.all([apply(),apply()]);
        return {one,two,handle:batchHandle(op),revision:disk.revision,expectedRevision,data:disk.data,writes:window.writes};
      };
    `},bundle:true,write: false, outfile: 'fixture.js', jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
  });
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const page=await browser.newPage({timezoneId:'Asia/Colombo'});
    page.setDefaultTimeout(8000);
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
    await page.goto('http://localhost/');
    for (const file of ui.outputFiles) {
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    }
    await page.addScriptTag({ content: ui.outputFiles.find(file => file.path.endsWith('.js')).text });
    const mount=async()=>{
      await page.evaluate(()=>window.mount());
      await page.waitForFunction(()=>!!window.app?.previewPipBatch);
    };
    await mount();
    const dialog=page.getByRole('dialog');
    const apply=dialog.getByRole('button',{name:'Apply selected'});
    const show=async mode=>{
      await page.evaluate(m=>window.show(m),mode);
      await dialog.waitFor();
    };
    await show('cancel');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await show('stale');
    await page.evaluate(()=>window.valid=false);
    await dialog.getByRole('alert').waitFor();
    assert.ok(await apply.isDisabled());
    assert.doesNotMatch(await dialog.innerText(),/Second card/);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.handle),undefined);
    // Exit after building the exact review, before any write reaches storage.
    const pending=await page.evaluate(()=>window.show('before-save'));
    const opening=await page.evaluate(()=>window.writer.inspect());
    assert.equal(pending.expectedRevision,opening.revision);
    await mount();
    const inspectAfterFlush=handle=>page.evaluate(h=>window.show('inspect',h),handle);
    const result=await inspectAfterFlush(pending);
    const flushed=await page.evaluate(()=>window.writer.inspect());
    assert.equal(flushed.revision,opening.revision+1);
    assert.ok(flushed.data.focusClock.at>opening.data.focusClock.at);
    opening.data.focusClock.at=flushed.data.focusClock.at;
    assert.deepEqual(flushed.data,opening.data);
    assert.equal(result.kind,'absent');

    const {one,two,handle,revision,expectedRevision,data,writes}=await page.evaluate(()=>window.exercise());
    assert.equal(writes,1);
    assert.deepEqual(one,two);
    assert.equal(revision,expectedRevision+1);
    assert.deepEqual(data.flashcards.map(c=>c.front),['Unit?']);
    assert.equal(data.sessions.length,1);
    assert.equal(data.tasks.length,0);
    assert.equal(data.focusHistory.length,0);
    await mount();
    await page.getByText('1 cards / 1 sessions').waitFor();
    const recovered=await inspectAfterFlush(handle);
    assert.equal(recovered.kind,'verified');
    assert.deepEqual(recovered.receipt.batch,one.batch);
    assert.equal(await page.evaluate(()=>window.writes),1);
    assert.deepEqual(await page.evaluate(()=>Object.values(window.app.pipWriteReceipts)),[one]);
    await assert.rejects(page.evaluate(()=>window.preference('revoke')),/stale scoped memory/);
    assert.equal(await page.evaluate(()=>window.app.preferences.pipScopedMemory),undefined);
    const add=await page.evaluate(()=>window.preference('add'));
    assert.equal(add.preferences.pipScopedMemory.entries[0].rule.cue,'Private cue');
    assert.doesNotMatch(JSON.stringify(add.receipts),/Private cue/);
    await mount();
    assert.deepEqual(await page.evaluate(()=>window.app.preferences.pipScopedMemory),add.preferences.pipScopedMemory);
    const forget=await page.evaluate(()=>window.preference('forget'));
    assert.doesNotMatch(JSON.stringify(forget),/Private cue/);
    await mount();
    assert.equal(await page.evaluate(()=>window.app.preferences.pipScopedMemory),undefined);

    await show('subset');
    const choices=dialog.getByRole('checkbox');
    assert.equal(await choices.count(),4);
    await choices.first().focus();
    await page.keyboard.press('Space');
    assert.ok(await choices.nth(2).isDisabled());
    assert.equal(await choices.nth(2).isChecked(),false);
    assert.doesNotMatch(await dialog.innerText(),/First card|Dependent card/);
    assert.match(await dialog.innerText(),/Second card/);
    assert.match(await dialog.innerText(),/2027-01-03 · 09:00–09:25/);
    await apply.evaluate(b=>{b.click();b.click();});
    await dialog.getByText('Saved changes').waitFor();
    await dialog.getByText('Open card deck').click();
    assert.equal(await page.evaluate(()=>window.link.itemId),'deck');
    assert.deepEqual(await page.evaluate(()=>window.receipt.batch.items.map(i=>i.row)),['second','review']);
    await mount();
    await page.getByText('2 cards / 2 sessions').waitFor();
    await show('undo');
    assert.match(await dialog.innerText(),/Remove block/);
    assert.match(await dialog.innerText(),/After · Removed/);
    await apply.click();
    await dialog.getByText('Saved changes').waitFor();
    await mount();
    await page.getByText('2 cards / 1 sessions').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.app.savedSessions.map(s=>s.title)),['Review']);

    // Publishing memory intentionally changes the permission epoch in the
    // mounted provider. Only the fresh inspection can report the result.
    await page.evaluate(()=>window.preference('publish'));
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/Resume at page 3 · Private cue/);
    await apply.click();
    await page.waitForFunction(()=>!!window.reconcile);
    assert.equal(await page.evaluate(()=>window.receipt),null);
    assert.doesNotMatch(await dialog.innerText(),/Private cue/);
    assert.deepEqual(await page.evaluate(()=>window.handle),await page.evaluate(()=>window.reconcile));
    const verified=await page.evaluate(()=>window.show('inspect'));
    assert.equal(verified.kind,'verified');
    assert.doesNotMatch(JSON.stringify(verified),/Private cue/);
  } finally {await browser.close();}
});
