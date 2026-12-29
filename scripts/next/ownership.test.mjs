import test from 'node:test';
import assert from 'node:assert/strict';
import {check,owner} from './ownership.mjs';
const app='.studyflow-preview/src/';
test('controller and composer have distinct editors',()=>{
  assert.equal(owner(app+'assistant/AssistantContext.tsx'),'pip');
  assert.equal(owner(app+'assistant/AssistantChat.tsx'),'window');
  assert.equal(owner(app+'assistant/learning/StudyTools.tsx'),'pip');
  assert.throws(()=>check('work/pip-interface',[app+'assistant/review.ts']));
});
test('motion and reliability split the mobile shell',()=>{
  assert.equal(owner('src/mobile/standalone/PhoneApp.tsx'),'bugs');
  assert.equal(owner('src/mobile/standalone/phone.css'),'motion');
  assert.equal(owner('tests/mobile/perf/transitions.mjs'),'motion');
  assert.equal(owner('src-tauri/src/main.rs'),'window');
  assert.equal(owner('src-tauri/src/reminders.rs'),'bugs');
});
test('unassigned paths and branches are rejected',()=>{
  for (const path of ['AGENTS.md','package.json','.github/workflows/example.yml','docs/next/status/pip.md','scripts/next/ownership.mjs'])
    assert.throws(()=>check('work/bug-fixes',[path]));
  for (const ref of ['main','integration/next','work/other','constructor']) assert.throws(()=>check(ref,[]));
  assert.equal(check('work/app-motion',['docs/next/status/motion.md','tests/next/motion/check.mjs']),'motion');
});
