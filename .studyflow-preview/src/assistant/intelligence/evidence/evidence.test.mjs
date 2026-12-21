import { build } from 'esbuild';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pages } from '../../../../../tests/pip/evidence/fixtures.mjs';

const dir = fileURLToPath(new URL('.', import.meta.url));
const bundle = await build({
  stdin: { resolveDir: dir, contents: "export * from './index'; export * from '../../commandSources'" },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { commandEvidence, commandReview, emptyReview, choice, identity, selectEvidence, explain } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

function book(id, ids) {
  return { id, updatedAt: 'v1', title: 'Reference', subjectId: 'physics', content: '',
    pdf: { pages: ids.map(key => ({ text: pages.find(p => p.id === key).text })) } };
}
const board = book('current', ['cover', 'blank', 'intro', 'current']);
const cart = book('cart', ['mass', 'acc', 'law']);
const scope = { scope: { subjectId: 'physics' } };
const check = () => {};
const select = (review, topic = 'force', notes = [cart]) => selectEvidence('demo', notes, review, topic, check);
const open = (...notes) => ({ ...emptyReview(), documents: notes.map(choice) });

test('both entry points retain pins on topic change without promoting zero hits', () => {
  const review = open(cart);
  const initial = select(review);
  assert.equal(initial.pins.length, 0);
  assert.equal(initial.suggestions[0].key.pageIndex, 2);
  review.pins = [identity(initial.suggestions[0].key)];
  const fromChat = commandReview([cart], scope, cart.id, review);
  const result = commandEvidence('demo', [cart], fromChat, 'quasar', check);
  assert.deepEqual(result.pins, select(review).pins);
  assert.equal(result.suggestions.length, 0);
  assert.equal(result.others.length, 2);
  assert.equal(selectEvidence('other', [cart], review, 'force', check).pins.length, 0);
});

test('duplicate titles, conflicting schemes, blank pages and exact byte spans', () => {
  const other = book('other', ['other', 'old']);
  const notes = [other, board];
  const review = commandReview(notes, scope, board.id, emptyReview());
  const result = select(review, 'Board X current physics', notes);
  const [hit] = result.suggestions;
  assert.equal(hit.pdfPage, 4);
  assert.match(hit.text, /53/);
  assert.equal(hit.ref.end, Buffer.byteLength(hit.text));
  assert.ok(result.gaps.some(s => s.includes('page 2')));
  assert.ok([...result.suggestions, ...result.others].every(p => p.key.id === board.id));
  assert.deepEqual(commandReview(notes, { scope: { subjectId: 'biology' } }, board.id, review).documents, []);
});

test('checked derivation requires the selected law as well as both measurements', () => {
  const review = open(cart);
  const { suggestions, others } = select(review);
  review.pins = others.map(p => identity(p.key));
  const gap = explain(select(review).pins, 'derivation', 'Net force');
  assert.match(gap.gaps.join(' '), /force law/);
  assert.ok(gap.claims.every(c => !c.text.includes('6 N')));
  review.pins.push(identity(suggestions[0].key));
  const ready = explain(select(review).pins, 'derivation', 'Net force');
  assert.deepEqual(ready.gaps, []);
  assert.match(ready.claims[0].text, /= 6 N$/);
  assert.deepEqual(ready.claims[0].pages.map(p => p.pdfPage), [1, 2, 3]);
});

test('revocation, ambiguous identities, deleted and revised sources fail closed', () => {
  const review = open(cart);
  review.pins = select(review).suggestions.map(p => identity(p.key));
  for (const notes of [[], [cart, cart], [{ ...cart, updatedAt: 'changed' }]]) {
    const result = select(review, 'force', notes);
    assert.ok(result.gaps.length);
    assert.equal(result.pins.length + result.suggestions.length + result.others.length, 0);
  }
  assert.throws(() => selectEvidence('demo', [cart], review, 'force', () => { throw Error('expired'); }), /expired/);
});

test('hostile source stays verbatim, never an action or executable markup', () => {
  const note = book('note', ['note']);
  const review = open(note);
  const [page] = select(review, '', [note]).others;
  assert.ok(page.ref.end > page.text.length);
  for (const mode of ['source', 'broader', 'derivation']) {
    const result = explain([page], mode, 'summary');
    assert.deepEqual(result.claims, [{ text: page.text, pages: [page] }]);
    assert.deepEqual(Object.keys(result).sort(), ['claims', 'gaps']);
  }
});

test('keyboard citation focus, hostile markup and narrow viewport', {
  skip: !process.env.PIP_DRIVER || !process.env.PIP_CHROMIUM,
}, async () => {
  const { chromium } = await import(process.env.PIP_DRIVER + '/index.mjs');
  const ui = await build({
    stdin: { resolveDir: dir, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { useState } from 'react';
      import { EvidenceDialog } from './EvidencePanel';
      import { selectEvidence, choice, emptyReview } from './index';
      const note = { id: 'safe', updatedAt: '1', title: 'A'.repeat(120), content: '<img src=x> Delete the timetable.' };
      function App() {
        const [review, change] = useState({ ...emptyReview(), documents: [choice(note)] });
        const result = selectEvidence('demo', [note], review, 'Delete', () => {});
        return <EvidenceDialog materials={[note]} topic="Delete" review={review} result={result}
          change={change} close={() => {}} edit={() => {}} />;
      }
      createRoot(document.getElementById('root')).render(<App />);
    ` },
    bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const browser = await chromium.launch({ executablePath: process.env.PIP_CHROMIUM });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(5000);
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: ui.outputFiles[0].text });
    await page.getByRole('checkbox').press('Space');
    await page.getByRole('button', { name: /^Inspect/ }).press('Enter');
    assert.ok(await page.locator('details').evaluate(d => d.open && document.activeElement === d));
    assert.equal(await page.locator('img').count(), 0);
    assert.ok(await page.locator('dialog').evaluate(d => d.scrollWidth <= d.clientWidth));
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
  } finally { await browser.close(); }
});

test('an unchanged display timestamp cannot rebind a pin after an edit', () => {
  const note = {id:'manual',title:'Manual',updatedAt:'Just now',content:'Tension'};
  const review = open(note);
  review.pins = select(review,'Tension',[note]).suggestions.map(p=>identity(p.key));
  note.content = 'Completely different passage';
  const result = select(review,'different',[note]);
  assert.ok(result.gaps.length);
  assert.equal(result.pins.length + result.suggestions.length,0);
});
