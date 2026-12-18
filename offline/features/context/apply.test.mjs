// Test against the pristine branch in a temporary archive, never the working tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('requires preparation, opt-in and unique anchors before any shared edit', t => {
  const cwd = mkdtempSync(join(tmpdir(),'pip-disposable-'));
  t.after(() => rmSync(cwd,{recursive:true,force:true}));
  const archive = execFileSync('git',['archive','HEAD','offline','src','index.html','src-tauri'],
    {maxBuffer:100_000_000});
  execFileSync('tar',['-xf','-'],{cwd,input:archive});
  cpSync('offline/features/context', join(cwd,'offline/features/context'), { recursive:true });
  const file = join(cwd,'src/assistant/AssistantChat.tsx');
  const controller = join(cwd,'src/assistant/AssistantContext.tsx');
  const installed = join(cwd,'src/assistant/outbound.ts');
  const run = (name='features/context/apply', flag='1') =>
    spawnSync(process.execPath,['offline/'+name+'.mjs'],{cwd,encoding:'utf8',
      env:{...process.env,STUDYFLOW_DISPOSABLE:flag}});
  assert.match(run().stderr,/prepare.mjs first/);
  // The production pipeline now installs every feature. Stop this disposable
  // fixture just before the stage whose input and rejection paths we exercise.
  const prepare = join(cwd,'offline/prepare.mjs');
  const stages = readFileSync(prepare,'utf8').split("await import('./features/context/apply.mjs')");
  assert.equal(stages.length,2);
  writeFileSync(prepare,stages[0]);
  assert.equal(run('prepare').status,0);
  assert.match(run(undefined,'0').stderr,/STUDYFLOW_DISPOSABLE/);
  const baseline = readFileSync(controller,'utf8');
  const chat = readFileSync(file,'utf8');
  const anchor = '<span className="pip-message-name">Pip</span>';
  for (const broken of [chat.replace(anchor,''),chat+anchor]) {
    writeFileSync(file,broken);
    assert.match(run().stderr,/Expected unique context anchor/);
    assert.equal(readFileSync(controller,'utf8')===baseline,true);
    assert.equal(readFileSync(file,'utf8')===broken,true);
    assert(!existsSync(installed));
  }
  writeFileSync(file,chat);
  const once = run();
  assert.equal(once.status,0,once.stderr);
  assert(existsSync(installed));
  const result = readFileSync(controller,'utf8');
  assert.notEqual(run().status,0);
  assert.equal(readFileSync(controller,'utf8')===result,true);
});
