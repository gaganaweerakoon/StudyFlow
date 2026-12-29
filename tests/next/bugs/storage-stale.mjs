import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { click, openBackup, readPhone } from './storage-fixture.mjs';

test('a pending database replacement expires if focus starts during review', async t => {
  const page = await openBackup(t);
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  t.after(() => db.close());
  db.run('CREATE TABLE documents(name TEXT PRIMARY KEY, revision INTEGER, data TEXT)');
  db.run("INSERT INTO documents VALUES ('phone-v1', 1, ?)", [JSON.stringify(await page.evaluate(readPhone))]);
  await page.getByText('Portable SQLite database').click();
  await page.locator('input[accept*=".sqlite"]').setInputFiles({
    name: 'study.sqlite', mimeType: 'application/octet-stream', buffer: Buffer.from(db.export()),
  });
  const replace = page.getByRole('button', { name: 'Replace local data' });
  await replace.waitFor();
  await click(page, 'Focus');
  await click(page, 'Start focus');
  await page.locator('main[data-page=Focus]:visible').getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.phone-save-status')?.textContent === '');
  const started = await page.evaluate(readPhone);
  assert.equal(started.timer.mode, 'focus');
  await page.evaluate(() => window.studyFlowBack());
  await page.locator('main[data-page=Settings]:visible').waitFor();
  if (await replace.isVisible()) {
    await replace.click();
    await click(page, 'Replace');
    await page.locator('main[data-page=Today]:visible').waitFor();
  } else {
    await page.getByText('Workspace changed. Review the backup again.').waitFor();
  }
  assert.deepEqual((await page.evaluate(readPhone)).timer, started.timer);
});
