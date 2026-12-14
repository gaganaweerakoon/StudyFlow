import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Accounts, type AccountPort, type TrustStore } from './identity';
import { DeviceLifecycle, type DeviceActions, type RemovalPort, type RemovalScope } from './deviceLifecycle';

const owner = { project: 'test-project', uid: 'A', workspace: 'workspace-A', device: 'test-pc', googleSub: 'subject-A' };
const teardown = { stopJobs: async () => {}, clearViews: async () => {}, flush: async () => {}, close: async () => {} };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function setup(actions: DeviceActions = {}) {
  const effects: string[] = [];
  let activeOwner = owner;
  const port: AccountPort = {
    verify: async () => activeOwner,
    enroll: async () => activeOwner,
    status: async () => ({
      deviceName: 'Test computer', mode: 'paired', pending: 1,
      peers: [
        { id: 'test-phone', name: 'Test phone', revoked: false },
        { id: 'test-tablet', name: 'Test tablet', revoked: true },
        { id: 'test-pc', name: 'Test computer', revoked: false },
      ],
    }),
    revoke: async (session, peer) => { effects.push('revoke ' + session.uid + ' ' + peer); },
  };
  const vault: TrustStore = {
    read: async () => null,
    remember: async () => {},
    forget: async () => {},
    disconnect: async (key, service) => { effects.push('disconnect ' + key + ' ' + service); },
  };
  const accounts = new Accounts(owner.project, vault, port);
  const session = await accounts.login();
  const lifecycle = new DeviceLifecycle(accounts, session, actions);
  return {
    lifecycle, effects, accounts, session, port,
    switchAccount: async () => {
      await accounts.signOut(session, teardown);
      activeOwner = { ...owner, uid: 'B', workspace: 'workspace-B', googleSub: 'subject-B' };
      return accounts.login();
    },
  };
}

test('loads pending edits and allows only an active peer to be explicitly revoked', async () => {
  const { lifecycle, effects } = await setup();
  assert.equal((await lifecycle.load()).status.pending, 1);
  await assert.rejects(lifecycle.prepare({ kind: 'revoke', peerId: 'test-pc' }), /unavailable/);
  await assert.rejects(lifecycle.prepare({ kind: 'revoke', peerId: 'test-tablet' }), /unavailable/);
  const canceled = await lifecycle.prepare({ kind: 'revoke', peerId: 'test-phone' });
  lifecycle.cancel(canceled);
  await assert.rejects(lifecycle.confirm(canceled), /Review/);
  assert.deepEqual(effects, []);
  const review = await lifecycle.prepare({ kind: 'revoke', peerId: 'test-phone' });
  await assert.rejects(lifecycle.confirm({ ...review }), /Review/);
  await lifecycle.confirm(review);
  await assert.rejects(lifecycle.confirm(review), /Review/);
  assert.deepEqual(effects, ['revoke A test-phone']);
});

test('rejects stale device details and confirmations after switching accounts', async () => {
  const { lifecycle, switchAccount, port, effects } = await setup();
  const review = await lifecycle.prepare({ kind: 'revoke', peerId: 'test-phone' });
  const before = await lifecycle.load();
  const reply = deferred<typeof before.status>();
  port.status = () => reply.promise;
  const pending = lifecycle.load();
  assert.equal((await switchAccount()).uid, 'B');
  reply.resolve(before.status);
  await assert.rejects(pending, /Session expired/);
  await assert.rejects(lifecycle.confirm(review), /Session expired/);
  assert.deepEqual(effects, []);
});

test('reauthentication accepts only current verified identity and rejects a delayed verification', async () => {
  const acceptance: string[] = [];
  const verification = deferred<typeof owner>();
  let proof = Promise.resolve({ ...owner, googleSub: 'another-subject' });
  const { lifecycle, switchAccount } = await setup({
    reauthentication: {
      verify: () => proof,
      accept: async (_session, result) => { acceptance.push(result.uid); },
    },
  });
  await assert.rejects(lifecycle.reauthenticate(), /account shown here/);
  proof = Promise.resolve(owner);
  await lifecycle.reauthenticate();
  proof = verification.promise;
  const pending = lifecycle.reauthenticate();
  await assert.rejects(lifecycle.reauthenticate(), /in progress/);
  await switchAccount();
  verification.resolve(owner);
  await assert.rejects(pending, /Session expired/);
  assert.deepEqual(acceptance, ['A']);
});

