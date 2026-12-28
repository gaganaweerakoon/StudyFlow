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
      import {createRoot} from 'react-dom/client';
      import {AppProvider,useApp} from '../../../context/AppContext';
      import {snapshotWriter} from '../../../desktop/storage';
      import {startTurn} from '../controller';
      import {proposePreference} from '../memory/preferences';
      const root = createRoot(document.getElementById('root'));
      function Mounted() {
        const app = window.app = useApp();
        return <p>{app.flashcards.length} cards / {app.savedSessions.length} sessions</p>;
      }
      let disk = {revision:7,data:{
        subjects:[{id:'chem',name:'Chemistry',chapters:[{id:'ch',topics:[{id:'topic',title:'Rates'}]}]}],
        decks:[{id:'deck',title:'Revision',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}],
        tasks:[],goals:[],notes:[],sessions:[],flashcards:[],focusHistory:[],preferences:{},
      }};
      window.writes = 0;
      window.mount = () => {
        window.app = null;
        const writer = window.writer = snapshotWriter('workspace',disk.revision,{
          load:async()=>structuredClone(disk),
          save:async(_,revision,data)=>{
            if (disk.revision!==revision) throw Error('Stale writer');
            disk = {revision:revision+1,data:structuredClone(data)};
            if (window.interrupt && data.pipWriteReceipts && Object.keys(data.pipWriteReceipts).length) {
              window.interrupt=false;
              window.writes++;
              throw Error('lost ACK');
            }
            return disk.revision;
          }
        });
        root.render(<AppProvider key={disk.revision} workspace={{initial:structuredClone(disk.data),writer,offlineAchievements:true}}>
          <Mounted/>
        </AppProvider>);
      };
      window.preference=async(mode)=>{
        await window.app.saveWorkspace();
        const expectedRevision=window.writer.getRevision();
        const profile='synthetic', subject='chem', workspace='desk', revision=String(expectedRevision);
        const now=()=>Date.parse('2027-01-01T00:00:00Z');
        const expiresAt=now()+60000;
        const turn=startTurn({
          scope:()=>({profile,workspaceRevision:revision,epoch:1,turn:mode,expiresAt,transport:'local',retention:'normal'}),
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
        return {one,two,revision:disk.revision,expectedRevision,data:disk.data,writes:window.writes};
      };
    `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
  });
  const browser=await chromium.launch({executablePath:process.env.PIP_CHROMIUM});
  try {
    const page=await browser.newPage({timezoneId:'Asia/Colombo'});
    page.setDefaultTimeout(8000);
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
    await page.goto('http://localhost/');
    await page.addScriptTag({content:ui.outputFiles[0].text});
    const mount=async()=>{
      await page.evaluate(()=>window.mount());
      await page.waitForFunction(()=>!!window.app?.previewPipBatch);
    };
    await mount();
    const {one,two,revision,expectedRevision,data,writes}=await page.evaluate(()=>window.exercise());
    assert.equal(writes,1);
    assert.deepEqual(one,two);
    assert.equal(revision,expectedRevision+1);
    assert.deepEqual(data.flashcards.map(c=>c.front),['Unit?']);
    assert.equal(data.sessions.length,1);
    assert.equal(data.tasks.length,0);
    assert.equal(data.focusHistory.length,0);
    await mount();
    await page.getByText('1 cards / 1 sessions').waitFor();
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
  } finally {await browser.close();}
});
