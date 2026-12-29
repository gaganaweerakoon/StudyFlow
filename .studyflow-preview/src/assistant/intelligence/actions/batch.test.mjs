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
    export * from './reconcile';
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
const { inspectBatch, batchHandle, previewBatch, commitBatch, eligibleSelection, verify, snapshotWriter, createSqliteExport, inspectSqliteDatabaseBytes } =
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

function relaunch(f) {
  f.state.revision=f.disk.revision;
  for (const ref of f.live) ref.revision=String(f.state.revision);
  for (const s of f.disk.data.sessions)
    if (!f.live.some(r=>r.id===s.id)) f.live.push({...f.live[0],id:s.id});
  const host=f.bind(),writer=f.open();
  const inspect=(lookup=batchHandle(f.batch))=>inspectBatch(writer,lookup,host,()=>true);
  return {host,writer,inspect};
}

test('B07 / X04 read back the exact operation across interruption, reopen and SQLite import',async()=>{
  for (const failure of ['before','after','unknown']) {
    const f=fixture();
    f.disk.failure=failure;
    f.batch.rows[2].requires=['second'];
    const delivery=f.save(f.approve());
    if (failure==='after') await delivery;
    else await assert.rejects(delivery,failure==='before'?/No commit/:/uncertain/);
    f.disk.failure='';
    const bytes=await createSqliteExport(f.disk.data,wasm);
    f.disk.data=(await inspectSqliteDatabaseBytes(bytes,'restore.sqlite',{locateWasm:wasm})).workspace;
    const {inspect}=relaunch(f);
    const result=await inspect();
    assert.equal(f.disk.attempts,1);
    if (failure==='before') {
      assert.equal(result.kind,'absent');
      assert.equal((await inspect({latest:true,subject:'chem'})).kind,'uncertain');
      f.disk.revision++;
      assert.equal((await relaunch(f).inspect()).kind,'uncertain');
    } else {
      assert.equal(result.kind,'verified');
      assert.deepEqual(result.links.map(l=>l.itemId),['deck',f.disk.data.sessions[0].id]);
      assert.equal(result.receipt.batch.items[0].itemId,f.disk.data.flashcards[0].id);
      assert.deepEqual(await inspect({latest:true,subject:'chem'}),result);
      assert.equal((await inspect({...batchHandle(f.batch),payload:'0'.repeat(64)})).kind,'uncertain');
    }
  }
});

test('B07 idle startup proof never covers edits, timer activity, prior drift or replaced receipts',async()=>{
  for (const [reason,change] of [
    ['subject edit',(_,saved)=>saved.data.subjects[0].name='New subject'],
    ['timer activation',(_,saved)=>saved.data.focusClock.timer.running=true],
    ['running timer',(opening,saved)=>opening.data.focusClock.timer.running=saved.data.focusClock.timer.running=true],
    ['paused timer',(opening,saved)=>opening.data.focusClock.timer.elapsedSeconds=saved.data.focusClock.timer.elapsedSeconds=60],
    ['same clock',(opening,saved)=>saved.data.focusClock.at=opening.data.focusClock.at],
    ['earlier clock',(opening,saved)=>saved.data.focusClock.at=opening.data.focusClock.at-1],
    ['pre-launch edit',opening=>opening.revision++],
    ['second revision',(_,saved)=>saved.revision++],
    ['removed receipt',(opening,_,handle)=>opening.data.pipWriteReceipts[handle.key]={summary:'old'}],
  ]) {
    const f=fixture();
    const handle=batchHandle(f.batch);
    f.data.focusClock={at:now,timer:{phase:'focus',running:false,elapsedSeconds:0}};
    const opening=structuredClone({revision:f.disk.revision,data:f.data});
    f.disk.revision++;
    f.data.focusClock.at++;
    change(opening,f.disk,handle);
    const {writer,host}=relaunch(f);
    const result=await inspectBatch(writer,handle,host,()=>true,opening);
    assert.equal(result.kind,'uncertain',reason);
    assert.equal(f.disk.attempts,0);
  }
});

test('B08 inverse is a new single-row approval, deletion is idempotent and keeps card and progress',async()=>{
  const f=fixture();
  await f.save(f.approve());
  const {writer,host,inspect}=relaunch(f);
  const {inverses}=await inspect();
  assert.equal(inverses.length,1);
  const op={...f.batch,operation:'undo',rows:inverses,selected:[inverses[0].id],expectedRevision:8};
  const review=previewBatch(f.disk.data,op,host);
  const [change]=JSON.parse(review.diff).changes;
  assert.deepEqual(change.before,f.disk.data.sessions[0]);
  assert.equal(change.after,null);
  assert.equal(f.disk.attempts,1);
  const token=host.turn.approve(review,review.expiresAt);
  await commitBatch(writer,op,host,token,()=>true);
  assert.equal(f.disk.data.sessions.length,0);
  assert.equal(f.disk.data.flashcards.length,1);
  assert.deepEqual(f.disk.data.focusHistory,f.data.focusHistory);
  assert.equal((await commitBatch(writer,op,host,token,()=>true)).kind,'duplicate');
  assert.equal(f.disk.attempts,2);
  assert.equal((await relaunch(f).inspect()).kind,'changed');
  assert.equal((await relaunch(f).inspect(batchHandle(op))).kind,'verified');
});

