import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  createPdfStudyNoteGrantReference, withPdfStudyNoteAttemptLease,
  type PdfStudyNoteCheckedSelection, type PdfStudyNoteConfirmedSend, type PdfStudyNoteGrantReferenceLimits,
  type PdfStudyNoteRunBinding,
} from './pdfStudyNoteGrantReference.ts';

const scope = { accountId: 'account-a', sessionId: 'session-a', runId: 'run-a' };
const scopeOtherRun = { ...scope, runId: 'run-b' };
const scopeOtherSession = { ...scope, sessionId: 'session-b', runId: 'run-c' };
const scopeOtherAccount = { ...scope, accountId: 'account-b' };
const batch = { batchId: '947724bd-5c76-4bb3-975f-99eddf7e887e', digest: 'a'.repeat(64), requestBytes: 23 };
const otherBatch = { batchId: '7fadbe75-6e42-48b6-87fc-58641a30c94c', digest: 'b'.repeat(64), requestBytes: 40 };
const selected = { revision: 'c'.repeat(64), batches: [batch, otherBatch] };
const newSignal = () => new AbortController().signal;

function harness(t: TestContext, limits?: Partial<PdfStudyNoteGrantReferenceLimits>, now?: () => number) {
  const store = createPdfStudyNoteGrantReference({ limits, now });
  t.after(() => store.dispose());
  const register = (binding: PdfStudyNoteRunBinding = scope, selection: PdfStudyNoteCheckedSelection = selected) => {
    const selectionDigest = store.registerCheckedSelection(binding, selection);
    assert.ok(selectionDigest);
    return selectionDigest;
  };
  const confirm = (selectionDigest: string, eventId = 'confirmed-send', binding: PdfStudyNoteRunBinding = scope) =>
    store.recordConfirmedSend({ kind: 'pdf_notes_send_confirmed', eventId, selectionDigest, binding });
  const open = (binding: PdfStudyNoteRunBinding = scope, selection: PdfStudyNoteCheckedSelection = selected) => {
    assert.equal(confirm(register(binding, selection), 'confirmed-send', binding), true);
    const grant = store.authorize(binding);
    assert.ok(grant);
    return grant;
  };
  return { store, register, confirm, open };
}

function attempt(meta = batch) { return { batchId: meta.batchId, requestBytes: meta.requestBytes }; }

test('only a trusted explicit send action for the exact account/session/run and checked digest issues a grant', t => {
  const { store, register, confirm } = harness(t);
  const current = register();
  assert.equal(store.authorize(scope), undefined);
  assert.equal(confirm(current, 'send', { ...scope, sessionId: 'other-session' }), false);
  assert.equal(confirm(current, 'send', { ...scope, accountId: 'other-account' }), false);
  assert.equal(confirm(current, 'send', scopeOtherRun), false);
  assert.equal(confirm('d'.repeat(64), 'send'), false);
  const untrusted = { kind: 'page_checked', eventId: 'send', selectionDigest: current, binding: scope };
  assert.equal(store.recordConfirmedSend(untrusted as PdfStudyNoteConfirmedSend), false);
  assert.equal(confirm(current, 'send'), true);
  assert.equal(confirm(current, 'send'), false);
  const grant = store.authorize(scope)!;
  assert.ok(grant.isCurrent());
  assert.equal(grant.getAuthorizedBatchDigest(batch.batchId), batch.digest);
  assert.equal(grant.getAuthorizedBatchDigest('f'.repeat(32)), undefined);
  assert.equal(store.authorize({ ...scope, sessionId: 'a different session' /* invalid handle */ }), undefined);
  assert.equal(store.authorize({ ...scope, accountId: 'different' }), undefined);
});

test('same manifest in different batch order is idempotent; a changed manifest or empty selection revokes existing approvals', t => {
  const { store, register, confirm } = harness(t);
  const digest = register();
  assert.equal(confirm(digest, 'initial'), true);
  const first = store.authorize(scope)!;
  assert.equal(register(scope, { ...selected, batches: [...selected.batches].reverse() }), digest);
  assert.ok(first.isCurrent());
  const current = register(scope, { ...selected, batches: [batch] });
  assert.notEqual(current, digest);
  assert.equal(first.signal.aborted, true);
  assert.equal(first.getAuthorizedBatchDigest(batch.batchId), undefined);
  assert.equal(first.reserveProviderAttempt(attempt(), newSignal()), undefined);
  assert.equal(store.authorize(scope), undefined);
  assert.equal(confirm(digest, 'stale'), false);
  assert.equal(confirm(current, 'new'), true);
  const second = store.authorize(scope)!;
  assert.equal(second.reserveProviderAttempt(attempt(otherBatch), newSignal()), undefined);
  assert.equal(store.registerCheckedSelection(scope, { ...selected, batches: [] }), undefined);
  assert.equal(second.signal.aborted, true);
  assert.equal(store.authorize(scope), undefined);
});

