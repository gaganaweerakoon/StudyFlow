import test from 'node:test';
import assert from 'node:assert/strict';
import { bindTurn } from './index.ts';

const copy = value => JSON.parse(JSON.stringify(value));
const target = { profile: 'synthetic-a', id: 'task', revision: 'r1' };
const review = { kind: 'review', proposal: {
  operation: 'op1', subject: 'physics', target, diff: 'rename A to B', expiresAt: 90,
} };
const answer = { kind: 'answer', claims: [{ statement: 'අ', documentIndices: [0] }] };
function fixture() {
  const current = {
    scope: { profile: target.profile, workspaceRevision: 'w1', epoch: 1, turn: 't1',
      expiresAt: 100, transport: 'local', retention: 'normal' },
    prompt: 'Which letter?', language: 'en', mode: 'source',
    selection: {
      documents: [{ ...target, id: 'book', pageIndex: 3, printedLabel: '3', extraction: 'v1',
        start: 1, end: 4, origin: 'pin' }],
      preferences: [{ ...target, id: 'pref', field: 'feedback' }],
      live: [{ ...target, subject: 'physics' }],
    },
  };
  const controller = new AbortController();
  const host = { current: () => current, now: () => 1, signal: controller.signal, page: () => 'xඅ' };
  return { current, host, controller, bind: () => bindTurn(copy(current), host) };
}

test('detached immutable request and all wire decisions round trip', () => {
  const { current, bind } = fixture();
  const session = bind();
  assert.deepEqual(session.turn, current);
  assert.throws(() => { session.turn.selection.live[0].id = 'other'; });
  for (const value of [answer, review, { kind: 'hold', error: { code: 'missing', detail: 'mass' } }]) {
    assert.deepEqual(session.parseDecision(copy(value)), value);
  }
});

test('reject widening, unknown keys and incomplete or foreign references', () => {
  const { current, host, bind } = fixture();
  for (const patch of [{ transport: 'reviewed-remote' }, { grant: true }, { profile: 'other' }]) {
    assert.throws(() => bindTurn({ ...current, scope: { ...current.scope, ...patch } }, host));
  }
  for (const rows of Object.values(current.selection)) {
    const original = rows[0];
    rows[0] = { ...original, profile: 'other' };
    assert.throws(bind);
    rows[0] = { ...original };
    delete rows[0].revision;
    assert.throws(bind);
    rows[0] = original;
  }
});

test('reject empty, out of bounds, fractional and split UTF-8 ranges', () => {
  for (const [start, end] of [[1,1],[4,1],[-1,4],[1,5],[0.5,4],[2,4],[0,3]]) {
    const { current, bind } = fixture();
    Object.assign(current.selection.documents[0], { start, end });
    assert.throws(bind);
  }
});

test('no model grant, foreign target, uncited answer or temporary edit', () => {
  const { bind, current } = fixture();
  const { parseDecision } = bind();
  for (const value of [{ kind: 'approve' }, { ...review, approved: true },
    { ...review, proposal: { ...review.proposal, subject: 'chemistry' } },
    { ...review, proposal: { ...review.proposal, expiresAt: 1 } },
    ...[[], [1]].map(documentIndices => ({ ...answer, claims: [{ statement: 'x', documentIndices }] }))]) {
    assert.throws(() => parseDecision(value));
  }
  current.scope.retention = 'temporary';
  assert.throws(() => bind().parseDecision(review));
});

test('approval is identity-bound, single-use and expiring', () => {
  const { bind, host } = fixture();
  const { approve, consume } = bind();
  const draft = copy(review.proposal);
  const token = approve(draft, 50);
  draft.diff = 'replace';
  assert.throws(() => consume(copy(token)));
  assert.throws(() => bind().consume(token));
  assert.deepEqual(consume(token), review.proposal);
  assert.throws(() => consume(token));
  const expired = approve(draft, 50);
  host.now = () => 50;
  assert.throws(() => consume(expired));
  assert.throws(() => approve(draft, 50));
});

test('revalidate at result and use', () => {
  for (const change of [
    f => f.controller.abort(), f => f.current.scope.epoch++, f => { f.host.now = () => 100; },
    f => { f.current.scope.profile = 'other'; }, f => f.current.selection.live.pop(),
    f => { f.current.scope.workspaceRevision = 'w2'; },
  ]) {
    const f = fixture();
    const session = f.bind();
    const token = session.approve(review.proposal, 50);
    change(f);
    assert.throws(() => session.consume(token));
    assert.throws(() => session.parseDecision(answer));
  }
});
