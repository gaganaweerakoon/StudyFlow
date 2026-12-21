import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibrary, gate, open } from './compare.mjs';
import { search } from './index.ts';

const key = (id, origin = 'suggestion') => ({
  id, origin, profile: 'synthetic', revision: '1', kind: 'note', pageIndex: 0,
});
function library(notes) {
  return createLibrary(({ id, profile, revision }) => Object.hasOwn(notes, id)
    ? { profile, revision, extractionVersion: '1', note: { id, content: notes[id] } }
    : undefined);
}
const ids = pages => pages.map(p => p.key.id);

for (const method of ['exact', 'bm25', 'aliases']) {
  test(method + ' preserves sensitive tokens and returns stable ties', () => {
    const notes = { a: 'Co metal', b: 'CO gas', c: 'not Co metal', d: 'Co metal',
      e: '3 kg', f: '30 kg', g: '3 g and 4 kg', h: 'ක', i: 'කි' };
    const keys = Object.keys(notes).map(id => key(id));
    function find(query) {
      const result = search(gate(), library(notes), keys, query, { method, open });
      assert.equal(result.fallback, false);
      return ids(result.suggestions);
    }
    assert.deepEqual(find('Co'), ['a', 'd']);
    keys.reverse();
    assert.deepEqual(find('Co'), ['a', 'd']);
    assert.deepEqual(find('CO'), ['b']);
    assert.deepEqual(find('not Co'), ['c']);
    assert.deepEqual(find('3 kg'), ['e']);
    assert.deepEqual(find('කි'), ['i']);
    assert.deepEqual(find('quasar'), []);
    assert.deepEqual(find('Board Z metal'), []);
    assert.deepEqual(find('  '), []);
  });
}

test('pin survives no hits, missing page is visible and late evidence keeps original bytes', () => {
  const content = 'අ '.repeat(9000) + 'late rule';
  const lib = library({ p: 'rule', q: content, blank: '' });
  const keys = [key('p'), key('p', 'pin'), key('q'), key('blank')];
  const result = search(gate(), lib, keys, 'rule', { method: 'bm25', open });
  assert.deepEqual(ids(result.pins), ['p']);
  assert.deepEqual(ids(result.suggestions), ['q']);
  assert.equal(result.suggestions[0].ref.end, Buffer.byteLength(content));
  assert.deepEqual(result.missing.map(k => k.id), ['blank']);
  const empty = search(gate(), lib, keys, 'unsupported');
  assert.deepEqual(ids(empty.pins), ['p']);
  assert.deepEqual(empty.suggestions, []);
  assert.ok(empty.manual);
});

test('only authorized text reaches the temporary index and cancellation suppresses results', () => {
  const keys = [key('yes'), { ...key('foreign'), profile: 'other' }, key('denied')];
  const read = [];
  const lib = createLibrary(k => {
    read.push(k.id);
    if (k.id === 'yes') return { ...k, extractionVersion: '1', note: { id: k.id, content: 'rule' } };
  });
  let indexed = 0;
  const options = { method: 'bm25', open() {
    const db = open();
    const close = db.close.bind(db);
    db.close = () => {
      indexed = db.prepare('SELECT count(*) AS n FROM passages').get().n;
      close();
    };
    return db;
  } };
  assert.deepEqual(search(gate(false), lib, keys, 'rule', options).suggestions, []);
  assert.deepEqual(read, []);
  assert.deepEqual(ids(search(gate(), lib, keys, 'rule', options).suggestions), ['yes']);
  assert.deepEqual(read, ['yes', 'denied']);
  assert.equal(indexed, 1);
  const turn = gate();
  assert.throws(() => search(turn, lib, keys, 'rule', {
    method: 'bm25', open() { turn.stop(); return open(); },
  }));
});

test('missing FTS5 closes the connection and exposes manual selection with lexical hits', () => {
  let closed = false;
  const result = search(gate(), library({ a: 'mass', b: 'other' }), [key('a'), key('b')], 'mass', {
    method: 'bm25', open: () => ({
      exec() { throw Error('no such module: fts5'); }, close() { closed = true; },
    }),
  });
  assert.ok(closed && result.manual && result.fallback);
  assert.deepEqual(ids(result.suggestions), ['a']);
});

test('reviewed alias bridges Sinhala without editing evidence', () => {
  const result = search(gate(), library({ a: 'mass' }), [key('a')], 'ස්කන්ධය', { method: 'aliases', open });
  assert.equal(result.suggestions[0].text, 'mass');
});

test('query filler never matches on its own and signed exponents stay distinct', () => {
  const docs = { a:'The amount is 10⁻² mg', b:'The amount is 10² mg', c:'The amount is 10^-2 mg' };
  const find = query => ids(search(gate(), library(docs), Object.keys(docs).map(id=>key(id)),query).suggestions);
  assert.deepEqual(find('10² mg'),['b']);
  assert.deepEqual(find('10⁻² mg'),['a']);
  assert.deepEqual(find('10^-2 mg'),['c']);
  assert.deepEqual(find('What is the diameter?'),[]);
});

test('a single incidental term is insufficient for a long multi-concept query',()=>{
  const notes={a:'Laboratory procedures.',b:'Laboratory uncertainty from instrument calibration.'};
  const result=search(gate(),library(notes),[key('a'),key('b')],'laboratory instrument calibration uncertainty');
  assert.deepEqual(ids(result.suggestions),['b']);
});
