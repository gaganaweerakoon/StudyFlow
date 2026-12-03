// Synthetic renderer only. It is not the StudyFlow Notes editor or provider.
import { readHead, requestAt, sameSnapshot, writeAndVerify } from './wire.mjs';

export const OPERATION = 'fixture-reviewed-pdf-note-0001';
export const NOTE_ID = 'notebook-import-' + OPERATION;
export const TITLE = 'එකම මාතෘකාව · Café';
export const RAW_BODY = ' \t# අධ්‍යයන සටහන\r\n\r\nසිංහල ක\u200d්‍රමය / ක්\u200cරමය\nNFD: Cafe\u0301\rLast line  \n';
export const TASK_MEMO = 'සාමාන්‍ය ක\u200d්‍රමය / ක්\u200cරමය · Cafe\u0301\r\n  ';
const PRE_NOTE_REV = 2;
const NOTE_REV = 3;
const FINAL_REV = 4;
const ordinary = 'fixture_save_wire_ordinary';
export const HELD_EDIT = 'Held ordinary renderer edit';
const APPROVED = {
  title: TITLE, content: RAW_BODY,
  destination: { subjectId: 'synthetic-subject', unitId: 'unit-a', chapterId: 'chapter-a' },
};
const CHECKED_OTHER = 'existing-same-title';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function denied(invoke, command, args, reason) {
  try {
    await invoke(command, args);
  } catch (rejection) {
    check(String(rejection).includes(reason), command + ' did not fail with ' + reason + ': ' + String(rejection));
    return;
  }
  throw new Error(command + ' unexpectedly succeeded');
}

function sameValue(note) {
  return note?.id === NOTE_ID && note.title === TITLE && note.content === RAW_BODY &&
    note.subjectId === APPROVED.destination.subjectId &&
    note.syllabusLinks?.chapterIds?.length === 1 &&
    note.syllabusLinks.chapterIds[0] === APPROVED.destination.chapterId;
}

