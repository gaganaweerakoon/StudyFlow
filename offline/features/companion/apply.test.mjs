// Exercise the actual transforms in an isolated, temporary fixture, never in the source tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

test('installer rejects unsafe or changed inputs before writing and wires only prepared sources', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'studyflow-pip-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = (path) => readFileSync(join(cwd, path), 'utf8');
  const run = (script, flag = '1') =>
    spawnSync(process.execPath, [script], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, STUDYFLOW_DISPOSABLE: flag },
    });
  const apply = 'offline/features/companion/apply.mjs';
  for (const path of [
    'offline',
    'src',
    'index.html',
    'src-tauri/src',
    'src-tauri/assistant/src',
    'src-tauri/tauri.conf.json',
  ])
    cpSync(path, join(cwd, path), { recursive: true });
  assert.match(run(apply, '').stderr, /STUDYFLOW_DISPOSABLE=1/);
  assert.match(run(apply).stderr, /prepare.mjs first/);
  // The production pipeline now installs every feature. Stop this disposable
  // fixture just before the stage whose input and rejection paths we exercise.
  const prepare = join(cwd,'offline/prepare.mjs');
  const stages = readFileSync(prepare,'utf8').split("await import('./features/companion/apply.mjs')");
  assert.equal(stages.length,2);
  writeFileSync(prepare,stages[0]);
  const prepared = run('offline/prepare.mjs');
  assert.equal(prepared.status, 0, prepared.stderr);
  const floating = 'src/assistant/FloatingAssistant.tsx';
  const context = 'src/assistant/AssistantContext.tsx';
  const before = read(floating);
  const original = read(context);
  const anchor = '  // Handle queued askPip triggers cleanly once UI switches';
  for (const changed of [original.replace(anchor, ''), original + '\n' + anchor]) {
    writeFileSync(join(cwd, context), changed);
    assert.match(run(apply).stderr, /AssistantContext.tsx: expected exactly one anchor/);
    assert.equal(read(floating), before);
    assert.equal(existsSync(join(cwd, 'src/assistant/localCompanion')), false);
  }
  writeFileSync(join(cwd, context), original);
  const installed = run(apply);
  assert.equal(installed.status, 0, installed.stderr);
  assert.match(read(floating), /<LocalPrompt /);
  assert.match(read('src/assistant/CompanionInbox.tsx'), /<LocalAgenda /);
  assert.match(read('src/assistant/AssistantSettings.tsx'), /<LocalSettings /);
  assert.doesNotMatch(read(context), /draftOutreachWithGemini|pip_relay|void runCompanionOutreachCheck\(/);
  assert.match(run(apply).stderr, /already exists/);
  const check = run('offline/pip-check.mjs');
  assert.equal(check.status, 0, check.stderr);
});
