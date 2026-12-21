import { bindTurn } from '../contracts/index.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { pages } from '../../../../../tests/pip/evidence/fixtures.mjs';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('./index.ts', import.meta.url))],
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { createLibrary } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const board = pages.filter(p => p.document === 'board-x' && p.revision === '2');
const key = { profile: 'a', id: 'board-x', revision: '2', kind: 'pdf', pageIndex: 3, origin: 'pin' };

function fixture() {
  const source = {
    profile: 'a', revision: '2', extractionVersion: 'v1',
    note: { id: 'board-x', title: 'Physics', content: '  බලය 🧪 ', pdf: { pages: board.map(({text}) => ({text})) } },
  };
  const library = createLibrary(k => source.deleted ? undefined : {
    ...source, printedLabel: board[k.pageIndex]?.printed,
  });
  return { source, ...library };
}

test('preserves blank slots and resolves printed 3 to physical PDF 4', () => {
  const { read } = fixture();
  const results = board.map(p => read({ ...key, pageIndex: p.pdfIndex }));
  assert.deepEqual(results.map(p => p.pdfPage), [1, 2, 3, 4]);
  assert.equal(results[1].status, 'missing');
  assert.equal(results[1].ref, undefined);
  assert.equal(results[0].printedLabel, null);
  const current = results.find(p => p.printedLabel === '3');
  assert.equal(current.ref.pageIndex, 3);
  assert.match(current.text, /53/);
  assert.ok(Object.isFrozen(current.ref));
});

test('note bytes preserve whitespace and Unicode, separate from PDF index zero', () => {
  const { read, bind, source } = fixture();
  const note = { ...key, kind: 'note', pageIndex: 0 };
  const { ref } = read(note);
  assert.equal(ref.end, Buffer.byteLength(source.note.content));
  const page = bind([note]);
  assert.equal(page(ref), source.note.content);
  assert.equal(page(read({ ...key, pageIndex: 0 }).ref), undefined);
  assert.equal(page({ ...ref, origin: 'suggestion' }), undefined);
});

test('rotated graph crops retain distinct coordinates and require region text', () => {
  const { source, read, bind } = fixture();
  source.rotation = 90;
  const [up, down] = pages.filter(p => p.document === 'plots');
  const top = { ...key, crop: [...up.crop] };
  assert.equal(read(top).status, 'missing');
  source.region = up;
  const result = read(top);
  const page = bind([top]);
  top.crop[3] = 1;
  assert.deepEqual(result.key.crop, up.crop);
  assert.equal(result.rotation, 90);
  assert.equal(page(result.ref), up.text);
  source.region = down;
  assert.notEqual(read({ ...key, crop: down.crop }).ref.extraction, result.ref.extraction);
  source.region = up;
  source.rotation = 180;
  assert.equal(page(result.ref), undefined);
  assert.throws(() => read({ ...key, crop: [0, 1, 1, 0] }));
  source.rotation = 45;
  assert.throws(() => read(key));
});

test('duplicate titles, revoked selection and changed extraction cannot redirect a reference', () => {
  const { read, bind, source } = fixture();
  const { ref } = read(key);
  const page = bind([key]);
  for (const patch of [{ id: 'other' }, { revision: '1' }, { profile: 'b' }, { pageIndex: 10 }]) {
    assert.equal(read({ ...key, ...patch }), undefined);
  }
  source.extractionVersion = 'v2';
  assert.equal(page(ref), undefined);
  source.extractionVersion = 'v1';
  source.note = { ...source.note, id: 'other' };
  assert.equal(page(ref), undefined);
  source.note.id = key.id;
  source.deleted = true;
  assert.equal(page(ref), undefined);
});

test('unreliable and malformed text cannot become evidence', () => {
  const { source, read } = fixture();
  for (const bad of [{ text: '�' }, { text: 'ok', unreliableText: true }, { text: String.fromCharCode(0xd800) }]) {
    source.note.pdf.pages[3] = bad;
    assert.equal(read(key).status, 'broken');
    assert.equal(read(key).ref, undefined);
  }
});

test('turn contract resolves UTF-8 slices and rejects stale or split bytes', () => {
  const { read, bind, source } = fixture();
  const note = { ...key, kind: 'note', pageIndex: 0 };
  const ref = { ...read(note).ref, start: 2, end: 5 };
  const request = {
    scope: { profile: 'a', workspaceRevision: '1', epoch: 1, turn: 't',
      expiresAt: 100, transport: 'local', retention: 'temporary' },
    prompt: 'Which letter?', language: 'si', mode: 'source',
    selection: { documents: [ref], preferences: [], live: [] },
  };
  const host = { page: bind([note]), current: () => request, now: () => 1, signal: new AbortController().signal };
  assert.deepEqual(bindTurn(request, host).turn, request);
  ref.end = 4;
  assert.throws(() => bindTurn(request, host));
  ref.end = 5;
  source.note.content = '  අ';
  assert.throws(() => bindTurn(request, host));
});
