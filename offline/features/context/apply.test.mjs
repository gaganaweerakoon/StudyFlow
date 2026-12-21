// Verify explicit capability-based Offline context review and entry points without source rewriting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('explicit Offline entry points and capability-gated context review pass boundary checks cleanly', () => {
  assert.ok(existsSync('.studyflow-preview/src/assistant/outbound.ts'));
  assert.ok(existsSync('.studyflow-preview/src/assistant/review.ts'));
  assert.ok(existsSync('.studyflow-preview/src/assistant/review.css'));
  assert.ok(existsSync('.studyflow-preview/src/OfflineApp.tsx'));
  assert.ok(existsSync('.studyflow-preview/src/main.offline.tsx'));
  assert.ok(existsSync('vite.offline.config.ts'));

  const controller = readFileSync('.studyflow-preview/src/assistant/AssistantContext.tsx', 'utf8');
  const chat = readFileSync('.studyflow-preview/src/assistant/AssistantChat.tsx', 'utf8');
  assert.match(controller, /editionCaps\.pipContextReview/);
  assert.match(controller, /await review\(/);
  assert.match(controller, /outbound\(/);
  const bubble = readFileSync('.studyflow-preview/src/assistant/ChatBubble.tsx', 'utf8');
  assert.ok(chat.includes('route={message.pipRoute}'));
  assert.ok(bubble.includes("route?:'local'|'gemini'"));
  assert.ok(bubble.includes("route==='local'?'Local only':'Gemini online'"));
  const primitives = readFileSync('.studyflow-preview/src/assistant/components/PipChatPrimitives.tsx', 'utf8');
  assert.match(chat, /export \{[^}]*\bpipState\b[^}]*\}/);
  assert.match(primitives, /export function pipState\(/);

  const prep = spawnSync(process.execPath, ['offline/prepare.mjs'], { encoding: 'utf8' });
  assert.equal(prep.status, 0, prep.stderr);
  const check = spawnSync(process.execPath, ['offline/pip-check.mjs'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});
