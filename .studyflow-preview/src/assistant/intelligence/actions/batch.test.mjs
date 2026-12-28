import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startTurn } from '../controller/index.ts';

const require = createRequire(import.meta.url);
const wasm = () => require.resolve('sql.js/dist/sql-wasm.wasm');
const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), contents: `
    export * from './batch';
    export { verify } from '../../scheduling/validate';
    export { snapshotWriter } from '../../../desktop/storage';
    export { createSqliteExport } from '../../../desktop/databaseExport';
    export { inspectSqliteDatabaseBytes } from '../../../desktop/databaseImport';
  ` },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'local-sql', setup(b) {
    b.onResolve({ filter: /^sql\.js$/ }, () => ({ path: pathToFileURL(require.resolve('sql.js')).href, external: true }));
  } }],
});
const { previewBatch, commitBatch, eligibleSelection, verify, snapshotWriter, createSqliteExport, inspectSqliteDatabaseBytes } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const now = Date.parse('2027-01-02T09:00:00+05:30');
const block = { kind:'block', title:'Review rates', date:'2027-01-03', start:1080, end:1105, zone:'Asia/Colombo' };
const card = { kind:'card', topicId:'topic', deckId:'deck', front:'Factor?', back:'Two' };
const row = (id, change, requires=[]) => ({id,change,requires});
function fixture() {
  const data = {
    subjects:[{id:'chem', name:'Chemistry', chapters:[{id:'ch',topics:[{id:'topic',title:'Rates'}]}]}],
    decks:[{id:'deck', title:'Revision',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}],
    sessions:[],flashcards:[],notes:[],goals:[],exams:[],quizzes:[],preferences:{},pipWriteReceipts:{},
    tasks:[{id:'task',title:'Rates',subjectId:'chem',dueDate:'2027-01-02',dueLabel:'Today',status:'todo'}],
    focusHistory:[{id:'past',durationMinutes:20,completedAt:'2027-01-01T00:00:00Z'}],
  };
  const batch = { operation:'mixed', profile:'synthetic', workspace:'desktop', subject:'chem',
    expectedRevision:7, expiresAt:now+90000, selected:['second','review'],
    rows:[row('first',{...card,front:'Unselected'}),row('second',card),row('review',block)] };
  const state = {now,epoch:1,revision:7,access:true,study:true,notes:true,mode:'normal',calendar:true};
  const live = ['topic','deck','chem','task'].map(id=>({id,profile:batch.profile,subject:'chem',revision:'7'}));
  function bind() {
    const turn = startTurn({
      scope:()=>({profile:'synthetic',turn:'current',epoch:state.epoch,expiresAt:now+120000,
        workspaceRevision:String(state.revision),transport:'local',retention:state.mode}),
      signal:new AbortController().signal, now:()=>state.now,
      permittedSources:()=>({study:state.study,memory:true,notes:state.notes}),
      current:()=>({prompt:'Review',mode:'source',language:'en',selection:{documents:[],preferences:[],live}}),
      page:assert.fail,reviewed:assert.fail,
    });
    return {turn,workspace:()=> 'desktop', now:()=>state.now, permits:()=>state.access,
      calendar:()=>state.calendar, zone:()=> 'Asia/Colombo'};
  }
  const host=bind();
  const preview=()=>previewBatch(data,batch,host);
  const approve=()=>host.turn.approve(preview(),batch.expiresAt);
  const disk={revision:7,data,attempts:0,failure:''};
  function open(){
    return snapshotWriter('workspace',disk.revision,{
      async load(){
        if (disk.failure==='unknown' && disk.attempts) throw Error('unreadable');
        return structuredClone({revision:disk.revision,data:disk.data});
      },
      async save(name,expected,next){
        disk.attempts++;
        assert.equal(expected,disk.revision);
        if(disk.failure==='before') throw Error('out of space');
        disk.data=structuredClone(next);
        disk.revision++;
        if(disk.failure) throw Error('lost acknowledgement');
        return disk.revision;
      }
    });
  }
  const writer=open();
  const save=(token,op=batch)=>commitBatch(writer,op,host,token,()=>true);
  return {data,batch,state,live,bind,host,preview,approve,disk,open,writer,save};
}

