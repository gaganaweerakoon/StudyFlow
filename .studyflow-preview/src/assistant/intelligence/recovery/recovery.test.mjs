import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startTurn } from '../controller/index.ts';

const require = createRequire(import.meta.url);
const wasm = () => require.resolve('sql.js/dist/sql-wasm.wasm');
const bundle = await build({
  stdin: { resolveDir: fileURLToPath(new URL('.', import.meta.url)), contents: `
    export * from './index';
    export { snapshotWriter } from '../../../desktop/storage';
    export { createSqliteExport } from '../../../desktop/databaseExport';
    export { inspectSqliteDatabaseBytes } from '../../../desktop/databaseImport';
    export { wipeWorkspace } from '../../../desktop/wipeWorkspace';
    export { sanitizeWorkspaceForBackup, buildRestoredWorkspaceSnapshot } from '../../../integrations/googleDrive/serializer';
    export { canonicalJsonSha256 } from '../../../domain/canonicalJson';
  ` },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{ name: 'local-sql', setup(b) {
    b.onResolve({ filter: /^sql\.js$/ }, () => ({ path: pathToFileURL(require.resolve('sql.js')).href, external: true }));
  } }],
});
const { previewRecovery, commitRecovery, project, readRecovery, snapshotWriter, createSqliteExport,
  inspectSqliteDatabaseBytes, wipeWorkspace, sanitizeWorkspaceForBackup, buildRestoredWorkspaceSnapshot,
  canonicalJsonSha256 } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const profile = 'synthetic';
const q = (value, unit = 'mol/L/s') => ({ value, unit, confirmed: true });
const problem = { equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
  initial: q('0.80', 'mol/L'), final: q('0.20', 'mol/L'), elapsed: q('4', 's') };
const pair = normalized => ({ disappearance: q('0.15'), normalized: q(normalized) });
const record = (id, parents = [], assisted = false) => ({
  kind: 'record', key: null, attempt: { id, subject: 'chem', parents, assisted, places: null,
    problem, submission: pair('0.075') },
});
const op = (expectedRevision, change) => ({ operation: 'op-' + expectedRevision, profile, expectedRevision, change });
const first = op(7, record('a'));
const workspace = () => ({ subjects: [{ id: 'chem', chapters: [] }], sessions: [], tasks: [], goals: [], notes: [],
  preferences: {}, quizzes: [{ id: 'existing', scoring: 'exact-v1' }], pipWriteReceipts: { old: { summary: 'ok' } } });

function approve(operation, data, retention = 'normal') {
  const plan = previewRecovery(data.pipRecovery, operation, data.previousWorkspace?.pipRecovery);
  const revision = String(operation.expectedRevision);
  const target = { profile, id: plan.target, revision };
  const request = {
    scope: { profile, workspaceRevision: revision, epoch: 1, turn: 'turn', expiresAt: 100, transport: 'local', retention },
    prompt: 'Check rates', mode: 'source', language: 'en',
    selection: { documents: [], preferences: [], live: [{ ...target, subject: 'chem' }] },
  };
  const control = new AbortController();
  const turn = startTurn({ scope: () => request.scope, now: () => 1, signal: control.signal,
    permittedSources: () => ({ study: true }), current: () => request, page: () => undefined, reviewed: () => false });
  const token = retention === 'normal' && turn.approve({ operation: operation.operation,
    target, subject: 'chem', diff: plan.diff, expiresAt: 90 }, 80);
  return { turn, token, control };
}

function store(failure = '', data = workspace(), revision = 7) {
  let disk = { revision, data };
  let writes = 0;
  const writer = snapshotWriter('workspace', revision, {
    async load() {
      if (writes && failure === 'unreadable') throw Error('interruption');
      return structuredClone(disk);
    },
    async save(name, revision, data) {
      assert.equal(name, 'workspace');
      assert.equal(disk.revision, revision);
      writes++;
      if (failure === 'before') throw Error('low disk');
      disk = { revision: revision + 1, data: JSON.parse(JSON.stringify(data)) };
      if (failure === 'after') throw Error('lost acknowledgement');
      return disk.revision;
    },
  });
  return { writer, read: () => structuredClone(disk), writes: () => writes };
}

