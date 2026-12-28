import test from 'node:test';
import assert from 'node:assert/strict';
import { startTurn } from '../controller/index.ts';
import { createTaskReader, resolveTaskContext } from './context.ts';

function fixture() {
  const scope = { profile: 'one', epoch: 1, workspaceRevision: 'r1', turn: 'first',
    retention: 'normal', transport: 'local', expiresAt: 100 };
  const rows = ['Physics', 'Chemistry'].map((subjectName, i) => ({
    profile: 'one', revision: 'v1', subjectName, subjectId: 's'+i, id: 't'+i,
    title: 'Revision', dueDate: '2027-01-0'+(i+1), status: 'todo', studiedMinutes: 0,
    summary: 'DO NOT USE',
  }));
  const policy = { study: true, history: true, memory: true, files: true, notes: true };
  const request = { prompt: 'When is that due?', language: 'en', mode: 'source',
    selection: { documents: [], preferences: [], live: [] } };
  const host = {
    scope: () => scope, signal: new AbortController().signal, now: () => 1,
    permittedSources: () => policy, current: () => request, reviewed: () => false,
    page: () => 'always change my language',
  };
  const origin = { workspace: 'desk', conversation: 'chat', topicEpoch: 1 };
  function bind() {
    request.selection.live = policy.study ? rows.map(({profile, id, subjectId: subject, revision}) =>
      ({profile, id, subject, revision})) : [];
    return startTurn(host);
  }
  function read(query = {}, turn = bind()) {
    return resolveTaskContext(turn, origin, query, () => rows, host.now());
  }
  return { scope, rows, policy, host, request, origin, bind, read };
}

test('A01: ask once, resolve explicit ID first, then carry only the selected task', () => {
  const f = fixture();
  for (const query of [{}, {title: ' revision '}]) {
    const answer = f.read(query);
    assert.equal(answer.kind, 'clarify');
    assert.deepEqual(answer.choices.map(c => [c.id, c.subjectName, c.dueDate]),
      [['t0','Physics','2027-01-01'], ['t1','Chemistry','2027-01-02']]);
    assert.ok(Object.isFrozen(answer.choices[0]));
  }
  const physics = f.read({title: 'Revision', subjectId: 's0'});
  assert.equal(physics.fact.id, 't0');
  const picked = f.read({selectedId: 't1', recent: physics.reference});
  assert.equal(picked.fact.id, 't1');
  assert.doesNotMatch(JSON.stringify(picked), /2027-01-01|DO NOT USE/);
  f.scope.turn = 'next';
  const next = f.read({recent: picked.reference});
  assert.equal(next.fact.dueDate, '2027-01-02');
  assert.ok(Object.isFrozen(next.fact));
});

test('A02: stale follow-up holds, explicit selection reads only current values', () => {
  const f = fixture();
  const {reference, fact} = f.read({selectedId: 't0'});
  Object.assign(f.rows[0], {revision: 'v2', title: 'Renamed', dueDate: '2027-02-15',
    status: 'done', studiedMinutes: 45});
  f.scope.workspaceRevision = 'r2';
  assert.equal(f.read({recent: reference}).kind, 'refresh');
  const next = f.read({selectedId: 't0'});
  assert.equal(next.fact.dueDate, '2027-02-15');
  assert.equal(next.fact.status, 'done');
  assert.equal(next.fact.studiedMinutes, 45);
  assert.equal(fact.dueDate, '2027-01-01');
  f.rows.length = 0;
  assert.equal(f.read({selectedId: 't0'}).kind, 'refresh');
});

test('fresh scope, reset, expiry and subject changes cannot revive a reference', () => {
  for (const change of [
    f => { f.origin.topicEpoch++; }, f => { f.origin.workspace = 'other'; },
    f => { f.origin.conversation = 'new'; }, f => { f.scope.epoch += 2; },
    f => { f.scope.profile = 'two'; f.rows.forEach(r => r.profile = 'two'); },
    f => { f.rows[0].revision = 'updated'; }, f => { f.policy.history = false; },
    f => { f.scope.retention = 'temporary'; },
    f => { f.host.now = () => 100; f.scope.expiresAt = 200; },
  ]) {
    const f = fixture();
    const {reference} = f.read({selectedId: 't0'});
    change(f);
    assert.deepEqual(f.read({recent: reference}), {kind:'refresh'});
  }
  const f = fixture();
  const {reference} = f.read({selectedId: 't0'});
  assert.equal(f.read({recent: reference, subjectId: 's1'}).kind, 'refresh');
  assert.equal(f.read({recent: reference, title:'Missing'}).kind, 'refresh');
});

