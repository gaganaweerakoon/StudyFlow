import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotWriter } from '../desktop/storage';
import { acceptHandoff, persistHandoff } from './handoff';
import type { FocusTimerState } from '../domain/workspaceTypes';
import type { FocusHistoryItem } from '../types/studyflow';

const idle = { phase: 'focus', elapsedSeconds: 0, running: false } as FocusTimerState;
const row = {
  id: 'segment', taskTitle: 'සිංහල', durationMinutes: 3, qualityRating: 4,
  handoff: { to: 'windows', remainingMs: 75_000 },
} as FocusHistoryItem;
const claim = acceptHandoff([row], idle, {}, row.id)!;
const before = { timer: idle, history: [row], lanClaims: [] as string[] };
const after = { ...claim, history: [{ ...row, handoff: undefined }] };

for (const mode of ['normal', 'disk-full', 'reply-lost', 'uncertain', 'changed'] as const) {
  test('exact timer claim and restart with ' + mode, async () => {
    let rendered = before;
    let disk = { revision: 7, data: structuredClone(before) };
    const writer = snapshotWriter<typeof before>('workspace', 7, {
      async save(_, revision, data) {
        assert.equal(rendered, before);
        if (mode === 'disk-full') throw Error('disk full');
        disk = { revision: revision + 1, data: structuredClone(data) };
        if (mode === 'changed') disk.data.lanClaims = [];
        if (mode !== 'normal') throw Error('response lost');
        return disk.revision;
      },
      async load() {
        if (mode === 'uncertain') throw Error('storage unavailable');
        return structuredClone(disk);
      },
    });
    const result = await persistHandoff(writer, after, () => {
      assert.equal(writer.getRevision(), disk.revision);
      assert.deepEqual(disk.data, after);
      rendered = after;
    });
    if (mode === 'disk-full') {
      assert.equal(result, 'retry');
      assert.deepEqual(disk.data, before);
      assert.equal(rendered, before);
      assert.equal(writer.isFenced(), false);
    } else if (mode === 'normal' || mode === 'reply-lost') {
      assert.equal(result, 'saved');
      assert.equal(rendered, after);
      assert.equal(disk.data.timer.running, false);
      assert.equal(disk.data.timer.secondsLeft, 75);
      assert.equal(acceptHandoff([row], idle, disk.data, row.id), undefined);
    } else {
      assert.equal(result, 'unverified');
      assert.equal(rendered, before);
      await assert.rejects(writer.save(before), /Reopen/);
    }
  });
}

test('a paused run without a full elapsed second still owns its clock', () => {
  assert.equal(acceptHandoff([row], { ...idle, startedAtMs: 42 }, {}, row.id), undefined);
});
