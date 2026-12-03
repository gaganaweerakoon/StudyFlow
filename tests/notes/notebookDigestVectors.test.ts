import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canonicalJson,
  canonicalJsonSha256,
} from '../../src/assistant/pdfNoteContinuation';
import type { NoteItem, Subject } from '../../src/types/studyflow';
import {
  commitNotebookImport,
  NotebookSaveFence,
  prepareNotebookImport,
  reconcilePendingNotebookImport,
  type NotebookImportAttempt,
  type NotebookImportDraft,
  type NotebookImportPort,
} from '../../src/notes/verifiedNotebookImport';
import type { StoredSnapshot } from '../../src/desktop/storage';

type Data = {
  notes: NoteItem[];
  subjects: Subject[];
  auxiliary: { message: string; list: string[] };
};
type Path = ReadonlyArray<string | number>;
type Patch =
  | { kind: 'set'; path: Path; value: unknown }
  | { kind: 'appendCopy'; path: Path }
  | { kind: 'reverseObjectKeys'; path: [] };
type Fixture = {
  schemaVersion: 1;
  vectors: { name: string; valueJson: string; canonicalUtf8: string; sha256: string }[];
  workspace: {
    baseline: Data;
    expectedNote: NoteItem;
    draft: NotebookImportDraft;
    attempt: NotebookImportAttempt;
    readBack: { name: string; revision: number; patches: Patch[]; expected: string }[];
    contentBoundaries: {
      name: string;
      segments: { text: string; repeat: number }[];
      utf8Bytes: number;
      expected: 'verified' | 'invalid_input';
      noteSha256?: string;
    }[];
  };
};

const fixture = JSON.parse(readFileSync(new URL('./notebookDigestVectors.json', import.meta.url), 'utf8')) as Fixture;
assert.equal(fixture.schemaVersion, 1);
const spec = fixture.workspace;
const binding = spec.attempt.binding;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function walk(current: unknown, path: Path): unknown {
  if (!path.length) return current;
  assert.ok(current && typeof current === 'object');
  return walk((current as Record<PropertyKey, unknown>)[path[0]], path.slice(1));
}
function reverseObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseObjectKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseObjectKeys(v)]));
  }
  return value;
}
function applyPatch(data: Data, patch: Patch): Data {
  if (patch.kind === 'reverseObjectKeys') return reverseObjectKeys(data) as Data;
  assert.ok(patch.path.length);
  const parent = walk(data, patch.path.slice(0, -1));
  assert.ok(parent && typeof parent === 'object');
  const key = patch.path.at(-1)!;
  if (patch.kind === 'appendCopy') {
    assert.ok(Array.isArray(parent) && typeof key === 'number');
    parent.push(clone(parent[key]));
  } else {
    (parent as Record<PropertyKey, unknown>)[key] = clone(patch.value);
  }
  return data;
}

// A transparent port intentionally restricted to the real TypeScript contract.
// It serializes JSON to simulate data readback but does not test Tauri/Rust/SQL.
function adapter(start: StoredSnapshot<Data>, pending?: NotebookImportAttempt) {
  let disk = clone(start);
  let marker = pending && clone(pending);
  let localRevision = start.revision;
  const applied: NoteItem[] = [];
  let writes = 0;
  let clears = 0;
  const port: NotebookImportPort<Data> = {
    exclusive: (fn) => fn(),
    writer: {
      exactDurableCas: true,
      getRevision: () => localRevision,
      inspect: async () => clone(disk),
      async saveExact(data) {
        assert.equal(disk.revision, localRevision);
        disk = { revision: ++localRevision, data: clone(data) };
        writes++;
        return localRevision;
      },
      adoptCommittedRevision(expected, received) {
        if (localRevision !== expected) return false;
        localRevision = received;
        return true;
      },
      hasPending: () => false,
      isBusy: () => false,
    },
    saveFence: new NotebookSaveFence(),
    journal: {
      exclusive: async (workspaceId, fn) => {
        assert.equal(workspaceId, binding.workspaceId);
        return fn();
      },
      read: async () => marker ? clone(marker) : null,
      putIfAbsentOrEqual: async (attempt) => {
        if (marker) {
          assert.deepEqual(marker, attempt);
        } else {
          marker = clone(attempt);
        }
        return true;
      },
      clearIfEqualOrAbsent: async (attempt) => {
        assert.deepEqual(marker, attempt);
        clears++;
        marker = undefined;
        return true;
      },
      abandonIfEqualOrAbsent: async () => assert.fail('verification must not abandon'),
      wasAbandoned: async () => false,
    },
    isCurrent: (expected) => expected.workspaceId === binding.workspaceId && expected.generation === binding.generation,
    ordinaryIsDirty: () => false,
    applyVerified: ({ note }) => {
      applied.push(clone(note));
      return true;
    },
  };
  return { port, applied, cleared: () => clears, writes: () => writes, disk: () => clone(disk) };
}

