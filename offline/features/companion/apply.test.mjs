// Verify explicit capability-gated Local Pip Companion integration without source rewriting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('explicit Local Pip Companion modules are capability-gated across UI and controller', () => {
  for (const path of [
    'src/assistant/localCompanion/rules.ts',
    'src/assistant/localCompanion/LocalPip.tsx',
    'src/assistant/localCompanion/local.css',
  ]) {
    assert.ok(existsSync(path), `Missing ${path}`);
  }

  const floating = readFileSync('src/assistant/FloatingAssistant.tsx', 'utf8');
  const chat = readFileSync('src/assistant/AssistantChat.tsx', 'utf8');
  const settings = readFileSync('src/assistant/AssistantSettings.tsx', 'utf8');
  const context = readFileSync('src/assistant/AssistantContext.tsx', 'utf8');

  assert.match(floating, /getEditionCapabilities\(\)\.localCompanionSync[\s\S]*<LocalPrompt /);
  assert.match(chat, /editionCaps\.pipTodayBrief[\s\S]*<TodayPanel[\s\S]*editionCaps\.localCompanionSync[\s\S]*<LocalAgenda\s/);
  assert.match(settings, /getEditionCapabilities\(\)\.localCompanionSync[\s\S]*<LocalSettings \/>/);
  assert.match(context, /if \(getEditionCapabilities\(\)\.localCompanionSync\) return;/);

  const check = spawnSync(process.execPath, ['offline/pip-check.mjs'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});
