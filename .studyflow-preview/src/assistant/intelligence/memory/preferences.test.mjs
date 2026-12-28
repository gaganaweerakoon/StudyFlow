import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {startTurn} from '../controller/index.ts';
import {createMemory} from './index.ts';
import {preferenceContext, proposePreference, preferenceRefs} from './preferences.ts';

const language = {id:'p1',profile:'one',workspace:'desk',subject:'physics',revision:'1',
  source:{kind:'user'},rule:{kind:'language',language:'si'}};
const checkpoint = {...language,id:'p2',source:{kind:'note',id:'book',revision:'ed4',edition:'4'},
  rule:{kind:'checkpoint',pageIndex:3,cue:'SYNTHETIC_CUE'}};
const saved = {version:1,entries:[language,checkpoint]};

function fixture() {
  let seq = 0;
  const scope = {profile:'one',epoch:1,workspaceRevision:'8',turn:'first',retention:'normal',
    transport:'reviewed-remote',expiresAt:500};
  const state = {profile:'one',workspace:'desk',subject:'physics',now:2,enabled:true,temporary:false,
    permits:(s,i)=>s.id==='book' && s.revision==='ed4' && s.edition==='4' && i===3};
  const choices = {study:true,memory:true,notes:true,history:true,files:true};
  const store = {current: structuredClone(saved)};
  const legacy = createMemory({
    now:()=>state.now, current:()=>({scope,subject:state.subject,prompt:'explain',allowed:choices}),
    preferences:()=>({pipMemory:{general:'SYNTHETIC_LEGACY'}}), tasks:()=>[], approved:()=>true,
  });
  const host = {state:()=>state, read:()=>store.current, legacy:()=>legacy.review()};
  function bind() {
    scope.turn = 't'+(++seq);
    return startTurn({signal:new AbortController().signal,scope:()=>scope, now:()=>state.now,
      permittedSources:()=>choices, page:assert.fail, reviewed:()=>true,
      current:allowed=>({prompt:'explain',language:'en',mode:'source',selection:{documents:[],live:[],
        preferences:preferenceRefs(host,allowed,scope.workspaceRevision)}})});
  }
  const read = once=>preferenceContext(bind(),host,once);
  return {state,scope,choices,store,host,legacy,bind,read};
}

test('A03: fresh process reopens only eligible Physics language and exact page', () => {
  const f = fixture();
  f.store.current = null;
  for (const row of [language,checkpoint]) {
    const draft = proposePreference(f.bind(), f.host, row.id, row);
    assert.deepEqual(draft.preview.after,row);
    f.store.current = draft.take().after; // Contract double for B's separately reviewed writer.
    f.scope.workspaceRevision = String(Number(f.scope.workspaceRevision)+1);
  }
  const reopened = spawnSync(process.execPath,['--input-type=module','-e',`
    import {startTurn} from '${new URL('../controller/index.ts',import.meta.url).href}';
    import {createMemory} from '${new URL('./index.ts',import.meta.url).href}';
    import {preferenceRefs,preferenceContext} from '${new URL('./preferences.ts',import.meta.url).href}';
    const fixture = ${fixture.toString()};
    const saved = JSON.parse(process.argv[1]);
    const f = fixture();
    const result = [f.read().view];
    f.state.subject = 'chemistry';
    result.push(f.read().view);
    f.state.subject = 'physics';
    result.push(f.read().view);
    f.state.permits = () => false;
    result.push(f.read().view);
    process.stdout.write(JSON.stringify(result));
  `,JSON.stringify(f.store.current)],{encoding:'utf8'});
  assert.equal(reopened.status,0,reopened.stderr);
  const [physics,chemistry,back,revoked] = JSON.parse(reopened.stdout);
  assert.equal(physics.language,'si');
  assert.deepEqual(physics.checkpoint.source,checkpoint.source);
  assert.equal(physics.checkpoint.rule.pageIndex,3);
  assert.equal(chemistry.language,'en');
  assert.equal(chemistry.checkpoint,undefined);
  assert.deepEqual(back,physics);
  assert.equal(revoked.checkpoint,undefined);
  assert.equal(revoked.needsSourceReview,true);
  assert.doesNotMatch(JSON.stringify(revoked),/SYNTHETIC_CUE|book/);
});

test('A04: explicit once beats session and subject, expiry and endSession restore subject',()=>{
  const f=fixture();
  f.legacy.propose('session','singlish',20).apply();
  assert.equal(f.read('en').view.origin,'turn');
  const session=f.read();
  assert.equal(session.view.language,'singlish');
  f.state.now=20;
  assert.throws(session.check);
  assert.equal(f.read().view.language,'si');
  f.legacy.propose('session','en',40).apply();
  f.legacy.endSession();
  assert.equal(f.read().view.language,'si');
});

test('A05: dismissal, disable and Forget differ. Stale retry and pending edit cannot send',()=>{
  const f=fixture();
  const edit={...language,revision:'2',rule:{kind:'language',language:'en'}};
  const cancelled=proposePreference(f.bind(),f.host,'p1',edit);
  cancelled.dismiss();
  assert.throws(cancelled.take);
  assert.equal(f.read().view.language,'si');
  f.state.enabled=false;
  assert.equal(f.read().view.language,'en');
  f.state.enabled=true;
  const turn=f.bind();
  const old=preferenceContext(turn,f.host);
  const pending=proposePreference(turn,f.host,'p1',edit);
  const forget=proposePreference(turn,f.host,'p1',null);
  assert.equal(forget.preview.before.rule.language,'si');
  f.store.current=forget.take().after;
  assert.throws(forget.take);
  assert.throws(old.check);
  assert.throws(pending.take);
  assert.throws(()=>turn.beforeDispatch('stale retry'));
  const after=JSON.parse(JSON.stringify(f.store.current));
  const restarted=fixture();
  restarted.store.current=after;
  assert.equal(restarted.read().view.language,'en');
  assert.doesNotMatch(JSON.stringify(restarted.read().view),/"si"|"p1"/);
});

