import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { HELD_EDIT, NOTE_ID, OPERATION, RAW_BODY, TASK_MEMO, TITLE, runFixture } from '../frontend/flow.mjs';
import { decodeHead, requestAt, writeAndVerify } from '../frontend/wire.mjs';

const note = {
  id: NOTE_ID, title: TITLE, content: RAW_BODY, subjectId: 'synthetic-subject',
  syllabusLinks: { chapterIds: ['chapter-a'] },
};
const unrelated = { id: 'existing-same-title', title: TITLE, content: 'Unrelated same-title note' };
const binding = Object.freeze({ workspaceId: '0123456789abcdef'.repeat(2), generation: 1 });
const ordinary = 'fixture_save_wire_ordinary';
const wireRead = 'fixture_read_sqlite_head';
const defaultView = phase => ({
  notes: phase === 'interrupt' ? [unrelated] : [note, unrelated],
  subjects: [{ id: 'synthetic-subject' }],
  tasks: [{ id: 'unrelated-task', done: phase === 'wire-reopen', ...(phase === 'interrupt' ? {} : { memo: TASK_MEMO }) }],
  unrelatedAmount: 0.09274584338014791,
});
const wrap = (revision, snapshot, pendingOperationId = null) => ({
  version: 1, binding, revision,
  // Simulate actual storage reformatting rather than echoing the request.
  snapshotJson: JSON.stringify(snapshot), pendingOperationId,
});

function bridge(phase, options = {}) {
  const statuses = [];
  const calls = [];
  let latestNotes = [];
  let latestEdit = '';
  let proof = false;
  let ack = false;
  let exactReopen = false;
  let writes = 0;
  let revision = phase === 'interrupt' ? 1 : (phase === 'wire-reopen' ? 4 : 3);
  let snapshot = defaultView(phase);
  let pending = phase === 'resume' ? OPERATION : null;
  return {
    statuses, calls,
    writes: () => writes,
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
          return { phase, binding, revision,
            pending: pending ? { operationId: OPERATION, baselineRevision: 2 } : null,
          };
        case wireRead: {
          if (args.binding.workspaceId !== binding.workspaceId || args.binding.generation !== 1) throw new Error('stale_workspace');
          const raw = wrap(revision, snapshot, options.ackRetainsPending && ack ? OPERATION : pending);
          if (options.wrongReadAfterOrdinary && writes) {
            raw.snapshotJson = raw.snapshotJson.replace('unrelated-task', 'changed-task');
          }
          return raw;
        }
        case 'save_snapshot':
          assert.equal(args.document, 'workspace');
          throw new Error('ordinary_workspace_save_disabled_for_fixture');
        case ordinary: {
          if (phase === 'wire-reopen' || (phase === 'reopen' && !exactReopen) || (phase === 'resume' && ack)) {
            throw new Error('fixture_ordinary_phase_not_allowed');
          }
          const { request } = args;
          assert.equal(request.version, 1);
          if (request.binding.workspaceId !== binding.workspaceId || request.binding.generation !== 1) {
            throw new Error('stale_workspace');
          }
          if (request.snapshotJson.includes('"notes":[],"notes":[]')) throw new Error('invalid_wire_snapshot');
          if (request.revision !== revision) throw new Error('stale_revision');
          if (pending) throw new Error('pending_verification');
          snapshot = JSON.parse(request.snapshotJson);
          revision++;
          writes++;
          return options.badAck ? { version: 1, binding: { ...binding, generation: 2 }, revision }
            : { version: 1, binding, revision };
        }
        case 'submit_reviewed_note':
          assert.equal(args.operation, OPERATION);
          assert.equal(args.revision, 2);
          if (args.binding.generation !== 1) throw new Error('stale_workspace');
          if (args.draft.destination.chapterId !== 'chapter-a') throw new Error('invalid_destination');
          if (phase === 'interrupt') throw new Error('simulated_host_terminated');
          if (args.draft.content !== RAW_BODY) throw new Error('operation_mismatch');
          return { noteId: NOTE_ID, revision: 3 };
        case 'read_verified_note':
          assert.deepEqual(Object.keys(args).sort(), ['binding', 'operation']);
          assert.deepEqual(latestNotes, [unrelated]);
          assert.equal(latestEdit, HELD_EDIT);
          proof = true;
          return { note: options.corruptProof ? { ...note, content: RAW_BODY.replaceAll('\r', '') } : note, revision: 3 };
        case 'acknowledge_merged_note':
          if (!proof) throw new Error('no_fresh_readback');
          if (args.echo.noteCount !== 2) throw new Error('fixture_merge_evidence_mismatch');
          assert.deepEqual(latestNotes, [note, unrelated]);
          assert.equal(latestEdit, HELD_EDIT);
          assert.deepEqual(args.echo, {
            noteId: NOTE_ID, revision: 3, title: TITLE, content: RAW_BODY, subjectId: 'synthetic-subject',
            chapterId: 'chapter-a', heldEdit: HELD_EDIT, noteCount: 2,
          });
          if (options.ackTimeout) throw new Error('mock_ack_timeout');
          ack = true;
          pending = null;
          return;
        case 'verify_exact_reopen':
          assert.equal(phase, 'reopen');
          assert.equal(revision, 3);
          assert.deepEqual(latestNotes, [note, unrelated]);
          exactReopen = true;
          return;
        case 'finish_fixture':
          assert.deepEqual(latestNotes, [note, unrelated]);
          assert.ok(phase === 'wire-reopen' || exactReopen || ack);
          return;
        default:
          assert.fail(command);
      }
    },
  };
}