test('a delayed never-used confirmation cannot return after the exact same pages are reselected', t => {
  const { store, register, confirm } = harness(t);
  const initial = register();
  register(scope, { ...selected, batches: [otherBatch] });
  const returned = register();
  assert.notEqual(returned, initial);
  assert.equal(confirm(initial, 'delayed-old-view'), false);
  assert.equal(store.authorize(scope), undefined);
  assert.equal(confirm(returned, 'fresh-view'), true);
  assert.ok(store.authorize(scope)?.isCurrent());
});

test('approvals expire autonomously and a repeated send event cannot renew them', { timeout: 3_000 }, async t => {
  const { store, register, confirm } = harness(t, { grantTtlMs: 25 });
  const digest = register();
  assert.equal(confirm(digest, 'send-once'), true);
  const grant = store.authorize(scope)!;
  const expected = new Promise<void>(resolve => grant.signal.addEventListener('abort', () => resolve(), { once: true }));
  const watchdogId = setTimeout(() => {}, 2_000);
  t.after(() => clearTimeout(watchdogId));
  await expected;
  assert.equal(grant.isCurrent(), false);
  assert.equal(store.authorize(scope), undefined);
  assert.equal(confirm(digest, 'send-once'), false);
  assert.equal(confirm(digest, 'send-again'), true);
  assert.ok(store.authorize(scope)?.isCurrent());
});

test('manifest copies only digest metadata, rejects candidate payload/credential fields, and binds exact serialized bytes', t => {
  const { store, register, confirm } = harness(t);
  assert.equal(store.registerCheckedSelection({ ...scope, credentials: 'hidden' } as PdfStudyNoteRunBinding, selected), undefined);
  assert.equal(store.registerCheckedSelection(scope, { ...selected, text: 'private PDF content' } as PdfStudyNoteCheckedSelection), undefined);
  const withPayload = { ...selected, batches: [{ ...batch, text: 'private' }] };
  assert.equal(store.registerCheckedSelection(scope, withPayload), undefined);
  const input = { revision: 'c'.repeat(64), batches: [{ ...batch }] };
  const binding = register(scope, input);
  input.batches[0].digest = 'b'.repeat(64);
  input.batches[0].requestBytes = 1;
  assert.equal(confirm(binding), true);
  const grant = store.authorize(scope)!;
  assert.equal(grant.getAuthorizedBatchDigest(batch.batchId), batch.digest);
  const extra = { ...attempt(), authorization: 'should not be retained' };
  assert.equal(grant.reserveProviderAttempt(extra, newSignal()), undefined);
  assert.equal(grant.reserveProviderAttempt({ ...attempt(), requestBytes: 1 }, newSignal()), undefined);
  assert.equal(grant.reserveProviderAttempt({ ...attempt(), requestBytes: 2 ** 31 }, newSignal()), undefined);
  assert.ok(grant.reserveProviderAttempt(attempt(), newSignal()));
});

test('calls and bytes are charged once upon attempted dispatch; abort does not refund or free an unreleased slot', t => {
  const { open } = harness(t, { maxBatchAttempts: 2, maxRunConcurrent: 1, maxRunBytes: 46 });
  const grant = open();
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(grant.reserveProviderAttempt(attempt(), stopped.signal), undefined);
  const live = new AbortController();
  const lease = grant.reserveProviderAttempt(attempt(), live.signal)!;
  assert.ok(lease);
  live.abort();
  assert.equal(lease.signal.aborted, true);
  assert.equal(grant.reserveProviderAttempt(attempt(), newSignal()), undefined);
  lease.abandon();
  lease.abandon();
  assert.equal(grant.reserveProviderAttempt(attempt(otherBatch), newSignal()), undefined); // charged 23 remains
  const second = grant.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(second);
  second.abandon();
  assert.equal(grant.reserveProviderAttempt(attempt(), newSignal()), undefined);
});

