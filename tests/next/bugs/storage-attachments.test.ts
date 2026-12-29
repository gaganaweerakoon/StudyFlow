import assert from 'node:assert/strict';
import test from 'node:test';
import { annotateAttachment } from '../../../src/mobile/standalone/files';
import { empty } from '../../../src/mobile/standalone/model';
import { restore } from '../../../src/mobile/standalone/storage';

const asset = (text: string) => ({
  id: 'same', name: 'same.pdf', ink: [],
  file: 'data:application/pdf;base64,' + btoa('%PDF-1.7\n' + text + '\n%%EOF'),
});
const note = {
  id: 'n', title: 'Note', body: '', subject: '', folder: '', ink: [],
  assets: [asset('first'), asset('second')],
};

test('portable restore rejects duplicate attachment IDs in a note or draft before editing can overwrite bytes', () => {
  for (const changes of [{ notes: [note] }, { draft: note }])
    assert.throws(() => restore(JSON.stringify({ ...empty(), ...changes })), /Duplicate attachment/);
});

test('a note, a second note and its draft may each own an attachment with the same ID', async () => {
  const data = restore(JSON.stringify({
    ...empty(),
    notes: [{ ...note, assets: [asset('first')] }, { ...note, id: 'other', assets: [asset('second')] }],
    draft: { ...note, assets: [asset('draft')] },
  }));
  const text = await Promise.all([...data.notes, data.draft!].map(n => n.assets[0].file.text()));
  assert.deepEqual(text, ['first', 'second', 'draft'].map(name => '%PDF-1.7\n' + name + '\n%%EOF'));
});

test('annotating a legacy local copy with duplicate IDs keeps the other PDF intact', async () => {
  const local = {
    ...note,
    assets: note.assets.map((a, i) => ({ ...a, file: new Blob([String(i)], { type: 'application/pdf' }) })),
  };
  const edited = annotateAttachment(local, local.assets[0], [
    { page: 1, color: '#111111', points: [[10, 20]], width: 2 },
  ]);
  assert.equal(edited.assets[0].ink.length, 1);
  assert.equal(edited.assets[1].ink.length, 0);
  assert.deepEqual(await Promise.all(edited.assets.map(a => a.file.text())), ['0', '1']);
});
