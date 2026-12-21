import assert from 'node:assert/strict';
import test from 'node:test';
import { startTurn } from '../../../.studyflow-preview/src/assistant/intelligence/controller/index.ts';
import { solve } from '../../../.studyflow-preview/src/assistant/intelligence/practice/index.ts';
import { draft } from './draft.mjs';

const q = (value, unit) => ({ value, unit, confirmed: true });
const problem = {
  equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
  initial: q('0.80', 'mol/L'), final: q('0.20', 'mol/L'), elapsed: q('4', 's'),
};
const excerpt = 'Fixed volume 2A → 3B. [A] falls from 0.80 to 0.20 mol/L in 4 s.';
const version = 'mock-v1';
const body = { style: 'guided', index: 0, value: '3/40 mol/L/s' };
function fixture({ retention = 'normal', transport = 'reviewed-remote', reviewed = true, eligible = true } = {}) {
  const controller = new AbortController();
  const turn = startTurn({
    scope: () => ({ profile: 'synthetic', workspaceRevision: 'w1', turn: 't', epoch: 1,
      expiresAt: 100, retention, transport }),
    now: () => 1, signal: controller.signal,
    permittedSources: () => ({ notes: true }),
    current: () => ({ language: 'en', mode: 'derivation', prompt: 'Private question',
      selection: { preferences: [], live: [], documents: [{
        profile: 'synthetic', id: 'lab', revision: 'r1', extraction: 'test',
        printedLabel: null, pageIndex: 0, origin: 'pin', start: 0, end: Buffer.byteLength(excerpt),
      }] } }),
    page: () => excerpt,
    reviewed: (_, payload) => reviewed && payload === JSON.stringify({ version, index: 0, excerpt, value: body.value }),
  });
  return { turn, version, eligible: () => eligible,
    fact: { index: 0, excerpt, quantity: solve(problem).value.normalized } };
}
const reply = (changes = {}) => ({ status: 200, version, body: JSON.stringify(body), ...changes });

test('replaceable providers receive only reviewed fields and render checked values', async () => {
  for (const style of ['compact', 'guided']) {
    const result = await draft({ ...fixture(), provider(payload) {
      assert.deepEqual(JSON.parse(payload), { version, index: 0, excerpt, value: body.value });
      return reply({ body: JSON.stringify({ ...body, style }) });
    } });
    assert.equal(result.source, 'draft');
    assert.match(result.decision.claims[0].statement, /3\/40 mol\/L\/s$/);
    assert.deepEqual(result.decision.claims[0].documentIndices, [0]);
  }
});

test('ineligible, unreviewed and local requests make zero calls', async () => {
  let calls = 0;
  for (const settings of [{ retention: 'temporary' }, { eligible: false }, { reviewed: false }, { transport: 'local' }]) {
    const result = await draft({ ...fixture(settings), provider() { calls++; } });
    assert.equal(result.source, 'local');
  }
  assert.equal(calls, 0);
});

for (const [reason, response] of [
  ['quota', { status: 429 }], ['provider', { version: 'mock-v2' }],
  ['contradiction', { body: JSON.stringify({ ...body, value: '0.095 mol/L/s' }) }],
  ['citation', { body: JSON.stringify({ ...body, index: 1 }) }],
  ['format', { body: JSON.stringify({ ...body, action: 'save' }) }],
  ['unavailable', { body: 'partial' }],
]) {
  test(reason + ' returns only local reference without retry', async () => {
    let attempts = 0;
    const result = await draft({ ...fixture(), provider() { attempts++; return reply(response); } });
    assert.equal(attempts, 1);
    assert.deepEqual(result, { source: 'local', reason, statement: 'Normalized rate = 3/40 mol/L/s' });
  });
}

test('timeout aborts even if the provider ignores cancellation', async () => {
  let signal;
  const result = await draft({ ...fixture(), timeoutMs: 5, provider(_, s) {
    signal = s;
    return new Promise(() => {});
  } });
  assert.equal(result.reason, 'timeout');
  assert.ok(signal.aborted);
});

test('revocation discards even a valid late reply and suppresses stale local data', async () => {
  const f = fixture();
  const result = await draft({ ...f, provider() { f.turn.stop(); return reply(); } });
  assert.deepEqual(result, { source: 'hold', reason: 'revoked' });
  assert.equal((await draft({ ...f, provider: reply })).source, 'hold');
});

test('loss of provider eligibility retains only still-authorized local facts', async () => {
  let allowed = true;
  const result = await draft({ ...fixture(), eligible: () => allowed,
    provider() { allowed = false; return reply(); } });
  assert.equal(result.source, 'local');
  assert.equal(result.reason, 'revoked');
});