test('concurrency caps apply independently to each batch, shared run, and shared account', async t => {
  const { open } = harness(t, { maxBatchConcurrent: 1, maxRunConcurrent: 2, maxAccountConcurrent: 2 });
  const first = open();
  const another = open(scopeOtherRun);
  const separate = open(scopeOtherAccount);
  const slots = await Promise.all(Array.from({ length: 16 }, async () => first.reserveProviderAttempt(attempt(), newSignal())));
  assert.equal(slots.filter(Boolean).length, 1);
  const second = first.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(second);
  assert.equal(another.reserveProviderAttempt(attempt(), newSignal()), undefined);
  const otherAccount = separate.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(otherAccount);
  slots.find(Boolean)?.abandon();
  const anotherLease = another.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(anotherLease);
  second.abandon();
  otherAccount.abandon();
  anotherLease.abandon();
});

test('a revoked run generation keeps its concurrency charge until actual provider settlement', t => {
  const { open, register, confirm, store } = harness(t, { maxRunConcurrent: 1, maxAccountConcurrent: 4 });
  const original = open();
  const warm = original.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(warm);
  assert.equal(original.reserveProviderAttempt(attempt(otherBatch), newSignal()), undefined);
  const changed = register(scope, { ...selected, revision: 'd'.repeat(64) });
  assert.ok(warm.signal.aborted);
  assert.equal(confirm(changed, 'new-generation'), true);
  const next = store.authorize(scope)!;
  assert.equal(next.reserveProviderAttempt(attempt(otherBatch), newSignal()), undefined);
  const separateRun = open(scopeOtherRun).reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(separateRun);
  warm.abandon();
  const fresh = next.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(fresh);
  fresh.abandon();
  separateRun.abandon();
});

test('fixed account windows limit attempts and bytes across runs but never reset outstanding concurrency', t => {
  let now = 400;
  const { open } = harness(t, {
    accountWindowMs: 10, grantTtlMs: 200, maxAccountAttempts: 2, maxAccountBytes: 80, maxAccountConcurrent: 1,
  }, () => now);
  const first = open();
  const second = open(scopeOtherRun);
  const third = open(scopeOtherSession);
  const slot = first.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(slot);
  now += 11;
  assert.equal(second.reserveProviderAttempt(attempt(), newSignal()), undefined);
  slot.abandon();
  const a = second.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(a); a.abandon();
  const b = third.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(b); b.abandon();
  assert.equal(first.reserveProviderAttempt(attempt(), newSignal()), undefined); // call ceiling
  now += 11;
  const c = third.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(c); c.abandon();
  const d = first.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(d); d.abandon();
  assert.equal(second.reserveProviderAttempt(attempt(), newSignal()), undefined);
});

test('account byte budget can deny before the independent account-call limit', t => {
  const { open } = harness(t, { maxAccountAttempts: 5, maxAccountBytes: 62 });
  const a = open();
  const b = open(scopeOtherRun);
  const slot = a.reserveProviderAttempt(attempt(otherBatch), newSignal())!;
  assert.ok(slot); slot.abandon();
  assert.equal(b.reserveProviderAttempt(attempt(), newSignal()), undefined); // 40 + 23 > 62 despite 4 calls left
});

test('batch and run budgets do not reset under grant renewal, scope revocation, or changed pages', t => {
  const { store, open, register, confirm } = harness(t, { maxBatchAttempts: 1, maxRunAttempts: 2 });
  const first = open();
  first.reserveProviderAttempt(attempt(), newSignal())!.abandon();
  const refresh = register(scope, { ...selected, revision: 'd'.repeat(64) });
  assert.equal(confirm(refresh, 'fresh-visible-send'), true);
  const fresh = store.authorize(scope)!;
  assert.equal(fresh.reserveProviderAttempt(attempt(), newSignal()), undefined);
  fresh.reserveProviderAttempt(attempt(otherBatch), newSignal())!.abandon();

  const distinctBatch = { ...batch, batchId: '2865c7b5-bce1-4f99-883b-6d07fc276495' };
  assert.equal(confirm(register(scope, { ...selected, revision: 'e'.repeat(64), batches: [distinctBatch] }), 'third-visible-send'), true);
  assert.equal(store.authorize(scope)!.reserveProviderAttempt(attempt(distinctBatch), newSignal()), undefined);
  store.revokeRun(scope);
  assert.equal(store.registerCheckedSelection(scope, selected), undefined);
});