test('B04: selected dependency closure, no implicit parent and no stale token after changing selection',async()=>{
  const f=fixture();
  f.batch.rows[2].requires=['first'];
  const eligible=eligibleSelection(f.batch.rows,f.batch.selected);
  assert.deepEqual(eligible,['second']);
  assert.throws(f.preview,/depend|parent/i);
  f.batch.selected=['first','second','review'];
  const old=f.approve();
  f.batch.selected=eligible;
  await assert.rejects(f.save(old));
  assert.equal(f.disk.attempts,0);
  assert.doesNotMatch(f.preview().diff,/Unselected/);
  await f.save(f.approve());
  assert.deepEqual(f.disk.data.flashcards.map(c=>c.front),['Factor?']);
  assert.deepEqual(f.disk.data.sessions,[]);
});

test('B05: reject changed permission, live revision, clock, occupancy, workspace or source before saving',async()=>{
  for (const change of [
    f=>f.state.epoch++, f=>f.state.revision++, f=>f.state.now=f.batch.expiresAt,
    f=>f.state.calendar=false, f=>f.host.workspace=()=> 'another',
    f=>f.live.reverse(), f=>f.state.study=false,
    f=>f.data.sessions.push({id:'manual',date:block.date,startHour:18,durationHours:1}),
    f=>f.data.decks[0].title='Renamed', f=>f.data.subjects[0].archived=true,
  ]) {
    const f=fixture(), token=f.approve();
    change(f);
    await assert.rejects(f.save(token));
    assert.equal(f.disk.attempts,0);
  }
});

test('B06 and X03: double delivery, exact replay and conflict after mixed SQLite reopen',async()=>{
  const f=fixture(), before=structuredClone(f.data);
  const token=f.approve();
  const results=await Promise.allSettled([f.save(token),f.save(token)]);
  const saved=results.find(r=>r.value?.kind==='committed')?.value;
  assert.ok(saved);
  assert.equal(f.disk.attempts,1);
  const bytes=await createSqliteExport(f.disk.data,wasm);
  const {workspace}=await inspectSqliteDatabaseBytes(bytes,'example.sqlite',{locateWasm:wasm});
  f.disk.data=workspace;
  assert.equal(workspace.sessions.length,1);
  assert.equal(workspace.sessions[0].startHour,18);
  assert.equal(workspace.sessions[0].durationHours,25/60);
  assert.equal(workspace.sessions[0].status,'upcoming');
  assert.deepEqual(workspace.tasks,before.tasks);
  assert.deepEqual(workspace.focusHistory,before.focusHistory);
  assert.deepEqual(workspace.flashcards.map(c=>[c.front,c.deckId]),[['Factor?','deck']]);
  assert.equal(Object.keys(workspace.pipWriteReceipts).length,1);
  const retry=await commitBatch(f.open(),f.batch,f.host,token,()=>true);
  assert.equal(retry.kind,'duplicate');
  assert.deepEqual(retry.receipt,saved.receipt);
  f.batch.selected=['first'];
  await assert.rejects(f.save(token),/conflict/i);
  assert.equal(f.disk.attempts,1);
});

const entry = {id:'r1',profile:'synthetic',workspace:'desktop',subject:'chem',revision:'1',
  source:{kind:'note',id:'source',revision:'r2',edition:'first'},
  rule:{kind:'checkpoint',pageIndex:1,cue:'Synthetic cue'}};
