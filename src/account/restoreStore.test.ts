import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import type { WorkspaceSnapshot } from '../context/AppContext';
import { INITIAL_SUBJECTS } from '../data/mockData';
import { createV2, previewV2, restoreV2 } from '../portableStudyBackupV2';
import { createNativePortableRestoreStore, nativePortableRestoreDefaults } from './restoreStore';
import { Sessions } from './session';

const owner = { project: 'test-project', uid: 'account-a', workspace: 'original' };
const identity = { ...owner, googleSub: 'synthetic-a', device: 'device-a' };
const handle = 'verified-test-handle';
const timeZone = 'Asia/Colombo';
const createdAt = Date.parse('2028-02-29T00:00:00Z');
const nativeHash = '3'.repeat(64);
const source = () => {
  const snapshot = nativePortableRestoreDefaults();
  snapshot.subjects = [{ ...INITIAL_SUBJECTS[0], id: 'lesson-subject', name: 'චලිතය' }];
  snapshot.tasks = [{ id: 'task-a', title: 'Lesson', subjectId: 'lesson-subject', dueDate: '2028-02-29',
    dueLabel: 'Today', priority: 'medium', status: 'todo', estimatedMinutes: 30, description: '', subtasks: [] }];
  return snapshot;
};
const backup = () => createV2(source(), owner, { createdAt, timeZone, device: identity.device });

function fixture(freshDefaults?: () => unknown) {
  const sessions = new Sessions();
  const session = sessions.open(identity);
  const calls: string[] = [];
  const active = { snapshot: nativePortableRestoreDefaults(), revision: 7, snapshotHash: nativeHash };
  const stages = new Map<string, { snapshot: WorkspaceSnapshot; timeZone: string }>();
  const output = new Map<string, { snapshot: WorkspaceSnapshot; timeZone: string }>();
  const simulated = { alterReopen: false, editAtPublish: false };
  let writesFlushed = 0;

  const store = createNativePortableRestoreStore({
    session, handle, checkSession: active => sessions.check(active), freshDefaults,
    async flushOrdinary() { writesFlushed++; },
    async invoke(command, request) {
      assert.equal(request.handle, handle);
      assert.equal(Object.hasOwn(request, 'session'), false);
      assert.equal(Object.hasOwn(request, 'generation'), false);
      calls.push(command);
      switch (command) {
        case 'workspace_current': return structuredClone(active);
        case 'restore_stage':
          assert.deepEqual(Object.keys(request).sort(), ['handle', 'snapshot', 'timeZone']);
          stages.set('staged-one', JSON.parse(JSON.stringify(request)));
          return 'staged-one';
        case 'restore_reopen': {
          const stage = structuredClone(stages.get(String(request.stageId))!);
          if (simulated.alterReopen) stage.snapshot.tasks[0].dueDate = '2028-03-01';
          return stage;
        }
        case 'restore_publish':
          assert.equal(request.snapshotHash, nativeHash);
          assert.notEqual(request.snapshotHash, canonicalJsonSha256(active.snapshot));
          if (simulated.editAtPublish) active.revision++;
          if (request.revision !== active.revision) throw new Error('stale native revision');
          output.set('restored-one', stages.get(String(request.stageId))!);
          stages.delete(String(request.stageId));
          return { workspaceId: 'restored-one' };
        case 'restore_discard':
          stages.delete(String(request.stageId));
          return undefined;
        default: throw new Error('unexpected command');
      }
    },
  });
  return { active, calls, output, stages, store, session, sessions, simulated, flushes: () => writesFlushed };
}

test('desktop adapter verifies a complete native staged restore and publishes beside the active workspace', async () => {
  const model = fixture();
  const current = await model.store.current(owner);
  const review = previewV2(backup(), owner, current);
  assert.deepEqual(await restoreV2(review, owner, model.store), { workspaceId: 'restored-one' });
  assert.deepEqual(model.calls, [
    'workspace_current', 'workspace_current', 'restore_stage', 'restore_reopen', 'workspace_current', 'restore_publish',
  ]);
  assert.equal(model.flushes(), 3);
  assert.equal(model.output.get('restored-one')?.timeZone, timeZone);
  assert.deepEqual(model.output.get('restored-one')?.snapshot.tasks, source().tasks);
  assert.equal(model.output.get('restored-one')?.snapshot.subjects[0].name, 'චලිතය');
  assert.equal(model.active.revision, 7);
  assert.deepEqual(model.active.snapshot, nativePortableRestoreDefaults());
});