test('two profiles and workspaces never share a rule or checkpoint, even with the same subject ID',()=>{
  for (const override of [{workspace:'other'},{profile:'two'}]) {
    const f=fixture();
    Object.assign(f.state,override);
    f.scope.profile=f.state.profile;
    f.host.legacy=()=>({rules:[],preferences:[]});
    f.state.permits=assert.fail;
    assert.deepEqual(f.bind().context().selection.preferences,[]);
    assert.equal(f.read().view.language,'en');
    assert.equal(f.read().view.checkpoint,undefined);
    assert.throws(()=>proposePreference(f.bind(),f.host,'p1',null));
  }
});

test('temporary turns and disabled memory never read durable content or request a source',()=>{
  for (const option of ['temporary','disabled','excluded']) {
    const f=fixture();
    if(option==='temporary') { f.state.temporary=true; f.scope.retention='temporary'; }
    if(option==='disabled') f.state.enabled=false;
    if(option==='excluded') f.choices.memory=false;
    f.host.read=f.host.legacy=f.state.permits=assert.fail;
    assert.deepEqual(f.bind().context().selection.preferences,[]);
    assert.equal(f.read().view.language,'en');
    assert.equal(f.read('si').view.origin,'turn');
    assert.throws(()=>proposePreference(f.bind(),f.host,'p1',language),TypeError);
    if(option==='temporary') assert.throws(()=>proposePreference(f.bind(),f.host,'p1',null),TypeError);
  }
});

test('expired, revoked or deselected sources invalidate pending results and draft reuse',()=>{
  const f=fixture();
  const turn=f.bind();
  const pending=proposePreference(turn,f.host,'p2',{...checkpoint,revision:'2'});
  const context=preferenceContext(turn,f.host);
  f.choices.notes=false;
  f.state.permits=assert.fail;
  assert.throws(context.check);
  assert.throws(pending.take);
  const retry=f.read().view;
  assert.equal(retry.checkpoint,undefined);
  assert.equal(retry.language,'si');
  assert.doesNotMatch(JSON.stringify(retry),/SYNTHETIC_CUE/);
  f.store.current.entries[0].expiresAt=10;
  const prior=f.read();
  f.state.now=10;
  assert.throws(prior.check);
  assert.equal(f.read().view.language,'en');
});

test('guided hints and protected time are typed, and a subject preference overrides global',()=>{
  const f=fixture();
  f.legacy.propose('global','singlish',100).apply();
  const rules=[{kind:'hints'},{kind:'protectedTime',start:840,end:900}];
  for(const rule of rules) {
    const entry={...language,id:rule.kind,rule};
    f.store.current=proposePreference(f.bind(),f.host,entry.id,entry).take().after;
  }
  assert.deepEqual(f.read().view.rules.map(r=>r.rule),[language.rule,...rules]);
  f.state.subject='chemistry';
  assert.equal(f.read().view.language,'singlish');
  assert.deepEqual(f.read().view.rules,[]);
});

test('Forget prevents an old mock dispatch and removes the rule from a reopened selection and payload', async()=>{
  const f=fixture();
  const sent=[];
  function request() {
    const turn=f.bind();
    const context=preferenceContext(turn,f.host);
    const body=JSON.stringify({language:context.view.language, rules:context.view.rules.map(r=>r.rule)});
    return {turn, send:async()=>{
      context.check();
      return Array.fromAsync(turn.stream(body,async function* (data,signal,guard) {
        guard();
        sent.push(JSON.parse(data));
        yield 'ok';
      }));
    }};
  }
  const initial=request();
  await initial.send();
  assert.equal(sent[0].language,'si');
  f.store.current=JSON.parse(JSON.stringify(proposePreference(initial.turn,f.host,'p1',null).take().after));
  await assert.rejects(initial.send);
  assert.equal(sent.length,1);
  const reopened=request();
  assert.ok(!reopened.turn.context().selection.preferences.some(p=>p.id==='scoped:p1'));
  await reopened.send();
  assert.deepEqual(sent[1],{language:'en', rules:[]});
});

test('revoked checkpoints can be erased or replaced without revealing their previous contents',()=>{
  for (const mode of ['excluded','revoked','replace','disabled']) {
    const f=fixture();
    if(mode==='excluded') f.choices.notes=false;
    if(mode==='disabled') f.state.enabled=false;
    f.state.permits=mode==='excluded' || mode==='disabled' ? assert.fail : s=>s.id==='new';
    const replacement=mode==='replace' ? {...checkpoint,revision:'2',source:{...checkpoint.source,id:'new'},
      rule:{kind:'checkpoint',pageIndex:0}} : null;
    const draft=proposePreference(f.bind(),f.host,'p2',replacement);
    assert.deepEqual(draft.preview.before,{id:'p2',subject:'physics',unavailable:true});
    assert.doesNotMatch(JSON.stringify(draft.preview),/SYNTHETIC_CUE|book/);
    assert.deepEqual(draft.preview.after,replacement);
    const operation=draft.take();
    assert.deepEqual(operation.before,saved);
    assert.equal(operation.after.entries.length,replacement ? 2 : 1);
  }
});

test('permission loss between viewing and taking a draft invalidates the preview and change',()=>{
  const f=fixture();
  const draft=proposePreference(f.bind(),f.host,'p2',null);
  assert.equal(draft.preview.before.rule.cue,'SYNTHETIC_CUE');
  f.state.permits=()=>false;
  assert.throws(()=>draft.preview);
  assert.throws(draft.take);
});
