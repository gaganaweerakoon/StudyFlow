import test from 'node:test';
import assert from 'node:assert/strict';
import { files, fromPhone, toPhone } from '../../../src/companion/desktopRecords.ts';
import { encodeRecords } from '../../../src/companion/records.ts';
import { removeAttachment } from '../../../src/mobile/standalone/files.ts';
import { empty, put } from '../../../src/mobile/standalone/model.ts';

globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
    this.onload();
  }
};
const desktop = {
  tasks: [], sessions: [], subjects: [], goals: [], notes: [], folders: [],
  exams: [], quizzes: [], flashcards: [], decks: [], focusHistory: [],
};
const asset = id => ({
  id, name: 'same.pdf', file: new Blob(['%PDF-1.6\n' + id + '\n%%EOF'], { type: 'application/pdf' }),
  ink: [{ page: 1, points: [[1, 2]], color: '#000000', width: 1 }],
});
const note = {
  id: 'note', title: 'Document', body: '', folder: '', subject: '', ink: [],
  assets: [asset('first'), asset('second')],
  sync: {
    tags: ['study'],
    pdfMarks: [{ page: 1, kind: 'ink', points: [[3, 4]] }],
    pdfHighlights: [{ id: 'quote', page: 1, excerpt: 'First only', note: '', color: 'sky' }],
  },
};
const workspace = () => fromPhone(desktop, { ...empty(), notes: [note] });

test('replacing PDF bytes in Windows cannot copy Android drawing strokes onto another file', async () => {
  const [original] = (await workspace()).notes;
  assert.deepEqual(files({ ...original, pdf: { ...original.pdf, name: 'renamed.pdf' } })[0].ink, note.assets[0].ink);
  const replacement = { ...original, pdf: { ...original.pdf, data: btoa('%PDF-1.6\nother\n%%EOF') } };
  const [first, second] = files(replacement);
  assert.deepEqual(first.ink, []);
  assert.deepEqual(second.ink, note.assets[1].ink);
});

test('removing the primary PDF on Android never moves Windows annotations to another document', async () => {
  const pc = await workspace();
  const phone = toPhone(pc);
  const [draft] = phone.notes;
  const remove = target => removeAttachment(draft, target);
  const kept = remove(draft.assets[1]);
  assert.deepEqual(kept.sync, note.sync);
  const edited = remove(draft.assets[0]);
  const proposal = { ...phone, notes: put(phone.notes, edited) };
  const result = await fromPhone(pc, proposal);
  const [saved] = result.notes;
  assert.deepEqual(saved.pdf.marks, []);
  assert.deepEqual(saved.pdfHighlights, []);
  assert.deepEqual(saved.tags, note.sync.tags);
  assert.deepEqual(files(saved)[0].ink, note.assets[1].ink);
  assert.equal(saved.phonePdfId, 'second');
  assert.deepEqual(JSON.parse(await encodeRecords(toPhone(result))), JSON.parse(await encodeRecords(proposal)));
});

test('removing the second PDF preserves primary marks, deleting the last removes only its metadata', async () => {
  const pc = await workspace();
  const phone = toPhone(pc);
  const [original] = phone.notes;
  const firstOnly = removeAttachment(original, original.assets[1]);
  const withPrimary = await fromPhone(pc, { ...phone, notes: [firstOnly] });
  assert.deepEqual(withPrimary.notes[0].pdf.marks, note.sync.pdfMarks);
  assert.deepEqual(withPrimary.notes[0].pdfHighlights, note.sync.pdfHighlights);
  assert.deepEqual(files(withPrimary.notes[0])[0].ink, note.assets[0].ink);
  const withoutPdf = removeAttachment(firstOnly, firstOnly.assets[0]);
  const after = await fromPhone(withPrimary, { ...phone, notes: [withoutPdf] });
  assert.equal(after.notes[0].pdf, undefined);
  assert.deepEqual(after.notes[0].pdfHighlights, []);
  assert.deepEqual(toPhone(after).notes[0].sync, { tags: ['study'] });
  // A note without any other extension fields must not regain old marks
  // through the phone's ordinary "preserve sync fields" update helper.
  const simple = { ...firstOnly, sync: { pdfMarks: note.sync.pdfMarks } };
  const [saved] = put([simple], removeAttachment(simple, simple.assets[0]));
  assert.equal(saved.sync, undefined);
});