function memory(f, before=null, after={version:1,entries:[entry]}) {
  f.batch.rows=[row('rule',{kind:'scopedMemory',before,after})];
  f.batch.selected=['rule'];
}
test('A2 scoped checkpoint rechecks the exact source at commit, retains only a hash in receipts and restores', async()=>{
  const f=fixture();
  const legacy = {general:'Keep',feedback:'Example'};
  f.data.preferences.pipMemory=legacy;
  memory(f);
  const token=f.approve();
  f.state.access=false;
  await assert.rejects(f.save(token));
  assert.equal(f.disk.attempts,0);
  f.state.access=true;
  const committed=await f.save(f.approve());
  assert.deepEqual(committed.snapshot.preferences.pipMemory,legacy);
  assert.doesNotMatch(JSON.stringify(committed.receipt),/Synthetic cue|source|first/);
  const restore=async data=> (await inspectSqliteDatabaseBytes(await createSqliteExport(data,wasm),
    'memory.sqlite',{locateWasm:wasm})).workspace;
  const restored=await restore(f.disk.data);
  assert.deepEqual(restored.preferences.pipScopedMemory.entries,[entry]);
  const g=fixture();
  g.data.preferences=restored.preferences;
  g.data.preferences.pipMemoryEnabled=false;
  g.state.access=false;
  memory(g,g.data.preferences.pipScopedMemory,null);
  const removed = JSON.parse(g.preview().diff).changes[0].before;
  assert.deepEqual(removed,{id:'r1',subject:'chem',unavailable:true});
  await g.save(g.approve());
  assert.equal(Object.hasOwn(g.disk.data.preferences,'pipScopedMemory'),false);
  assert.deepEqual(g.disk.data.preferences.pipMemory,legacy);
  await assert.rejects(restore({...restored,preferences:{pipScopedMemory:{version:2}}}));
  const bad=structuredClone(f.disk.data);
  Object.values(bad.pipWriteReceipts)[0].batch.items[0].afterHash='malformed';
  await assert.rejects(restore(bad));
});

test('review never shows another subject memory value, no ambient memory edits or temporary writes',()=>{
  const f=fixture();
  const sibling={...entry,id:'other',subject:'phys',rule:{kind:'checkpoint',pageIndex:12,cue:'Private sibling'}};
  const before={version:1,entries:[sibling]};
  f.data.preferences.pipScopedMemory=before;
  memory(f,before,{version:1,entries:[sibling,entry]});
  assert.doesNotMatch(f.preview().diff,/Private sibling/);
  f.batch.rows.push(row('second',card));
  f.batch.selected.push('second');
  assert.throws(f.preview);
  f.state.mode='temporary';
  assert.throws(f.preview);
});

test('selected rows reject malformed dependencies, overlapping blocks and absent calendar validation',()=>{
  for(const rows of [[row('a',card,['a'])],[row('a',card,['b'])],[row('a',card),row('a',card)]]) {
    assert.throws(()=>eligibleSelection(rows,['a']));
  }
  const f=fixture();
  f.batch.rows.push(row('extra',{...block,start:1090}));
  f.batch.selected.push('extra');
  assert.throws(f.preview,/overlap/);
  f.batch.selected.pop();
  f.data.sessions.push({id:'late',date:'2027-01-02',startHour:22,durationHours:21});
  assert.throws(f.preview,/occupied/);
  f.data.sessions=[];
  delete f.host.calendar;
  assert.throws(f.preview);
  f.batch.selected=['second'];
  assert.ok(f.preview());
});

test('a clarified literal note and exact task date produce only the reviewed fields',async()=>{
  const f=fixture();
  f.batch.rows = [row('n',{kind:'note',topicId:'topic',title:'Rates',content:'Literal'}),
    row('t',{kind:'taskDate',subjectId:'chem',subjectName:'Chemistry',taskId:'task',
      title:'Rates',previousDate:'2027-01-02',requestedDate:'2027-01-06'})];
  f.batch.selected=['n','t'];
  const diff=JSON.parse(f.preview().diff);
  assert.equal(diff.changes[1].before.dueDate,'2027-01-02');
  const token=f.approve();
  f.data.goals.push({id:'g',milestones:[{taskId:'task'}]});
  await assert.rejects(f.save(token));
  f.data.goals=[];
  await f.save(f.approve());
  assert.equal(f.disk.data.notes[0].content,'Literal');
  assert.equal(f.disk.data.tasks[0].dueDate,'2027-01-06');
});

