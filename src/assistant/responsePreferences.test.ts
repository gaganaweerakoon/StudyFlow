import assert from 'node:assert/strict';
import test from 'node:test';
import { responsePreferences } from './responsePreferences';
import { enabledMemory, parseMemoryUpdate, updateSavedMemory } from './studyPreferences';

test('reply preferences put explicit languages ahead of resource language and use the setting as a fallback', () => {
  const guidance = responsePreferences({ language: 'English', tone: 'academic' }, { title: 'රසායන විද්‍යාව', resource: true });
  assert.match(guidance, /^Follow any explicit response-language request/);
  assert.match(guidance, /active resource content.*රසායන විද්‍යාව.*unclear, use English/);
  assert.match(guidance, /Formal and precise/);
});

test('memory updates validate fields, preserve Unicode and honor the memory setting', () => {
  const saved = updateSavedMemory({}, 'remember', 'general: උදාහරණ සමඟ පැහැදිලි කරන්න');
  assert.deepEqual(saved.memory, { general: 'උදාහරණ සමඟ පැහැදිලි කරන්න' });
  assert.equal(enabledMemory({ pipMemoryEnabled: false, pipMemory: saved.memory }), undefined);
  assert.deepEqual(updateSavedMemory(saved.memory, 'forget', 'general').memory, {});
  assert.ok(updateSavedMemory({}, 'remember', 'general: ' + 'x'.repeat(301)).error);
  assert.equal(parseMemoryUpdate({ action: 'remember', field: 'unknown', value: 'text' }), undefined);
});
