import assert from 'node:assert/strict';
import test from 'node:test';
import { Coordinator, type Boundary, type Journal } from '../../src/companion/coordinator';
import { capabilities, type Request } from '../../src/companion/protocol';
import { categories, index } from '../../src/companion/reconciliation';
import { Session } from '../../src/companion/session';

type Action = Request extends infer Message
  ? Message extends Request
    ? Omit<Message, 'v' | 'requestId' | 'phone' | 'pc' | 'session' | 'seq' | 'phoneRev' | 'baseline'>
    : never
  : never;

const headers = {
  v: 2,
  pc: 'windows-workspace',
  phone: 'android-workspace',
  phoneRev: 9,
  baseline: null,
} as const;
const hello = { ...headers, action: 'hello', capabilities, requestId: 'hello', session: null, seq: 0 } as const;
const peer = 'synthetic-pair';
const tx = 'committed-transaction';
const task = { id: 'study', title: 'සිංහල' };
const raw = (tasks: typeof task[] = []) => JSON.stringify({
  ...Object.fromEntries(categories.map((key) => [key, []])),
  tasks,
  reviews: {},
  removedOccurrences: [],
});

function fixture(state: Journal['state'] = {}) {
  const journal: Journal = { pc: headers.pc, revision: 4, pcRev: 4, epoch: 0, serial: 0, changes: [], state };
  let saved = state.committed?.raw ?? raw();
  let writes = 0;
  let backups = 0;
  const io: Boundary = {
    changed: () => false,
    assertActive() {},
    async read() {
      return { journal: structuredClone(journal), raw: saved };
    },
    async persist(state, content) {
      journal.state = structuredClone(state);
      journal.serial++;
      if (content !== undefined) {
        saved = content;
        journal.pcRev = ++journal.revision;
        writes++;
      }
    },
    async backup() {
      backups++;
    },
  };
  return {
    journal,
    io,
    get writes() { return writes; },
    get backups() { return backups; },
    get saved() { return index(saved); },
  };
}

function connection(f: ReturnType<typeof fixture>) {
  const coordinator = new Coordinator(structuredClone(f.journal));
  const session = new Session(peer, headers.pc, hello, 0);
  let seq = 0;
  const packet = (action: Action): Request => {
    seq++;
    return { ...headers, requestId: `request-${seq}`, session: session.id, seq, ...action };
  };
  const send = (q: Request, from = peer) => session.exchange(from, q, async (request) => ({
    result: await coordinator.handle(request, f.io),
    pcRev: f.journal.pcRev,
    baseline: f.journal.state.baseline ?? null,
  }), () => 0);
  return { packet, send };
}

test('an approval from another pairing cannot prepare or persist the approved records', async () => {
  const f = fixture();
  const c = connection(f);
  assert.equal((await c.send(hello)).action, 'snapshot');
  const review = await c.send(c.packet({ action: 'snapshot', raw: raw([task]), deleted: [] }));
  assert.equal(review.action, 'review');
  const approval = c.packet({
    action: 'decide', planId: review.plan.id, pcRev: review.pcRev, choices: { 'tasks/study': 'phone' },
  });
  const before = structuredClone(f.journal);
  await assert.rejects(c.send(approval, 'unrelated-confirmed-pair'), /session|reconnect/i);
  assert.deepEqual(f.journal, before);
  assert.equal(f.backups, 0);
  assert.equal(f.writes, 0);
  assert.deepEqual(f.saved, {});
});

test('a retried approval and ready packet reuse the transaction and commit content once', async () => {
  const f = fixture();
  const c = connection(f);
  assert.equal((await c.send(hello)).action, 'snapshot');
  const review = await c.send(c.packet({ action: 'snapshot', raw: raw([task]), deleted: [] }));
  assert.equal(review.action, 'review');
  const approval = c.packet({
    action: 'decide', planId: review.plan.id, pcRev: review.pcRev, choices: { 'tasks/study': 'phone' },
  });
  const prepared = await c.send(approval);
  assert.equal(prepared.action, 'prepare');
  assert.deepEqual(await c.send(structuredClone(approval)), prepared);
  assert.equal(f.backups, 1);
  assert.equal(f.writes, 0);
  const ready = c.packet({ action: 'ready', tx: prepared.tx });
  const committed = await c.send(ready);
  assert.equal(committed.action, 'commit');
  assert.deepEqual(await c.send(structuredClone(ready)), committed);
  assert.equal(f.writes, 1);
  assert.deepEqual(f.saved, { 'tasks/study': task });
  assert.equal(f.journal.state.baseline, undefined);
  await assert.rejects(c.send(approval), /out of order|session|reconnect/i);
  assert.equal(f.writes, 1);
});

test('an approval for another plan or revision leaves the two saved copies intact', async () => {
  for (const invalid of [{ planId: 'previous-plan' }, { pcRev: 3 }, { phoneRev: 8 }]) {
    const f = fixture();
    const c = connection(f);
    assert.equal((await c.send(hello)).action, 'snapshot');
    const review = await c.send(c.packet({ action: 'snapshot', raw: raw([task]), deleted: [] }));
    assert.equal(review.action, 'review');
    const approval = c.packet({
      action: 'decide', planId: review.plan.id, pcRev: review.pcRev, choices: { 'tasks/study': 'phone' },
    });
    const before = structuredClone(f.journal);
    const reply = await c.send({ ...approval, ...invalid }).catch(() => undefined);
    assert.notEqual(reply?.action, 'prepare');
    assert.deepEqual(f.journal, before);
    assert.equal(f.backups, 0);
    assert.equal(f.writes, 0);
    assert.deepEqual(f.saved, {});
    assert.deepEqual(review.plan.rows[0].phone, task);
  }
});

test('a matching receipt token cannot acknowledge before the phone revision advances', async () => {
  const state: Journal['state'] = {
    phone: headers.phone,
    baseline: 'previous',
    committed: { tx, raw: raw([task]), phoneRev: headers.phoneRev, ancestor: index(raw([task])), pending: [] },
  };
  const storedAck: Request = { ...headers, action: 'ack', requestId: 'ack', session: 'session', seq: 1, tx, baseline: tx };
  const resumedAck = { ...hello, receipt: tx, baseline: tx };
  for (const packet of [storedAck, resumedAck]) {
    const f = fixture(structuredClone(state));
    const before = structuredClone(f.journal);
    const coordinator = new Coordinator(structuredClone(f.journal));
    const reply = await coordinator.handle(packet, f.io).catch(() => undefined);
    assert.notEqual(reply?.action, 'live');
    assert.deepEqual(f.journal, before);
    assert.equal(f.writes, 0);

    const recreated = new Coordinator(structuredClone(f.journal));
    await recreated.handle({ ...packet, phoneRev: headers.phoneRev + 1 }, f.io);
    assert.equal(f.journal.state.baseline, tx);
    assert.equal(f.journal.state.committed, undefined);
    assert.equal(f.writes, 0);
  }
});
