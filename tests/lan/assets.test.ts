import test from 'node:test';
import assert from 'node:assert/strict';
import { assetIds, compactAssets, expandAssets } from '../../src/companion/assets';
import { differences } from '../../src/companion/reconciliation';
import { acceptHandoff } from '../../src/companion/handoff';
import { files } from '../../src/companion/desktopRecords';
import type { FocusTimerState } from '../../src/domain/workspaceTypes';
import type { FocusHistoryItem, NoteItem } from '../../src/types/studyflow';
import { recordFocusCompletionOnce } from '../../src/utils/focusTimerLogic';

const pdf = (text: string) => 'data:application/pdf;base64,' + btoa('%PDF-1.6\n' + text + '\n%%EOF');
const file = (id: string, contents: string) => ({
  id,
  name: 'same.pdf',
  file: pdf(contents),
  ink: [{ page: 3, points: [[1, 2]] }],
});
const first = file('one', 'A'.repeat(310000)),
  second = file('two', 'different');
const snapshot = (...assets: (typeof first)[]) => JSON.stringify({ notes: [{ id: 'n', assets }] });
test('verified file references skip known bytes, preserve ink and detect interrupted or corrupt data', async () => {
  const local = snapshot(first),
    raw = snapshot(first, second);
  const ids = await assetIds(local);
  const packed = await compactAssets(raw, ids);
  assert.ok(packed.length < 1024);
  assert.ok(!packed.includes(first.file));
  assert.ok(packed.includes(second.file));
  assert.equal(await expandAssets(packed, local), raw);
  await assert.rejects(expandAssets(packed, snapshot()), /Missing staged/);
  await assert.rejects(expandAssets(packed.slice(0, -5), local));
  await assert.rejects(expandAssets(packed.replace(second.file, pdf('tamper')), local), /checksum/);
  assert.equal(await expandAssets(packed, local), raw);
  await assert.rejects(assetIds(snapshot(first, first)), /identity/);
  await assert.rejects(
    assetIds(snapshot({ ...second, file: 'data:application/pdf;base64,QQ==' })),
    /incomplete/,
  );
  await assert.rejects(
    assetIds(snapshot({ ...second, file: 'data:application/octet-stream;base64,QQ==' })),
    /Unsupported/,
  );
  await assert.rejects(
    assetIds(snapshot({ ...second, file: 'data:text/plain;base64,' + 'A'.repeat(28 * 1024 * 1024) })),
    /20 MiB/,
  );
});
test('file deletion cannot resurrect a previous native PDF or remove the other one', () => {
  const note = { phoneAssets: [first, second], phonePdfId: 'one' } as unknown as NoteItem;
  assert.deepEqual(files(note), [second]);
  const replacement = {
    ...note,
    pdf: { data: pdf('replacement').split(',')[1], name: 'same.pdf', marks: [] },
  };
  assert.equal(files(replacement)[0].id, 'one');
  assert.equal(files(replacement)[1].id, 'two');
});
test('new files, same-length replacements and overlapping independent history need review', () => {
  const versions = { pcRev: 2, phoneRev: 2 },
    deleted = { pc: [], phone: [] };
  const note = { id: 'n', assets: [second] };
  const pc = { 'notes/n': note };
  assert.deepEqual(differences(pc, {}, {}, deleted, versions, 'id').auto, {});
  const changed = { 'notes/n': { ...note, assets: [file('two', 'DIFFERENT')] } };
  const diff = differences(changed, pc, pc, deleted, versions, 'id');
  assert.match(diff.plan.rows[0].reason!, /replaced/);
  assert.deepEqual(diff.auto, {});
  const log = { id: 'r', ms: 5000, sync: { startedAtMs: 0, endedAtMs: 5000 } };
  const logs = differences({ 'logs/r': log }, { 'logs/s': { ...log, id: 's' } }, {}, deleted, versions, 'id');
  assert.deepEqual(logs.auto, {});
  assert.ok(logs.plan.rows.every((r) => r.reason?.includes('overlap')));
});
test('explicit transfer cannot displace a running session, paused handoff or break, or replay after restart', () => {
  const log = {
    id: 'run',
    durationMinutes: 2,
    qualityRating: 4,
    handoff: { to: 'windows', remainingMs: 60000 },
  } as FocusHistoryItem;
  const idle = { running: false, elapsedSeconds: 0, phase: 'focus' } as FocusTimerState;
  for (const patch of [{ running: true }, { elapsedSeconds: 5 }, { phase: 'break' }, { pausedFocus: {} }])
    assert.equal(acceptHandoff([log], { ...idle, ...patch } as FocusTimerState, {}, log.id), undefined);
  const claim = acceptHandoff([log], idle, {}, log.id)!;
  assert.equal(claim.timer.secondsLeft, 60);
  assert.equal(acceptHandoff([log], claim.timer, {}, log.id), undefined);
  assert.equal(acceptHandoff([log], idle, structuredClone(claim), log.id), undefined);
  const end = { ...log, id: 'handoff:run', durationMinutes: 1, handoff: undefined };
  const once = recordFocusCompletionOnce([log], claim.timer, end);
  const twice = recordFocusCompletionOnce(once.history, claim.timer, end);
  assert.equal(twice.recorded, false);
  assert.equal(
    twice.history.reduce((n, r) => n + r.durationMinutes, 0),
    3,
  );
  assert.equal(twice.history[1].qualityRating, 4);
});