test('different accounts, stale revisions and an account switch are rejected before staging', async () => {
  const model = fixture();
  await assert.rejects(model.store.current({ ...owner, uid: 'account-b' }), /changed after/u);
  assert.equal(model.calls.length, 0);
  const stale = previewV2(backup(), owner, await model.store.current(owner));
  model.active.revision++;
  await assert.rejects(restoreV2(stale, owner, model.store), /changed after/u);
  const revoked = previewV2(backup(), owner, await model.store.current(owner));
  const idle = async () => {};
  await model.sessions.leave(model.session, { stopJobs: idle, clearViews: idle, flush: idle, close: idle });
  model.sessions.open(identity);
  await assert.rejects(restoreV2(revoked, owner, model.store), /changed after/u);
  assert.equal(model.calls.includes('restore_stage'), false);
  assert.equal(model.output.size, 0);
});

test('untrusted default grants, sessions and other local metadata never reach native staging', async () => {
  const model = fixture(() => {
    const snapshot = nativePortableRestoreDefaults();
    return { ...snapshot, preferences: { ...snapshot.preferences, injectedOAuthGrant: 'CANARY-token' } };
  });
  const review = previewV2(backup(), owner, await model.store.current(owner));
  await assert.rejects(restoreV2(review, owner, model.store), /unexpected settings/u);
  assert.equal(model.calls.includes('restore_stage'), false);
  const separate = fixture();
  await separate.store.current(owner);
  const snapshot = { ...nativePortableRestoreDefaults(), unknownReceipt: 'CANARY' };
  await assert.rejects(separate.store.stage({ snapshot, timeZone }), /fresh, separate workspace/u);
  assert.equal(separate.calls.includes('restore_stage'), false);
});

test('reopened drift and a failed native compare-and-swap discard only the candidate', async () => {
  const model = fixture();
  model.simulated.alterReopen = true;
  let review = previewV2(backup(), owner, await model.store.current(owner));
  await assert.rejects(restoreV2(review, owner, model.store), /did not match after reopening/u);
  assert.deepEqual(model.calls.slice(-2), ['restore_reopen', 'restore_discard']);
  assert.equal(model.stages.size, 0);
  model.simulated.alterReopen = false;
  model.simulated.editAtPublish = true;
  review = previewV2(backup(), owner, await model.store.current(owner));
  await assert.rejects(restoreV2(review, owner, model.store), /stale native revision/u);
  assert.deepEqual(model.calls.slice(-2), ['restore_publish', 'restore_discard']);
  assert.equal(model.stages.size, 0);
  assert.equal(model.output.size, 0);
  assert.deepEqual(model.active.snapshot, nativePortableRestoreDefaults());
});

test('native publication rejects the replacement mode', async () => {
  const model = fixture();
  const review = previewV2(backup(), owner, await model.store.current(owner));
  await assert.rejects(restoreV2(review, owner, model.store, 'replace'), /only publishes separate/u);
  assert.equal(model.calls.includes('restore_publish'), false);
  assert.equal(model.output.size, 0);
  assert.equal(model.stages.size, 0);
});

test('fresh revision zero presents a clean workspace but retains the native empty digest', async () => {
  const sessions = new Sessions();
  const session = sessions.open(identity);
  const store = createNativePortableRestoreStore({session,handle,checkSession:s=>sessions.check(s),
    flushOrdinary:async()=>{}, invoke:async()=>({revision:0,snapshot:{},snapshotHash:nativeHash})});
  const current = await store.current(owner);
  assert.deepEqual(current.snapshot, nativePortableRestoreDefaults());
  assert.equal(previewV2(backup(),owner,current).changes.added > 0,true);
});
