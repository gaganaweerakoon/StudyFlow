import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { click, openBackup, readPhone } from './storage-fixture.mjs';

test('portable SQLite omits profile data and ignores a legacy file’s profile on restore', async t => {
  const page = await openBackup(t);
  const before = await page.evaluate(readPhone);
  await page.evaluate(() => {
    window.PhoneFiles = { exportSqlite(base64) { window.sqlite = base64; } };
  });
  await page.getByText('Portable SQLite database').click();
  await click(page, 'Export SQLite Database');
  const base64 = await (await page.waitForFunction(() => window.sqlite)).jsonValue();
  const SQL = await initSqlJs();
  const db = new SQL.Database(Buffer.from(base64, 'base64'));
  t.after(() => db.close());
  const data = JSON.parse(db.exec("SELECT data FROM documents WHERE name='phone-v1'")[0].values[0][0]);
  assert.deepEqual(data.tasks, before.tasks);
  assert.deepEqual(data.logs, before.logs);
  assert.deepEqual(data.notes, before.notes);
  assert.deepEqual(data.removedOccurrences, before.removedOccurrences);
  assert.equal(data.progress, undefined);
  assert.equal(data.preferences, undefined);
  assert.equal(data.pcPins, undefined);

  // Older SQLite exports included synced personal information.
  const legacy = structuredClone(before);
  legacy.progress.profile.email = 'other@example.invalid';
  legacy.pcPins = ['foreign'];
  legacy.notes = [{ id: 'n', title: 'Biology', body: 'Study', subject: '', folder: '', ink: [], assets: [] }];
  db.run("UPDATE documents SET data=? WHERE name='phone-v1'", [JSON.stringify(legacy)]);
  await page.locator('input[accept*=".sqlite"]').setInputFiles({
    name: 'older.sqlite', mimeType: 'application/octet-stream', buffer: Buffer.from(db.export()),
  });
  await click(page, 'Replace local data');
  await click(page, 'Replace');
  await page.locator('main[data-page=Today]:visible').waitFor();
  await page.reload();
  await click(page, 'More');
  const after = await page.evaluate(readPhone);
  assert.deepEqual(after.notes, legacy.notes);
  assert.deepEqual(after.progress, before.progress);
  assert.deepEqual(after.pcPins, before.pcPins);
});