test('service disconnect pauses only the selected service and leaves its grant when jobs cannot stop', async () => {
  const stopped: string[] = [];
  let fail = true;
  const { lifecycle, effects } = await setup({
    serviceStatus: async () => ({ calendar: 'connected', drive: 'reauthenticate' }),
    stopServiceJobs: async (_session, service) => {
      stopped.push(service);
      if (fail) throw new Error('Could not stop jobs');
    },
  });
  assert.equal((await lifecycle.load()).services?.drive, 'reauthenticate');
  const blocked = await lifecycle.prepare({ kind: 'disconnect', service: 'calendar' });
  await assert.rejects(lifecycle.confirm(blocked), /stop jobs/);
  assert.deepEqual(effects, []);
  fail = false;
  const drive = await lifecycle.prepare({ kind: 'disconnect', service: 'drive' });
  await lifecycle.confirm(drive);
  assert.deepEqual(stopped, ['calendar', 'drive']);
  assert.deepEqual(effects, ['disconnect ["test-project","A","workspace-A"] drive']);
});

test('removal checks scoped recovery and routes local and account actions separately', async () => {
  const effects: string[] = [];
  let receipt = '';
  let localScope = { revision: '1', destination: 'This device', pending: 1, records: [{ category: 'Tasks', count: 2 }] };
  function adapter(destination: string, preview: () => RemovalScope): RemovalPort {
    return {
      preview: async () => preview(),
      checkpoint: async () => receipt,
      apply: async (_session, scope, checkpoint) => {
        effects.push([destination, scope.revision, scope.records[0].count, checkpoint].join(' '));
      },
    };
  }
  const { lifecycle } = await setup({
    removeLocal: adapter('local', () => localScope),
    deleteAccount: adapter('account', () => ({ ...localScope, destination: 'Pilot account store' })),
  });
  const blocked = await lifecycle.prepare({ kind: 'remove-local' });
  await assert.rejects(lifecycle.confirm(blocked), /recovery copy/);
  assert.deepEqual(effects, []);
  localScope = { ...localScope, pending: -1 };
  await assert.rejects(lifecycle.prepare({ kind: 'remove-local' }), /data scope/);
  localScope = { ...localScope, pending: 1 };
  receipt = 'durable receipt';
  const local = await lifecycle.prepare({ kind: 'remove-local' });
  localScope.records[0].count = 3;
  await assert.rejects(lifecycle.confirm(local), /scope changed/);
  assert.deepEqual(effects, []);
  const latest = await lifecycle.prepare({kind:'remove-local'});
  await lifecycle.confirm(latest);
  await assert.rejects(lifecycle.confirm(local), /Review/);
  const account = await lifecycle.prepare({ kind: 'delete-account' });
  await lifecycle.confirm(account);
  assert.deepEqual(effects, ['local 1 3 durable receipt', 'account 1 3 durable receipt']);
});

test('switching accounts during recovery checkpoint creation prevents removal', async () => {
  const checkpoint = deferred<string>();
  let applied = false;
  const { lifecycle, switchAccount } = await setup({
    removeLocal: {
      preview: async () => ({ revision: '1', destination: 'This device', pending: 0, records: [] }),
      checkpoint: () => checkpoint.promise,
      apply: async () => { applied = true; },
    },
  });
  const review = await lifecycle.prepare({ kind: 'remove-local' });
  const pending = lifecycle.confirm(review);
  await switchAccount();
  checkpoint.resolve('durable receipt');
  await assert.rejects(pending, /Session expired/);
  assert.equal(applied, false);
});
