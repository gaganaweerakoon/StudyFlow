// Synthetic renderer only. It is not the StudyFlow Notes editor or provider.
export const OPERATION = 'fixture-reviewed-pdf-note-0001';
export const NOTE_ID = 'notebook-import-' + OPERATION;
export const TITLE = 'එකම මාතෘකාව · Café';
export const RAW_BODY = ' \t# අධ්‍යයන සටහන\r\n\r\nසිංහල ක\u200d්‍රමය / ක්\u200cරමය\nNFD: Cafe\u0301\rLast line  \n';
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
  const { binding, phase, workspace } = boot;
  check(binding?.workspaceId && binding.generation === 1, 'Wrong synthetic scope');
  const saved = workspace.notes;
  check(Array.isArray(saved) && saved.some(note => note.id === CHECKED_OTHER && note.title === TITLE),
    'Unrelated same-title note missing');
  // This app deliberately registers no ordinary writer, even at the current revision.
  await denied(invoke, 'save_snapshot', { document: 'workspace', revision: boot.revision, data: workspace },
    'ordinary_workspace_save_disabled_for_fixture');

  if (phase === 'interrupt') {
    check(boot.revision === 1 && !boot.pending && saved.length === 1, 'Not a clean fixture');
    const confirmed = { binding, revision: 1, operation: OPERATION, draft: structuredClone(APPROVED) };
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
  const verifiedCount = saved.filter(note => note.id === NOTE_ID).length;
  check(boot.revision === 2 && verifiedCount === 1 && sameValue(existingNote), 'Reopen lost the exact committed note');
  if (phase === 'reopen') {
    check(!boot.pending, 'Acknowledged receipt unexpectedly pending on third process');
    view.render(saved, '');
    check(view.contains(existingNote), 'Reopened renderer did not show exact persisted note');
    view.status('Reopened with one verified note and no pending receipt.');
    await invoke('finish_fixture');
    return;
  }

  check(phase === 'resume' && boot.pending?.operationId === OPERATION && boot.pending?.baselineRevision === 1,
    'Startup did not discover the pending receipt');
  // Model represents the not-yet-verified renderer state. It must not promote
  // the pending note or discard an unrelated local edit until fresh proof.
  let model = { notes: saved.filter(note => note.id !== NOTE_ID), heldEdit: HELD_EDIT };
  view.render(model.notes, model.heldEdit);
  check(!view.contains(existingNote), 'Pending note became visible before readback');
  view.status('Recovering the pending save; no save receipt yet.');
  const recovery = { binding, operation: boot.pending.operationId };
  const makeEcho = (note, revision, heldEdit = model.heldEdit, noteCount = model.notes.length) => ({
    noteId: note.id, revision, title: note.title, content: note.content,
    subjectId: note.subjectId, chapterId: note.syllabusLinks.chapterIds[0], heldEdit, noteCount,
  });
  await denied(invoke, 'acknowledge_merged_note', { ...recovery, echo: makeEcho(existingNote, 2) }, 'no_fresh_readback');
  // Readback requires no original draft. Retry is tested separately afterwards.
  const read = await invoke('read_verified_note', recovery);
  check(read.revision === 2 && sameValue(read.note), 'Fresh SQLite proof was not exact');

  const retry = { ...recovery, revision: boot.pending.baselineRevision, draft: structuredClone(APPROVED) };
  const changed = structuredClone(retry);
  changed.draft.content = 'Changed after confirmation';
  await denied(invoke, 'submit_reviewed_note', changed, 'operation_mismatch');
  const repeated = await invoke('submit_reviewed_note', retry);
  check(repeated.noteId === NOTE_ID && repeated.revision === 2, 'Exact retry attempted a duplicate');
  await denied(invoke, 'acknowledge_merged_note', { ...recovery, echo: makeEcho(read.note, read.revision) },
    'fixture_merge_evidence_mismatch');

  model = { notes: [read.note, ...model.notes], heldEdit: model.heldEdit };
  view.render(model.notes, model.heldEdit);
  check(view.contains(read.note) && view.heldEdit() === HELD_EDIT && model.notes.length === 2,
    'Verified note and held ordinary edit did not survive the merge');
  await invoke('acknowledge_merged_note', { ...recovery, echo: makeEcho(read.note, read.revision) });
  view.status('Verified and saved after merge.');
  await invoke('finish_fixture');
}