test('B08 stale replay, review and inverse preserve a manual edit, progress, locks and new relationships',async()=>{
  for (const alter of [
    (d,s)=>{s.title='Learner edit';},
    (d,s)=>{s.status='completed';},
    (d,s)=>{s.seriesId='series';},
    (d,s)=>{s.linkedTaskId='task';},
    (d,s)=>{d.focusHistory.push({calendarSessionId:s.id});},
    (d,s)=>{d.focusClock={timer:{running:false,calendarSessionId:s.id}};},
    (d,s)=>{d.tasks[0].lessonSessionId=s.id;},
    d=>{d.subjects[0].archived=true;},
    (d,s,host)=>{host.locked=id=>id===s.id;},
    d=>{d.sessions.length=0;},
  ]) {
    const f=fixture(),original=f.approve();
    await f.save(original);
    const {writer,host,inspect}=relaunch(f);
    const {inverses}=await inspect();
    const op={...f.batch,operation:'remove',rows:inverses,selected:[inverses[0].id],expectedRevision:8};
    const token=host.turn.approve(previewBatch(f.disk.data,op,host),op.expiresAt);
    alter(f.disk.data,f.disk.data.sessions[0],host);
    const expected=structuredClone(f.disk.data);
    await assert.rejects(commitBatch(writer,op,host,token,()=>true));
    const result=await inspect();
    assert.ok(result.kind==='changed' || !result.inverses.length);
    if (result.kind==='changed') {
      assert.match(result.message,/preserved/);
      assert.equal((await commitBatch(writer,f.batch,host,original,()=>true)).kind,'changed');
    }
    assert.deepEqual(f.disk.data,expected);
    assert.equal(f.disk.attempts,1);
  }
});

test('C3 moves validate the exact selected set, preserve metadata, and never fall back to inserts',async()=>{
  const f=fixture();
  const sessions=[18,19].map((startHour,i)=>({id:'s'+i,title:'Review',startHour,durationHours:25/60,
    date:block.date,subjectId:'chem',status:'upcoming',blockType:'study',notes:'Keep',dayIndex:6,
    ...(i?{}:{linkedTaskId:'task'})}));
  f.data.sessions=sessions;
  f.live.push(...sessions.map(s=>({...f.live[0],id:s.id})));
  Object.assign(f.host,f.bind());
  f.batch.rows=sessions.map((before,i)=>{
    const start=(19-i)*60;
    return row(before.id,{...block,title:before.title,start,end:start+25,move:{before},
      ...(i?{}:{linkedTaskId:'task'})});
  });
  f.batch.selected=['s0'];
  assert.throws(f.preview,/occupied/);
  f.batch.selected=['s0','s1'];
  const token=f.approve();
  f.data.goals=[{milestones:[{taskId:'task',done:true}]}];
  await assert.rejects(f.save(token),/link/);
  f.data.goals=[];
  f.host.locked=id=>id==='s0';
  await assert.rejects(f.save(token),/locked/);
  f.host.locked=()=>false;
  f.data.sessions=sessions.slice(1);
  await assert.rejects(f.save(token));
  f.data.sessions=sessions;
  assert.equal(f.disk.attempts,0);
  await f.save(token);
  assert.deepEqual(f.disk.data.sessions,sessions.map((s,i)=>({...s,startHour:19-i})));
  assert.deepEqual((await relaunch(f).inspect()).inverses,[]);
});

test('B07 changed deck, archived unit, revoked source and revocation during durable readback',async()=>{
  const f=fixture();
  await f.save(f.approve());
  const {writer,host,inspect}=relaunch(f);
  const data=f.disk.data;
  data.subjects[0].chapters[0].unitId='u';
  data.subjects[0].units=[{id:'u',archived:true}];
  assert.equal((await inspect()).kind,'changed');
  data.subjects[0].units[0].archived=false;
  assert.equal((await inspect()).kind,'verified');
  data.decks=[];
  assert.equal((await inspect()).kind,'changed');
  await assert.rejects(inspectBatch({...writer,inspect:async()=>{
    const data=await writer.inspect();
    f.state.epoch++;
    return data;
  }},batchHandle(f.batch),host,()=>true));

  const g=fixture(),token=g.approve();
  const save=g.writer.saveExact;
  g.writer.saveExact=async data=>{
    const revision=await save(data);
    g.state.study=false;
    return revision;
  };
  await assert.rejects(g.save(token),/Reload/);
  assert.ok(g.writer.isFenced());
  assert.equal(g.disk.attempts,1);
});
