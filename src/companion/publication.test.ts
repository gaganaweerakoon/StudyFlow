import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmPublication} from './publication';

test('a skipped save or changed workspace cannot acknowledge a phone record', async () => {
  const snapshot = {receipt:'imported'};
  let current: typeof snapshot | undefined = snapshot;
  let durable: typeof snapshot | undefined;
  const confirm = (save: () => Promise<void>) =>
    confirmPublication(snapshot, save, () => current, () => durable);
  await assert.rejects(confirm(async () => {}));
  await assert.rejects(confirm(async () => {throw Error('disk full')}), /disk full/);
  await confirm(async () => { durable = snapshot });
  await assert.rejects(confirm(async () => { current = {...snapshot} }));
  let saves = 0;
  await assert.rejects(confirm(async () => { saves++ }));
  assert.equal(saves, 0);
});