test('ordinary edit is verified before submit; interrupted phase never promotes the lost note ACK', async () => {
  const mock = bridge('interrupt');
  await assert.rejects(runFixture(mock.invoke, mock.view), /simulated_host_terminated/);
  assert.equal(mock.writes(), 1);
  assert.deepEqual(mock.calls, ['fixture_boot', wireRead, 'save_snapshot', wireRead, ordinary, ordinary,
    ordinary, wireRead, ordinary, 'submit_reviewed_note', 'submit_reviewed_note', 'submit_reviewed_note']);
  assert.deepEqual(mock.statuses, ['Sending the explicitly approved synthetic note; no save receipt yet.']);
});
test('pending native fence refuses ordinary save; fresh proof precedes merge and independent ACK readback', async () => {
  const mock = bridge('resume');
  await runFixture(mock.invoke, mock.view);
  assert.equal(mock.writes(), 0);
  assert.deepEqual(mock.calls, ['fixture_boot', wireRead, 'save_snapshot', ordinary, wireRead, 'acknowledge_merged_note',
    'read_verified_note', 'submit_reviewed_note', 'submit_reviewed_note', 'acknowledge_merged_note',
    'acknowledge_merged_note', wireRead, 'finish_fixture']);
  assert.deepEqual(mock.statuses, ['Recovering the pending save; no save receipt yet.', 'Verified and saved after merge.']);
});
test('corrupt proof, missing ACK, or a still-fenced fresh head never reports success', async () => {
  for (const [options, pattern] of [[{ corruptProof: true }, /proof was not exact/],
    [{ ackTimeout: true }, /mock_ack_timeout/], [{ ackRetainsPending: true }, /ACK was not independently verified/]]) {
    const mock = bridge('resume', options);
    await assert.rejects(runFixture(mock.invoke, mock.view), pattern);
    assert.equal(mock.calls.includes('finish_fixture'), false);
    assert.equal(mock.statuses.some(text => /Verified and saved/.test(text)), false);
  }
});
test('third process independently proves the exact note before permitting the guarded post-note edit', async () => {
  const mock = bridge('reopen');
  await runFixture(mock.invoke, mock.view);
  assert.equal(mock.writes(), 1);
  assert.deepEqual(mock.calls, ['fixture_boot', wireRead, 'save_snapshot', ordinary, 'verify_exact_reopen',
    ordinary, wireRead, ordinary, 'finish_fixture']);
});
test('fourth process sees exact note plus post-note edit and cannot make another ordinary write', async () => {
  const mock = bridge('wire-reopen');
  await runFixture(mock.invoke, mock.view);
  assert.equal(mock.writes(), 0);
  assert.deepEqual(mock.calls, ['fixture_boot', wireRead, 'save_snapshot', ordinary, 'finish_fixture']);
});
test('invalid typed ACK or ACK with changed fresh snapshot is never promoted', async () => {
  for (const [options, pattern] of [[{ badAck: true }, /Invalid typed ordinary ACK/],
    [{ wrongReadAfterOrdinary: true }, /Ordinary write was not independently verified/]]) {
    const mock = bridge('reopen', options);
    await assert.rejects(runFixture(mock.invoke, mock.view), pattern);
    assert.equal(mock.writes(), 1);
    assert.deepEqual(mock.statuses, []);
    assert.equal(mock.calls.includes('finish_fixture'), false);
  }
});
test('wire decoder rejects unknown/native-invalid lineage and operation IDs and nonnumeric revisions', () => {
  const valid = wrap(3, defaultView('resume'), OPERATION);
  for (const raw of [
    { ...valid, binding: { ...binding, workspaceId: binding.workspaceId + '\n' } },
    { ...valid, binding: { ...binding, workspaceId: binding.workspaceId.toUpperCase() } },
    { ...valid, pendingOperationId: OPERATION + '\n' }, { ...valid, pendingOperationId: 'short' },
    { ...valid, revision: '3' }, { ...valid, unknown: true }, { ...valid, snapshotJson: 'null' },
  ]) assert.throws(() => decodeHead(raw, binding), /Invalid/);
});
test('ordinary lane refuses pending head before invocation; snapshots and revisions stay pinned', async () => {
  const head = decodeHead(wrap(3, defaultView('resume'), OPERATION), binding);
  await assert.rejects(writeAndVerify(() => assert.fail('must not dispatch'), head, head.snapshot), /blocked/);
  const request = requestAt(head, JSON.stringify(head.snapshot));
  assert.throws(() => { request.binding.generation = 2; }, /read only/);
  assert.throws(() => { request.revision = 4; }, /read only/);
});