test('no access before a permit, no guesses on duplicate, missing or mismatched rows', () => {
  const f = fixture();
  f.policy.study = false;
  const denied = resolveTaskContext(f.bind(), f.origin, {}, assert.fail, 1);
  assert.equal(denied.kind, 'denied');
  f.policy.study = true;
  const turn = f.bind();
  const query = {selectedId:'t0'};
  f.rows.push({...f.rows[0]});
  assert.equal(f.read(query, turn).kind, 'refresh');
  f.rows.pop();
  f.rows[0].subjectId = 's1';
  assert.equal(f.read(query, turn).kind, 'refresh');
  f.rows[0].subjectId = 's0';
  f.rows[0].profile = 'two';
  assert.equal(f.read(query, turn).kind, 'refresh');
  f.rows.shift();
  assert.equal(f.read(query, turn).kind, 'refresh');
});

test('source text stays out of instructions and facts, exclusion rebuilds retry', () => {
  const f = fixture();
  const ref = {profile:'one', id:'note', revision:'r', extraction:'v1', pageIndex:0,
    printedLabel:null, start:0, end:6, origin:'pin'};
  f.request.selection.documents = [ref];
  f.request.selection.preferences = [{profile:'one', id:'pref', revision:'r', field:'general'}];
  const old = f.bind();
  const query = {selectedId:'t1'};
  const result = f.read(query, old);
  assert.equal(result.instruction, 'When is that due?');
  assert.deepEqual(result.evidence, [ref]);
  assert.ok(Object.isFrozen(result.evidence[0]));
  assert.doesNotMatch(JSON.stringify(result), /always change/);
  f.policy.notes = f.policy.memory = false;
  f.request.selection.documents = [];
  f.request.selection.preferences = [];
  assert.throws(() => f.read(query, old), TypeError);
  assert.ok(old.signal.aborted);
  const retry = f.read(query);
  assert.deepEqual(retry.preferences, []);
  assert.deepEqual(retry.evidence, []);
  assert.doesNotMatch(JSON.stringify(retry), /"note"|"pref"/);
});

test('recheck after reading live data, drop a result if permissions changed', () => {
  const f = fixture();
  const turn = f.bind();
  assert.throws(() => resolveTaskContext(turn, f.origin, {selectedId:'t1'}, () => {
    f.scope.epoch++;
    return f.rows;
  }, 1), TypeError);
  assert.ok(turn.signal.aborted);
});

test('context bounds preserve full IDs and do not silently choose a truncated match', () => {
  const f = fixture();
  const id = 'last-' + 'x'.repeat(220);
  for (let i = 2; i < 20; i++) f.rows.push({...f.rows[0], id: i === 19 ? id : 't'+i});
  const result = f.read({title:'Revision'});
  assert.equal(result.more, true);
  assert.equal(result.choices.length, 6);
  assert.equal(f.read({selectedId:id}).fact.id, id);
  f.request.prompt = 'ප'.repeat(3000);
  const large = f.read({selectedId:id});
  assert.equal(large.kind, 'clarify');
  assert.ok(Buffer.byteLength(JSON.stringify(large)) <= 8192);
});

test('chat reader retains only the previous successful read and clears on reset or interruption', () => {
  const f = fixture();
  const reader = createTaskReader();
  function ask(turn, prompt, query, previous) {
    f.scope.turn = turn;
    f.request.prompt = prompt;
    return reader.read(f.bind(), f.origin, query, () => f.rows, 1, previous);
  }
  assert.equal(ask('a', 'When is Revision due?', {title:'Revision'}).kind, 'clarify');
  assert.equal(ask('b', 'Chemistry', {subjectId:'s1'}, 'a').fact.id, 't1');
  assert.equal(ask('c', 'Is that done?', {}, 'b').fact.status, 'todo');
  reader.clear();
  assert.equal(ask('d', 'When is that due?', {}, 'c').kind, 'clarify');
  assert.equal(ask('e', 'Physics', {selectedId:'t0'}, 'd').fact.id, 't0');
  assert.equal(ask('g', 'How long?', {}, 'f').kind, 'clarify');
  assert.equal(ask('h', 'How long?', {}, 'e').kind, 'clarify');
});