test('known failure consumes approval, lost ACK verifies, uncertain readback fences the lane',async()=>{
  for (const mode of ['before','after','unknown']) {
    const f=fixture();
    f.disk.failure=mode;
    const token=f.approve();
    if (mode==='after') assert.equal((await f.save(token)).kind,'committed');
    else if(mode==='before') {
      await assert.rejects(f.save(token),/No commit/);
      await assert.rejects(f.save(token));
    } else {
      await assert.rejects(f.save(token),/uncertain/);
      assert.ok(f.writer.isFenced());
    }
    f.disk.failure='';
    const actual=await f.open().inspect();
    const expected=mode==='before'?0:1;
    assert.equal(actual.data.sessions.length,expected);
    assert.equal(actual.data.flashcards.length,expected);
    assert.equal(Object.keys(actual.data.pipWriteReceipts).length,expected);
    assert.equal(f.disk.attempts,1);
  }
});

test('C2 verification of the precise selected minutes is repeated at commit',async()=>{
  const f=fixture();
  const calendar={now:new Date(now).toISOString(),zone:block.zone,horizon:block.date,revision:'7',
    windows:[{date:block.date,start:1080,end:1120}],fixed:[],
    caps:{subjects:1,classDay:1,otherDay:1},
    work:[{id:'review',subject:'chem',kind:'review',minutes:25,available:true,requires:[]}]};
  f.host.calendar=rows=>verify(calendar,rows.map(b=>({date:b.date,start:b.start,end:b.end,
    subject:'chem',kind:'review',id:'review'})));
  const token=f.approve();
  calendar.windows[0].end=1104;
  await assert.rejects(f.save(token),/calendar/);
  assert.equal(f.disk.attempts,0);
});

test('busy writer, permission revocation during read and selection tampering cannot dispatch a save',async()=>{
  for (const mode of ['busy','noExact','changed','revoked','tampered','forged']) {
    const f=fixture(),token=f.approve();
    if (mode==='busy') f.writer.isBusy=()=>true;
    if (mode==='noExact') f.writer.exactDurableCas=false;
    if (mode==='changed') f.disk.revision++;
    if (mode==='revoked') {
      const read=f.writer.inspect;
      f.writer.inspect=async()=>{ const data=await read(); f.state.epoch++; return data; };
    }
    if (mode==='tampered') f.batch.rows[1].change={...card,back:'changed'};
    await assert.rejects(f.save(mode==='forged'?structuredClone(token):token));
    assert.equal(f.disk.attempts,0);
  }
});

test('checkpoint replacement hides the old source while preserving the private before binding',async()=>{
  const f=fixture();
  const before={version:1,entries:[entry]};
  f.data.preferences.pipScopedMemory=before;
  const replacement={...entry,revision:'2',source:{...entry.source,id:'new',edition:'second'},
    rule:{kind:'checkpoint',pageIndex:3,cue:'New cue'}};
  memory(f,before,{version:1,entries:[replacement]});
  f.host.permits=source=>source.id==='new';
  const review=f.preview();
  assert.doesNotMatch(review.diff,/Synthetic cue|"first"|"id":"source"|"pageIndex":1/);
  assert.match(review.diff,/New cue/);
  const token=f.approve();
  const altered=structuredClone(before);
  altered.entries[0].rule.cue='A changed original';
  f.data.preferences.pipScopedMemory=altered;
  f.batch.rows[0].change.before=altered;
  await assert.rejects(f.save(token));
  assert.equal(f.disk.attempts,0);
});
