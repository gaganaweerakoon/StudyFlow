import assert from 'node:assert/strict';
import test from 'node:test';
import { HELD_EDIT, NOTE_ID, OPERATION, RAW_BODY, TITLE, runFixture } from '../frontend/flow.mjs';

const note = {
  id: NOTE_ID, title: TITLE, content: RAW_BODY, subjectId: 'synthetic-subject',
  syllabusLinks: { chapterIds: ['chapter-a'] },
};
const unrelated = { id: 'existing-same-title', title: TITLE, content: 'Unrelated same-title note' };
const binding = { workspaceId: 'synthetic-scope', generation: 1 };

function bridge(phase, options = {}) {
  const statuses = [];
  const calls = [];
  let latestNotes = [];
  let latestEdit = '';
  let proof = false;
  let ack = false;
  return {
    statuses, calls,
    view: {
      status(newStatus) {
        if (newStatus === 'Verified and saved after merge.') assert.equal(ack, true);
        statuses.push(newStatus);
      },
      render(notes, edit) {
        latestNotes = structuredClone(notes);
        latestEdit = edit;
      },
      contains(expectedNote) {
        return latestNotes.some(row => row.id === expectedNote.id && row.title === expectedNote.title &&
          row.content === expectedNote.content);
      },
      heldEdit() { return latestEdit; },
    },
    async invoke(command, args) {
      calls.push(command);
      switch (command) {
        case 'fixture_boot':
          return {
            phase, binding, revision: phase === 'interrupt' ? 1 : 2,
            workspace: { notes: phase === 'interrupt' ? [unrelated] : [note, unrelated] },
            pending: phase === 'resume' ? { operationId: OPERATION, baselineRevision: 1 } : null,
          };
        case 'save_snapshot':
          assert.equal(args.document, 'workspace');
          throw new Error('ordinary_workspace_save_disabled_for_fixture');
        case 'submit_reviewed_note':
          assert.equal(args.operation, OPERATION);
          assert.equal(args.revision, 1);
          if (args.binding.generation !== 1) throw new Error('stale_workspace');
          if (args.draft.destination.chapterId !== 'chapter-a') throw new Error('invalid_destination');
          if (phase === 'interrupt') throw new Error('simulated_host_terminated');
          if (args.draft.content !== RAW_BODY) throw new Error('operation_mismatch');
          return { noteId: NOTE_ID, revision: 2 };
        case 'read_verified_note':
          assert.deepEqual(Object.keys(args).sort(), ['binding', 'operation']);
          assert.deepEqual(latestNotes, [unrelated]);
          assert.equal(latestEdit, HELD_EDIT);
          proof = true;
          return { note: options.corrupt ? { ...note, content: RAW_BODY.replaceAll('\r', '') } : note, revision: 2 };
        case 'acknowledge_merged_note':
          if (!proof) throw new Error('no_fresh_readback');
          if (args.echo.noteCount !== 2) throw new Error('fixture_merge_evidence_mismatch');
          assert.deepEqual(latestNotes, [note, unrelated]);
          assert.equal(latestEdit, HELD_EDIT);
          assert.deepEqual(args.echo, {
            noteId: NOTE_ID, revision: 2, title: TITLE, content: RAW_BODY, subjectId: 'synthetic-subject',
            chapterId: 'chapter-a', heldEdit: HELD_EDIT, noteCount: 2,
          });
          if (options.ackTimeout) throw new Error('mock_ack_timeout');
          ack = true;
          return;
        case 'finish_fixture':
          assert.deepEqual(latestNotes, [note, unrelated]);
          assert.ok(phase === 'reopen' || ack);
          return;
        default:
          assert.fail(command);
      }
    },
  };
}

test('the interrupted phase submits exact input but never claims success from a lost acknowledgment', async () => {
  const mock = bridge('interrupt');
  await assert.rejects(runFixture(mock.invoke, mock.view), /simulated_host_terminated/);
  assert.deepEqual(mock.calls, ['fixture_boot', 'save_snapshot', 'submit_reviewed_note',
    'submit_reviewed_note', 'submit_reviewed_note']);
  assert.ok(mock.statuses.every(text => /no save receipt yet/.test(text)));
});
test('startup obtains fresh proof without a draft, retry is same ID, then merged DOM precedes ACK', async () => {
  const mock = bridge('resume');
  await runFixture(mock.invoke, mock.view);
  assert.deepEqual(mock.calls, ['fixture_boot', 'save_snapshot', 'acknowledge_merged_note',
    'read_verified_note', 'submit_reviewed_note', 'submit_reviewed_note', 'acknowledge_merged_note',
    'acknowledge_merged_note', 'finish_fixture']);
  assert.deepEqual(mock.statuses, ['Recovering the pending save; no save receipt yet.', 'Verified and saved after merge.']);
});
test('corrupt readback and missing ACK never report success', async () => {
  for (const [options, pattern] of [[{ corrupt: true }, /proof was not exact/], [{ ackTimeout: true }, /mock_ack_timeout/]]) {
    const mock = bridge('resume', options);
    await assert.rejects(runFixture(mock.invoke, mock.view), pattern);
    assert.equal(mock.calls.includes('finish_fixture'), false);
    assert.equal(mock.statuses.some(text => /Verified and saved/.test(text)), false);
  }
});
test('closed merged note can reopen at same durable revision without any write IPC', async () => {
  const mock = bridge('reopen');
  await runFixture(mock.invoke, mock.view);
  assert.deepEqual(mock.calls, ['fixture_boot', 'save_snapshot', 'finish_fixture']);
});
