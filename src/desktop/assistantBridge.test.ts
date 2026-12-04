import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopAssistantBridge, type HistoryDocument } from './assistantBridge';
import { createEmptyCompanionThread } from '../assistant/companion';
import { snapshotWriter } from './storage';

test('desktop assistant remount reads queued history and usage instead of startup data', async () => {
  const original = { id: 'old', title: 'Old chat', messages: [] };
  let writerReached!: () => void;
  const reachedHistory = new Promise<void>(resolve => { writerReached = resolve; });
  let finishHistory!: () => void;
  let finishUsage!: () => void;
  const bridge = desktopAssistantBridge(
    { conversations: [original] },
    { records: [] },
    () => new Promise(resolve => { finishHistory = resolve; writerReached(); }),
    () => new Promise(resolve => { finishUsage = resolve; }),
  );
  const companion = createEmptyCompanionThread();
  const renamed = { ...original, id: 'new', title: 'New chat' };
  const records = [{ id: 'usage' }] as Parameters<typeof bridge.usage.save>[0];
  const savingHistory = bridge.history.save([renamed], companion);
  const savingUsage = bridge.usage.save(records);

  assert.deepEqual(bridge.history.getRemountHistory?.().conversations, [renamed]);
  assert.equal(bridge.history.getRemountHistory?.().companion, companion);
  assert.deepEqual(bridge.history.conversations, [original], 'durable getters still reflect the last ACK');
  assert.equal(bridge.usage.records, records);

  await reachedHistory;
  assert.deepEqual(bridge.history.getRemountHistory?.().conversations, [renamed]);
  finishHistory();
  finishUsage();
  await Promise.all([savingHistory, savingUsage]);
  assert.deepEqual(bridge.history.conversations, [renamed]);
});

test('desktop assistant bridge preserves per-conversation scopeClearBoundary and inline clear markers', async () => {
  type TestChat = {
    id: string;
    title: string;
    scopeClearBoundary?: { afterMessageId: string | null; clearedAt: number };
    messages: { id: string; role: 'user' | 'assistant'; text: string; scopeClearBoundary?: boolean }[];
  };
  const clearedChat: TestChat = {
    id: 'chat-cleared',
    title: 'Cleared chat',
    scopeClearBoundary: { afterMessageId: 'm2', clearedAt: 1700000000000 },
    messages: [
      { id: 'm1', role: 'user', text: 'Clear the subject context', scopeClearBoundary: true },
      { id: 'm2', role: 'assistant', text: 'Conversation scope cleared.', scopeClearBoundary: true },
    ],
  };
  const scopedChat: TestChat = {
    id: 'chat-scoped',
    title: 'Scoped chat',
    messages: [{ id: 'm3', role: 'user', text: '/tasks @සංයුක්ත ගණිතය' }],
  };
  let persisted: unknown;
  const bridge = desktopAssistantBridge(
    { conversations: [scopedChat] },
    { records: [] },
    async (data) => { persisted = data; },
    async () => {},
  );

  await bridge.history.save([clearedChat, scopedChat], createEmptyCompanionThread());

  const savedConversations = bridge.history.conversations as TestChat[];
  assert.deepEqual(savedConversations, [clearedChat, scopedChat]);
  assert.deepEqual((persisted as { conversations: unknown[] }).conversations, [clearedChat, scopedChat]);
  assert.deepEqual(savedConversations[0].scopeClearBoundary, {
    afterMessageId: 'm2',
    clearedAt: 1700000000000,
  });
  assert.equal(savedConversations[1].scopeClearBoundary, undefined);
});


test('a rejected ordinary history save remains in the remount only and cannot be published through the exact lane', async () => {
  const old: HistoryDocument = { conversations: [{ id: 'old', title: 'Initial', messages: [] }] };
  const desired = [{ id: 'old', title: 'Latest local edit', messages: [] }];
  const fresh = [{ ...desired[0], title: 'Edited again since remount' }];
  let disk = { revision: 1, data: old };
  let reject = true;
  const writer = snapshotWriter<HistoryDocument>('assistant_history', 1, {
    async load() { return disk; },
    async save(_, revision, data) {
      assert.equal(revision, disk.revision);
      if (reject) throw Error('Fixture rejects ordinary write');
      disk = {revision: revision + 1, data};
      return disk.revision;
    },
  });
  const { history } = desktopAssistantBridge(old, { records: [] }, writer.save, async () => {});
  assert.equal(history.attachRemountAccount?.('owner-a'), true);
  assert.equal(history.attachRemountAccount?.('owner-b'), false);
  await assert.rejects(history.save(desired), /rejects ordinary write/u);
  assert.equal(history.hasUnsavedOrdinaryHistory?.(), true);
  assert.deepEqual(history.getRemountHistory?.().conversations, desired);
  assert.deepEqual(history.conversations, old.conversations);
  await assert.rejects(history.savePdfNoteState!(state => state), /pending/u);
  assert.deepEqual(disk, { revision: 1, data: old });
  reject = false;
  await history.save(fresh);
  assert.equal(history.hasUnsavedOrdinaryHistory?.(), false);
  assert.deepEqual(history.conversations, fresh);
  assert.deepEqual(disk.data.conversations, fresh);
  assert.equal(disk.revision, 2);
});


test('independent Companion ACK invalidates a stale view and prevents its direct writes', async () => {
  const stableChat = { id: 'ordinary', title: 'Ordinary chat', messages: [] };
  const initialCompanion = createEmptyCompanionThread();
  const fresh = { ...initialCompanion, updatedAt: 100 };
  const stale = { ...initialCompanion, updatedAt: 200 };
  let release!: () => void;
  let signalStarted!: () => void;
  const started = new Promise<void>(resolve => { signalStarted = resolve; });
  const writes: HistoryDocument[] = [];
  const { history } = desktopAssistantBridge(
    { conversations: [stableChat], companion: initialCompanion }, { records: [] },
    async (data) => {
      writes.push(data);
      if (writes.length === 1) await new Promise<void>(resolve => { release = resolve; signalStarted(); });
    }, async () => {},
  );
  const epoch = history.getCompanionSaveEpoch?.();
  const saving = history.saveCompanion!(fresh, epoch);
  await started;
  assert.equal(history.getCompanionSaveGate?.(epoch), 'saving');
  await assert.rejects(history.saveCompanion!(stale, epoch), /history changed/u);
  const ordinary = history.save([{ ...stableChat, title: 'Renamed while awaiting Companion ACK' }], stale, epoch);
  release();
  await saving;
  await ordinary;
  assert.equal(history.getCompanionSaveGate?.(epoch), 'stale');
  await assert.rejects(history.saveCompanion!(stale, epoch), /history changed/u);
  assert.deepEqual(writes.map(doc => doc.companion), [fresh, fresh]);
  assert.equal(history.getRemountHistory?.().companion, fresh);
  assert.equal(history.getCompanionSaveGate?.(history.getCompanionSaveEpoch?.()), 'current');
});