for (const { name, valueJson, canonicalUtf8, sha256 } of fixture.vectors) {
  test(`canonical JSON vector: ${name}`, () => {
    const input = JSON.parse(valueJson);
    assert.deepEqual(Buffer.from(canonicalJson(input), 'utf8'), Buffer.from(canonicalUtf8, 'utf8'));
    assert.equal(digest(canonicalUtf8), sha256); // independent native Node crypto reference
    assert.equal(canonicalJsonSha256(input), sha256);
  });
}

test('real prepare/commit matches the portable baseline hash and exact saved-note fingerprint', async () => {
  const host = adapter({ revision: spec.attempt.expectedRevision, data: spec.baseline });
  const prepared = await prepareNotebookImport(host.port, binding, spec.attempt.operationId, spec.draft);
  assert.deepEqual(prepared, { ok: true, attempt: spec.attempt });
  assert.equal(host.writes(), 0);
  assert.equal(digest(canonicalJson(spec.baseline)), spec.attempt.baselineHash);
  assert.equal(digest(canonicalJson(spec.expectedNote)), spec.attempt.noteHash);
  const committed = await commitNotebookImport(host.port, spec.attempt, spec.draft);
  assert.deepEqual(committed, { ok: true, noteId: spec.expectedNote.id, revision: 8, recovered: false });
  assert.equal(host.writes(), 1);
  assert.deepEqual(host.applied, [spec.expectedNote]);
  assert.deepEqual(host.disk().data.notes, [spec.expectedNote, ...spec.baseline.notes]);
  assert.equal(host.disk().data.notes[0].title, host.disk().data.notes[1].title);
  assert.equal(host.disk().data.notes[0].content, spec.draft.content);
});

for (const { name, revision, patches, expected } of spec.readBack) {
  test(`durable readback vector: ${name}`, async () => {
    const data = clone({ ...spec.baseline, notes: [spec.expectedNote, ...spec.baseline.notes] });
    const host = adapter({ revision, data: patches.reduce(applyPatch, data) }, spec.attempt);
    const found = await reconcilePendingNotebookImport(host.port, binding);
    assert.equal(host.writes(), 0, 'reconcile has no original draft and cannot write');
    if (expected === 'verified') {
      assert.deepEqual(found, { ok: true, noteId: spec.expectedNote.id, revision, recovered: true, status: 'verified' });
      assert.deepEqual(host.applied, [spec.expectedNote]);
      assert.equal(host.cleared(), 1);
      assert.equal(host.port.saveFence.allowsOrdinaryWrite(), true);
    } else {
      assert.deepEqual(found, { ok: false, reason: expected, ordinaryWritesBlocked: true });
      assert.deepEqual(host.applied, []);
      assert.equal(host.cleared(), 0);
      assert.equal(host.port.saveFence.allowsOrdinaryWrite(), false);
    }
  });
}

for (const { name, segments, utf8Bytes, expected, noteSha256 } of spec.contentBoundaries) {
  test(`raw content boundary vector: ${name}`, async () => {
    const content = segments.map(({ text, repeat }) => text.repeat(repeat)).join('');
    assert.equal(Buffer.byteLength(content, 'utf8'), utf8Bytes);
    const draft = { ...spec.draft, content };
    const host = adapter({ revision: spec.attempt.expectedRevision, data: spec.baseline });
    const prepared = await prepareNotebookImport(host.port, binding, spec.attempt.operationId, draft);
    if (expected === 'invalid_input') {
      assert.equal(!prepared.ok && prepared.reason, expected);
      assert.equal(host.writes(), 0);
      return;
    }
    if (!prepared.ok) assert.fail(JSON.stringify(prepared));
    assert.equal(prepared.attempt.noteHash, noteSha256);
    assert.equal(digest(canonicalJson({ ...spec.expectedNote, content })), noteSha256);
    assert.equal((await commitNotebookImport(host.port, prepared.attempt, draft)).ok, true);
    assert.equal(host.writes(), 1);
    assert.equal(host.applied[0].content, content);
  });
}