test('commit and lost acknowledgement both recover one receipt and preserve unrelated history', async () => {
  for (const failure of ['', 'after']) {
    const db = store(failure);
    const grant = approve(first, db.read().data);
    const run = () => commitRecovery(db.writer, first, grant, () => true);
    const result = await run();
    assert.equal(result.receipt.revision, 8);
    assert.equal(db.writer.getRevision(), 8);
    assert.equal((await run()).kind, 'duplicate');
    assert.equal(db.writes(), 1);
    assert.deepEqual(db.read().data.quizzes, workspace().quizzes);
    assert.deepEqual(db.read().data.pipWriteReceipts, workspace().pipWriteReceipts);
    assert.throws(() => previewRecovery(db.read().data.pipRecovery, op(7, record('b'))), /conflict/);
  }
});

test('no optimistic success on interrupted save, fence on unknown readback', async () => {
  for (const stage of ['before', 'unreadable']) {
    const db = store(stage);
    await assert.rejects(commitRecovery(db.writer, first, approve(first, db.read().data), () => true));
    assert.equal(db.writer.isFenced(), stage === 'unreadable');
    if (stage === 'before') assert.deepEqual(db.read().data, workspace());
    else {
      await assert.rejects(db.writer.save(workspace()));
      assert.equal(project(db.read().data.pipRecovery).length, 1);
    }
  }
});

test('stale revision, tampered preview, temporary, cancelled and revoked approval never dispatch', async () => {
  const db = store();
  for (const kind of ['stale', 'tamper', 'temporary', 'abort', 'revoke']) {
    const operation = structuredClone(first);
    if (kind === 'stale') operation.expectedRevision--;
    const grant = approve(operation, db.read().data, kind === 'temporary' ? 'temporary' : 'normal');
    if (kind === 'abort') grant.control.abort();
    if (kind === 'tamper') operation.change.attempt.assisted = true;
    let checks = 0;
    await assert.rejects(commitRecovery(db.writer, operation, grant, () => kind !== 'revoke' || ++checks < 2));
  }
  assert.equal(db.writes(), 0);
});

test('freeze descendants across reload, preserve decisions and rebuild eligible results only', () => {
  let data;
  let version = 10;
  function apply(change) {
    data = JSON.parse(JSON.stringify(previewRecovery(data, op(version++, change)).next));
  }
  apply(record('a'));
  apply(record('child', ['a'], true));
  apply(record('leaf', ['child']));
  apply(record('unrelated'));
  apply({ kind: 'challenge', id: 'a' });
  assert.deepEqual(project(data).map(x => x.id), ['unrelated']);
  assert.throws(() => apply({ kind: 'correct', id: 'a', key: pair('0.095') }));
  apply({ kind: 'correct', id: 'a', key: pair('0.075') });
  assert.equal(data.entries[0].history.length, 2);
  assert.equal(project(data).filter(r => !r.assisted).length, 3);
  apply({ kind: 'erase', id: 'a' });
  assert.deepEqual(data.entries.map(row => row.id), ['unrelated']);
  assert.equal(previewRecovery(data, op(10, record('a'))).kind, 'duplicate');
  assert.throws(() => apply(record('bad', ['missing'])));
});

test('wrong key holds a criterion, correction retains original and does not replace the submission', () => {
  const data = previewRecovery(undefined, op(7, { ...record('a'), key: pair('0.095') })).next;
  assert.deepEqual(project(data), []);
  const corrected = previewRecovery(data, op(8, { kind: 'correct', id: 'a', key: pair('0.075') })).next;
  assert.equal(corrected.entries[0].history[0].decision.normalized.status, 'hold');
  assert.equal(project(corrected)[0].score, 2);
  assert.deepEqual(corrected.entries[0].submission, data.entries[0].submission);
});

test('SQLite v1 round trip, legacy rollback, fingerprint, local-only boundary', async () => {
  const old = workspace();
  const saved = { ...old, pipRecovery: previewRecovery(undefined, first).next };
  assert.notEqual(canonicalJsonSha256(old), canonicalJsonSha256(saved));
  for (const source of [saved, old]) {
    const bytes = await createSqliteExport(source, wasm);
    const copy = await inspectSqliteDatabaseBytes(bytes, 'synthetic.sqlite', { locateWasm: wasm });
    assert.deepEqual(project(copy.workspace.pipRecovery), project(source.pipRecovery));
    assert.deepEqual(copy.workspace.pipRecovery, source.pipRecovery);
  }
  const cloud = sanitizeWorkspaceForBackup(saved);
  assert.ok(!('pipRecovery' in cloud));
  const restored = buildRestoredWorkspaceSnapshot({ ...cloud, pipRecovery: saved.pipRecovery }, saved);
  assert.ok(!restored.pipRecovery);
  assert.deepEqual(restored.previousWorkspace.pipRecovery, saved.pipRecovery);
  const damaged = structuredClone(saved.pipRecovery);
  damaged.entries[0].disputed = true;
  assert.throws(() => readRecovery(damaged));
});