test('sign-out revokes only the matching session, including its active attempt and future runs', t => {
  const { open, store } = harness(t);
  const first = open();
  const second = open(scopeOtherSession);
  const third = open(scopeOtherAccount);
  const active = first.reserveProviderAttempt(attempt(), newSignal())!;
  store.revokeSession(scope.accountId, scope.sessionId);
  assert.equal(active.signal.aborted, true);
  assert.equal(store.authorize(scope), undefined);
  assert.equal(store.registerCheckedSelection(scopeOtherRun, selected), undefined);
  assert.ok(second.isCurrent());
  assert.ok(third.isCurrent());
  active.abandon();
});

test('capacity closes new registrations without reclaiming tombstones or disabling existing grants', t => {
  const { open, store } = harness(t, { maxTrackedAccounts: 1, maxTrackedRuns: 2, maxTrackedRunsPerAccount: 2 });
  const grant = open();
  assert.equal(store.registerCheckedSelection(scopeOtherAccount, selected), undefined);
  open(scopeOtherRun);
  store.revokeRun(scopeOtherRun);
  assert.equal(store.registerCheckedSelection(scopeOtherSession, selected), undefined);
  assert.ok(grant.isCurrent());
  store.dispose();
  assert.equal(grant.signal.aborted, true);
  assert.equal(store.registerCheckedSelection(scope, selected), undefined);
});

test('lease wrapper releases on true settlement, including rejects and pre-dispatch abort, but not on HTTP abort alone', async t => {
  const { open } = harness(t, { maxRunConcurrent: 1, maxBatchAttempts: 5, maxRunAttempts: 5 });
  const grant = open();
  const controller = new AbortController();
  const first = grant.reserveProviderAttempt(attempt(), controller.signal)!;
  let finish!: () => void;
  const pending = assert.rejects(withPdfStudyNoteAttemptLease(first, async signal => {
    assert.strictEqual(signal, first.signal);
    return new Promise<void>(resolve => { finish = resolve; });
  }), { name: 'AbortError' });
  controller.abort();
  assert.equal(grant.reserveProviderAttempt(attempt(), newSignal()), undefined);
  finish();
  await pending;

  const second = grant.reserveProviderAttempt(attempt(), newSignal())!;
  await assert.rejects(withPdfStudyNoteAttemptLease(second, async () => { throw new Error('synthetic'); }), /synthetic/u);

  const stopped = new AbortController();
  const third = grant.reserveProviderAttempt(attempt(), stopped.signal)!;
  stopped.abort();
  let dispatched = false;
  await assert.rejects(withPdfStudyNoteAttemptLease(third, async () => { dispatched = true; }), { name: 'AbortError' });
  assert.equal(dispatched, false);
  const available = grant.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(available);
  available.abandon();
});

test('a lease cannot dispatch twice, including concurrent callers or reuse after release', async t => {
  const { open } = harness(t, { maxRunConcurrent: 1 });
  const grant = open();
  const lease = grant.reserveProviderAttempt(attempt(), newSignal())!;
  let dispatched = 0;
  let settle!: () => void;
  const running = withPdfStudyNoteAttemptLease(lease, async () => {
    dispatched++;
    return new Promise<void>(resolve => { settle = resolve; });
  });
  await assert.rejects(withPdfStudyNoteAttemptLease(lease, async () => { dispatched++; }), /no longer dispatchable/u);
  lease.abandon();
  assert.equal(grant.reserveProviderAttempt(attempt(), newSignal()), undefined);
  settle();
  await running;
  await assert.rejects(withPdfStudyNoteAttemptLease(lease, async () => { dispatched++; }), /no longer dispatchable/u);
  assert.equal(dispatched, 1);

  const abandoned = grant.reserveProviderAttempt(attempt(), newSignal())!;
  abandoned.abandon();
  abandoned.abandon();
  await assert.rejects(withPdfStudyNoteAttemptLease(abandoned, async () => { dispatched++; }), /no longer dispatchable/u);
  assert.equal(dispatched, 1);
});

test('a reserved lease cannot dispatch after its real deadline even before the expiry timer has run', async t => {
  let now = 0;
  const { open } = harness(t, { grantTtlMs: 20 }, () => now);
  const grant = open();
  const lease = grant.reserveProviderAttempt(attempt(), newSignal())!;
  assert.ok(lease);
  now = 20;
  let dispatched = false;
  await assert.rejects(withPdfStudyNoteAttemptLease(lease, async () => { dispatched = true; }), { name: 'AbortError' });
  assert.equal(dispatched, false);
  assert.ok(lease.signal.aborted);
});
