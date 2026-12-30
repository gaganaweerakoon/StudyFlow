import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseScopedMemory, validateScopedTransition} from './scoped.ts';

const entry = {id:'r1', profile:'one', workspace:'desk', subject:'physics', revision:'1',
  source:{kind:'user'}, rule:{kind:'language', language:'si'}};
const host = {profile:'one', workspace:'desk', subject:'physics', now:10, enabled:true,
  temporary:false, permits:()=>false};
const state = (...entries) => ({version:1, entries});
const change = (before, after) => ({kind:'scopedMemory', before, after});

test('v1 codec is detached and strict, preserves a legacy backup without new required fields', () => {
  const legacy = {pipMemory:{general:'steps',feedback:'hints',materials:'units',lessons:'morning',homework:'weekend'}};
  const incoming = structuredClone(state(entry));
  const upgraded = {...legacy, pipScopedMemory:parseScopedMemory(incoming)};
  incoming.entries[0].rule.language = 'en';
  assert.equal(upgraded.pipScopedMemory.entries[0].rule.language, 'si');
  assert.ok(Object.isFrozen(upgraded.pipScopedMemory.entries[0].rule));
  const restored = JSON.parse(JSON.stringify(upgraded));
  assert.deepEqual(parseScopedMemory(restored.pipScopedMemory), state(entry));
  delete restored.pipScopedMemory;
  assert.deepEqual(restored, legacy);
});

test('reject unknown data, duplicate identities or rules, invalid pages and bad times', () => {
  const source = {kind:'note',id:'n',revision:'r2',edition:'first'};
  for (const invalid of [null, [], {version:2,entries:[]}, state(), state(entry,entry),
    state(entry,{...entry,id:'other'}), {...state(entry),instruction:'remember'},
    ...[{profile:' '},{subject:''},{workspace:''},{revision:'0'},{expiresAt:2.5},
      {source},{rule:{kind:'language',language:'xx'}},{rule:{kind:'hints',value:'override'}},
      {source,rule:{kind:'checkpoint',pageIndex:-1}},{source,rule:{kind:'checkpoint',pageIndex:0,text:'secret'}},
      {source,rule:{kind:'checkpoint',pageIndex:0,cue:'a'.repeat(301)}},
      {rule:{kind:'protectedTime',start:900,end:899}}].map(p=>state({...entry,...p}))])
    assert.throws(()=>parseScopedMemory(invalid),TypeError);
});

test('one exact add, edit or forget. Reject stale state, unrelated edits and foreign scope', () => {
  const save = change(null,state(entry));
  assert.deepEqual(validateScopedTransition(save,null,host),save);
  const edit = change(state(entry),state({...entry,revision:'2',rule:{kind:'language',language:'en'}}));
  assert.deepEqual(validateScopedTransition(edit,state(entry),host),edit);
  const forget = change(state(entry),null);
  assert.deepEqual(validateScopedTransition(forget,state(entry),{...host,enabled:false}),forget);
  for (const patch of [{profile:'two'},{workspace:'other'},{subject:'chemistry'},{enabled:false},{temporary:true}])
    assert.throws(()=>validateScopedTransition(save,null,{...host,...patch}),TypeError);
  const extra = {...entry,id:'x',subject:'chemistry'};
  for (const invalid of [save,change(state(entry),state(entry)),change(state(entry),state(extra)),
    change(state(entry),state({...entry,revision:'3'})),change(state(entry),state({...entry,revision:'2',expiresAt:10})),
    change(state(entry),state(entry,extra))])
    assert.throws(()=>validateScopedTransition(invalid,state(entry),host),TypeError);
});

test('pin checks current edition, revision and page. Forget does not need access to removed material', () => {
  const source = {kind:'lesson', id:'l7', revision:'v2', edition:'2026'};
  const pin = {...entry, id:'pin', source, rule:{kind:'checkpoint',pageIndex:3,cue:'Start here'}};
  const save = change(state(entry),state(entry,pin));
  const live = {...host, permits:(s,p)=>s.revision==='v2' && s.edition==='2026' && s.id==='l7' && p===3};
  const accepted = validateScopedTransition(save,state(entry),live);
  assert.deepEqual(accepted,save);
  assert.ok(Object.isFrozen(accepted.after.entries[1].source));
  assert.throws(()=>validateScopedTransition(save,state(entry),host),TypeError);
  const forget = change(save.after,state(entry));
  assert.deepEqual(validateScopedTransition(forget,save.after,{...host,permits:assert.fail}),forget);
  assert.throws(()=>validateScopedTransition(forget,save.after,{...host,temporary:true}),TypeError);
  const reorder = change(save.after,state({...pin,revision:'2'},entry));
  assert.throws(()=>validateScopedTransition(reorder,save.after,live),TypeError);
});