export async function runFixture(invoke, view) {
  const boot = await invoke('fixture_boot');
  const { binding, phase } = boot;
  check(binding?.generation === 1, 'Wrong synthetic scope');
  const head = await readHead(invoke, binding);
  const workspace = head.snapshot;
  const saved = workspace.notes;
  const task = workspace.tasks[0];
  check(head.revision === boot.revision && head.pendingOperationId === (boot.pending?.operationId ?? null),
    'Legacy phase marker disagreed with actual wire readback');
  check(task?.id === 'unrelated-task' && workspace.unrelatedAmount === 0.09274584338014791 &&
    saved.some(note => note.id === CHECKED_OTHER && note.title === TITLE), 'Unrelated fixture data missing');
  // Only the typed, candidate-only path is enabled. A production-shaped renderer save remains blocked.
  await denied(invoke, 'save_snapshot', { document: 'workspace', revision: head.revision, data: workspace },
    'ordinary_workspace_save_disabled_for_fixture');

  if (phase === 'interrupt') {
    check(head.revision === 1 && head.pendingOperationId === null && saved.length === 1 && !task.memo && !task.done,
      'Not a clean fixture');
    const serialized = JSON.stringify(workspace);
    const unchanged = requestAt(head, serialized);
    await denied(invoke, 'fixture_read_sqlite_head', { binding: { ...binding, generation: 2 } }, 'stale_workspace');
    await denied(invoke, ordinary, { request: { ...unchanged, binding: { ...binding, generation: 2 } } }, 'stale_workspace');
    await denied(invoke, ordinary, { request: { ...unchanged, snapshotJson: '{"notes":[],"notes":[],"subjects":[]}' } },
      'invalid_wire_snapshot');
    const pre = structuredClone(workspace);
    pre.tasks[0].memo = TASK_MEMO;
    const current = await writeAndVerify(invoke, head, pre);
    check(current.revision === PRE_NOTE_REV && current.snapshot.tasks[0].memo === TASK_MEMO,
      'Pre-note ordinary edit was not independently verified');
    await denied(invoke, ordinary, { request: unchanged }, 'stale_revision');

    const confirmed = { binding, revision: current.revision, operation: OPERATION, draft: structuredClone(APPROVED) };
    await denied(invoke, 'submit_reviewed_note', { ...confirmed, binding: { ...binding, generation: 2 } }, 'stale_workspace');
    const wrong = structuredClone(confirmed);
    wrong.draft.destination.chapterId = 'chapter-b';
    await denied(invoke, 'submit_reviewed_note', wrong, 'invalid_destination');
    view.status('Sending the explicitly approved synthetic note; no save receipt yet.');
    // The disposable host terminates itself directly after this transaction.
    await invoke('submit_reviewed_note', confirmed);
    throw new Error('Interrupt stage incorrectly acknowledged its save');
  }

  const existingNote = saved.find(note => note.id === NOTE_ID);
  check(saved.length === 2 && saved.filter(note => note.id === NOTE_ID).length === 1 && sameValue(existingNote) &&
    task.memo === TASK_MEMO, 'Reopen lost the exact committed note or an unrelated edit');

  if (phase === 'wire-reopen') {
    check(head.revision === FINAL_REV && head.pendingOperationId === null && task.done === true,
      'Independent process lost the post-note ordinary save');
    await denied(invoke, ordinary, { request: requestAt(head, JSON.stringify(workspace)) },
      'fixture_ordinary_phase_not_allowed');
    view.render(saved, '');
    check(view.contains(existingNote), 'Final renderer did not show exact persisted note');
    view.status('Verified note and unrelated edit survived another close and reopen.');
    await invoke('finish_fixture');
    return;
  }

  check(head.revision === NOTE_REV && task.done === false, 'Exact-note revision or task changed unexpectedly');
  if (phase === 'reopen') {
    check(head.pendingOperationId === null, 'Acknowledged receipt unexpectedly pending on third process');
    view.render(saved, '');
    check(view.contains(existingNote), 'Reopened renderer did not show exact persisted note');
    await denied(invoke, ordinary, { request: requestAt(head, JSON.stringify(workspace)) },
      'fixture_ordinary_phase_not_allowed');
    // Native verification of the exact note and old whole snapshot must pass
    // before a later ordinary save can legitimately advance that revision.
    await invoke('verify_exact_reopen');
    const held = requestAt(head, JSON.stringify(workspace));
    const after = structuredClone(workspace);
    after.tasks[0].done = true;
    const verified = await writeAndVerify(invoke, head, after);
    check(verified.revision === FINAL_REV && sameValue(verified.snapshot.notes[0]) &&
      verified.snapshot.tasks[0].memo === TASK_MEMO && verified.snapshot.tasks[0].done === true,
    'Post-note ordinary save was not independently verified');
    await denied(invoke, ordinary, { request: held }, 'stale_revision');
    view.status('Reopened with one verified note and verified the unrelated ordinary edit.');
    await invoke('finish_fixture');
    return;
  }

  check(phase === 'resume' && head.pendingOperationId === OPERATION && boot.pending?.baselineRevision === PRE_NOTE_REV,
    'Startup did not discover the pending receipt');
  const staleRenderer = { ...workspace, notes: saved.filter(note => note.id !== NOTE_ID) };
  await denied(invoke, ordinary, { request: requestAt(head, JSON.stringify(staleRenderer)) }, 'pending_verification');
  check(sameSnapshot((await readHead(invoke, binding)).snapshot, workspace), 'Blocked ordinary write changed disk');

  // Pending note is not promoted into the renderer until fresh proof and merge.
  let model = { notes: staleRenderer.notes, heldEdit: HELD_EDIT };
  view.render(model.notes, model.heldEdit);
  check(!view.contains(existingNote), 'Pending note became visible before readback');
  view.status('Recovering the pending save; no save receipt yet.');
  const recovery = { binding, operation: head.pendingOperationId };
  const makeEcho = (note, revision, heldEdit = model.heldEdit, noteCount = model.notes.length) => ({
    noteId: note.id, revision, title: note.title, content: note.content,
    subjectId: note.subjectId, chapterId: note.syllabusLinks.chapterIds[0], heldEdit, noteCount,
  });
  await denied(invoke, 'acknowledge_merged_note', { ...recovery, echo: makeEcho(existingNote, NOTE_REV) }, 'no_fresh_readback');
  // Readback requires no original draft. Retry is tested separately afterwards.
  const read = await invoke('read_verified_note', recovery);
  check(read.revision === NOTE_REV && sameValue(read.note), 'Fresh SQLite proof was not exact');

  const retry = { ...recovery, revision: boot.pending.baselineRevision, draft: structuredClone(APPROVED) };
  const changed = structuredClone(retry);
  changed.draft.content = 'Changed after confirmation';
  await denied(invoke, 'submit_reviewed_note', changed, 'operation_mismatch');
  const repeated = await invoke('submit_reviewed_note', retry);
  check(repeated.noteId === NOTE_ID && repeated.revision === NOTE_REV, 'Exact retry attempted a duplicate');
  await denied(invoke, 'acknowledge_merged_note', { ...recovery, echo: makeEcho(read.note, read.revision) },
    'fixture_merge_evidence_mismatch');

  model = { notes: [read.note, ...model.notes], heldEdit: model.heldEdit };
  view.render(model.notes, model.heldEdit);
  check(view.contains(read.note) && view.heldEdit() === HELD_EDIT && model.notes.length === 2,
    'Verified note and held ordinary edit did not survive the merge');
  await invoke('acknowledge_merged_note', { ...recovery, echo: makeEcho(read.note, read.revision) });
  const postAck = await readHead(invoke, binding);
  check(postAck.revision === NOTE_REV && postAck.pendingOperationId === null && sameSnapshot(postAck.snapshot, workspace),
    'Merge ACK was not independently verified');
  view.status('Verified and saved after merge.');
  await invoke('finish_fixture');
}
