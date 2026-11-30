import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopAssistantBridge } from './assistantBridge';
import { createEmptyCompanionThread } from '../assistant/companion';

test('desktop assistant remount reads queued history and usage instead of startup data', async () => {
  const original = { id: 'old', title: 'Old chat', messages: [] };
  let finishHistory!: () => void;
  let finishUsage!: () => void;
  const bridge = desktopAssistantBridge(
    { conversations: [original] },
    { records: [] },
    () => new Promise(resolve => { finishHistory = resolve; }),
    () => new Promise(resolve => { finishUsage = resolve; }),
  );
  const companion = createEmptyCompanionThread();
  const renamed = { ...original, id: 'new', title: 'New chat' };
  const records = [{ id: 'usage' }] as Parameters<typeof bridge.usage.save>[0];
  const savingHistory = bridge.history.save([renamed], companion);
  const savingUsage = bridge.usage.save(records);

  assert.deepEqual(bridge.history.conversations, [renamed]);
  assert.equal(bridge.history.companion, companion);
  assert.equal(bridge.usage.records, records);

  finishHistory();
  finishUsage();
  await Promise.all([savingHistory, savingUsage]);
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

