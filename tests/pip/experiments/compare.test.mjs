import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirm, fuse, installed, lexical, score } from './compare.mjs';
import { corpus, queries } from './fixtures.mjs';

test('RRF counts one vote per list and resolves ties consistently', () => {
  assert.deepEqual(fuse(['b', 'b', 'x'], ['a', 'x']), ['x', 'a', 'b']);
  assert.deepEqual(fuse([], []), []);
  assert.deepEqual(fuse(['a', 'b', 'c', 'd'], ['d']), ['a', 'd', 'b']);
});

test('ideal confirmation can reject distractors but cannot add unseen evidence', () => {
  assert.deepEqual(confirm(['x', 'y', 'z', 'target'], ['target']), []);
  assert.deepEqual(confirm(['x', 'y'], []), []);
  assert.deepEqual(confirm(['down', 'up'], ['up']), ['up']);
});

test('unsupported suggestions never increase positive recall', () => {
  assert.deepEqual(score([
    { id: 'a', required: ['up'], ids: [] },
    { id: 'b', required: [], ids: ['up'] },
    { id: 'c', required: ['down'], ids: ['up', 'down'] },
  ]), { n: 2, top1: 0, top3: 1, misses: ['a'], empty: 1, unsupported: 1, falseHits: 1 });
});

test('pack absent by default, graph crops remain distinct in offline lexical fallback', () => {
  assert.equal(installed(), false);
  assert.equal(installed('/nonexistent/pip89'), false);
  assert.equal(lexical('Which velocity graph falls?')[0], 'down');
  assert.equal(lexical('Which velocity graph rises?')[0], 'up');
  assert.deepEqual(lexical('Neptune orbital period?'), []);
});

test('held questions and diagnostic probes use distinct families and known evidence', () => {
  const held = new Set(queries.filter(q => q.split === 'held').map(q => q.family));
  assert.equal(held.size, 4);
  for (const q of queries) {
    if (q.split === 'probe') assert.ok(!held.has(q.family));
    for (const id of q.required) assert.equal(corpus.filter(p => p.id === id).length, 1);
  }
});
