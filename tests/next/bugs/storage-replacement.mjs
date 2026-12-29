import assert from 'node:assert/strict';
import test from 'node:test';
import { click, openBackup, readPhone } from './storage-fixture.mjs';

for (const action of ['erase', 'restore']) {
  test(action + ' replaces the entire active snapshot without leaking the previous profile', async t => {
    const page = await openBackup(t);
    const previous = await page.evaluate(readPhone);
    assert.ok(previous.progress.profile.email);
    if (action === 'erase') {
      await click(page, 'Erase workspace');
      await click(page, 'Continue');
      await click(page, 'Erase');
    } else {
      const { progress, earnedMedals, pcPins, removedOccurrences, discardedRun, lanClaims, ...older } = previous;
      await page.locator('input[accept*=".json"]').setInputFiles({
        name: 'phone.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...older, theme: 'ocean' })),
      });
      await click(page, 'Replace local data');
      await click(page, 'Replace');
    }
    await page.locator('main[data-page=Today]:visible').waitFor();
    await page.reload();
    await click(page, 'More');
    const current = await page.evaluate(readPhone);
    assert.equal(current.theme, action === 'erase' ? 'light' : 'ocean');
    assert.deepEqual(current.lanClaims, ['claimed'], 'device handoff claims survive workspace replacement');
    await click(page.getByRole('dialog'), 'Settings');
    await click(page, 'Data & Backup');
    await page.evaluate(() => {
      window.PhoneFiles = { exportBackup(json) { window.backupJson = json; } };
    });
    await click(page, 'Export backup');
    const raw = await (await page.waitForFunction(() => window.backupJson)).jsonValue();
    const exported = JSON.parse(raw);
    assert.equal(exported.theme, current.theme);
    assert.deepEqual(exported.tasks, action === 'erase' ? [] : previous.tasks);
    assert.equal(exported.lanClaims, undefined);
    assert.ok(!raw.includes(previous.progress.profile.email));
    for (const field of ['progress', 'earnedMedals', 'pcPins', 'removedOccurrences', 'discardedRun']) {
      assert.equal(current[field], undefined, field + ' should be absent after replacement');
      assert.equal(exported[field], undefined, field + ' should be absent from the next export');
    }
  });
}
