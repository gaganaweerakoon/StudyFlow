import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedTurnTools } from './turnPermissions';

test('each explicit current turn may authorize one supported operation', () => {
  assert.deepEqual(allowedTurnTools('create_note', true), ['create_note']);
  assert.deepEqual(allowedTurnTools('create_event', true), ['create_event']);
  assert.deepEqual(allowedTurnTools('delete_note', false), []);
  for (const value of [undefined, null, ['create_note', 'delete_event'], 'unknown']) {
    assert.deepEqual(allowedTurnTools(value, true), []);
  }
});