test('every PowerShell phase is accepted by the actual Rust CLI and round-trips its profile name', async () => {
  const [launcher, host] = await Promise.all([
    readFile(new URL('./run-windows.ps1', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.rs', import.meta.url), 'utf8'),
  ]);
  const phases = [...launcher.matchAll(/^\s*Invoke-Phase -Phase '([a-z-]+)' -ExpectedExit \d+/gm)]
    .map(([, phase]) => phase);
  assert.deepEqual(phases, ['interrupt', 'resume', 'reopen', 'wire-reopen']);
  const cli = /let phase = match arguments\[2\]\.as_str\(\) \{([\s\S]*?)\n\s*\};/.exec(host)?.[1];
  const names = /impl Phase \{([\s\S]*?)^}/m.exec(host)?.[1];
  assert.ok(cli && names, 'Actual Rust CLI parser and phase-name mapping must be inspectable');
  const cliArms = [...cli.matchAll(/"([a-z-]+)"\s*=>\s*Phase::(\w+)/g)];
  assert.deepEqual(cliArms.map(([, phase]) => phase).sort(), [...phases].sort());
  assert.match(cli, /_\s*=>\s*return Err\("invalid fixture phase"/);
  const roundTrip = new Map([...names.matchAll(/Self::(\w+)\s*=>\s*"([a-z-]+)"/g)]
    .map(([, variant, phase]) => [variant, phase]));
  for (const [, phase, variant] of cliArms) {
    assert.equal(roundTrip.get(variant), phase, 'Rust phase must match its profile and marker name');
  }
});
