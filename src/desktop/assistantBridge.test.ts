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