test('reviewed erasure and Study Data reset cover rollback, leaving unrelated data intact', async () => {
  const ledger = previewRecovery(undefined, first).next;
  const rollback = previewRecovery(ledger, op(8, record('child', ['a']))).next;
  const data = { ...workspace(), pipRecovery: ledger, previousWorkspace: { ...workspace(), pipRecovery: rollback } };
  const erase = op(9, { kind: 'erase', id: 'a' });
  const preview = previewRecovery(ledger, erase, rollback);
  assert.deepEqual(JSON.parse(preview.diff).removedFromRollback, ['a', 'child']);
  const db = store('', data, 9);
  await commitRecovery(db.writer, erase, approve(erase, data), () => true);
  const saved = db.read().data;
  assert.deepEqual(saved.pipRecovery.entries, []);
  assert.deepEqual(saved.previousWorkspace.pipRecovery.entries, []);
  assert.deepEqual(saved.previousWorkspace.quizzes, workspace().quizzes);
  const cleared = wipeWorkspace(data, 'study');
  assert.equal(cleared.pipRecovery, undefined);
  assert.equal(cleared.previousWorkspace.pipRecovery, undefined);
  assert.deepEqual(wipeWorkspace(data, 'tasks').pipRecovery, ledger);
});

test('restored workspace rejects old approval, permits fresh revision after SQLite revision reset', async () => {
  const old = workspace();
  const stale = approve(first, old);
  const newer = { ...old, pipRecovery: previewRecovery(undefined, op(91, record('restored'))).next };
  const db = store('', newer, 1);
  await assert.rejects(commitRecovery(db.writer, first, stale, () => true));
  const sameRevision = store('', newer, 7);
  await assert.rejects(commitRecovery(sameRevision.writer, first, stale, () => true), /Unapproved/);
  assert.equal(sameRevision.writes(), 0);
  const fresh = op(1, record('fresh'));
  await commitRecovery(db.writer, fresh, approve(fresh, newer), () => true);
  assert.equal(db.writes(), 1);
  assert.equal(project(db.read().data.pipRecovery).length, 2);
  newer.pipRecovery.fingerprint = 'bad';
  await assert.rejects(createSqliteExport(newer, wasm));
  await assert.rejects(createSqliteExport({ ...old, previousWorkspace: newer }, wasm));
});

test('local preference round trip through reopened SQLite, old backup and cloud isolation', async () => {
  const saved = workspace();
  const memory = { general: 'Check units', 'subject:profile:chem': 'Explain in Sinhala' };
  saved.preferences = { pipMemoryEnabled: true, pipMemory: memory };
  const bytes = await createSqliteExport(saved, wasm);
  const reopen = async data => (await inspectSqliteDatabaseBytes(data, 'synthetic.sqlite', { locateWasm: wasm })).workspace;
  const recovered = await reopen(bytes);
  assert.deepEqual(recovered.preferences.pipMemory, memory);
  assert.deepEqual((await reopen(await createSqliteExport(recovered, wasm))).preferences.pipMemory, memory);
  assert.equal((await reopen(await createSqliteExport(workspace(), wasm))).preferences.pipMemory, undefined);
  const cloud = sanitizeWorkspaceForBackup(saved);
  assert.ok(!JSON.stringify(cloud).includes('Explain in Sinhala'));
  const other = { ...cloud, preferences: { ...cloud.preferences, pipMemory: { general: 'Other profile' } } };
  assert.deepEqual(buildRestoredWorkspaceSnapshot(other, saved).preferences.pipMemory, memory);
  await assert.rejects(reopen(bytes.slice(0, 80)));
  assert.deepEqual((await reopen(bytes)).preferences.pipMemory, memory);
});
