// Verify explicit capability-based Offline context review and entry points without source rewriting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('explicit Offline entry points and capability-gated context review pass boundary checks cleanly', () => {
  assert.ok(existsSync('.studyflow-preview/src/assistant/outbound.ts'));
  assert.ok(existsSync('.studyflow-preview/src/assistant/review.css'));
  assert.ok(existsSync('.studyflow-preview/src/OfflineApp.tsx'));
  assert.ok(existsSync('.studyflow-preview/src/main.offline.tsx'));
  assert.ok(existsSync('vite.offline.config.ts'));

  const controller = readFileSync('.studyflow-preview/src/assistant/AssistantContext.tsx', 'utf8');
  const chat = readFileSync('.studyflow-preview/src/assistant/AssistantChat.tsx', 'utf8');
  assert.match(controller, /editionCaps\.pipContextReview/);
  assert.doesNotMatch(controller, /await review\(|confirmOnline\(|window\.confirm\(reviewSummary/);
  assert.match(controller, /outbound\(/);
  // Route information remains available internally. The chat and
  // execution views must not label the conversation with the provider.
  assert.match(controller, /pipRoute: 'local'/);
  assert.match(controller, /pipRoute: 'gemini'/);
  for (const prefix of ['', '.studyflow-preview/']) {
    const root = prefix + 'src/assistant/';
    const details = readFileSync(root+'components/TurnDetails.tsx','utf8');
    assert.doesNotMatch(details, /Gemini|Thinking…/i);
    const activity = readFileSync(prefix+'src/components/ui/pip/Conversation.tsx','utf8');
    assert.doesNotMatch(activity, /Gemini|Thinking…/i);
    assert.match(activity, /<details[^>]+pip-turn-activity/);
    assert.match(activity, /<ActivityList steps=\{steps\}/);
    assert.match(readFileSync(root+'AssistantChat.tsx','utf8'), /<ExecutionActivity steps=\{steps\}/);
    assert.match(details, /sentAttachment\(/);
  }
  const primitives = readFileSync('.studyflow-preview/src/assistant/components/PipChatPrimitives.tsx', 'utf8');
  assert.match(chat, /export \{[^}]*\bpipState\b[^}]*\}/);
  assert.match(primitives, /export function pipState\(/);

  const prep = spawnSync(process.execPath, ['offline/prepare.mjs'], { encoding: 'utf8' });
  assert.equal(prep.status, 0, prep.stderr);
  const check = spawnSync(process.execPath, ['offline/pip-check.mjs'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});
