import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test, before } from 'node:test';
import { ensureLocalPdfOperatorCompatibility } from './localPdfOperatorCompatibility';
import { createPdfStudyNotePlan } from './pdfStudyNoteCoverage';
import { prepareLocalPdfReview, preparePdfStudyNotePreview, type PdfStudyPreviewFile, type PdfStudyPreviewInput } from './pdfStudyNotePreviewAdapter';
import { buildLocalPdfDraftEvidence, buildLocalPdfReviewLedger, formatViewerRanges, parseLocalViewerRanges, summarizeLocalPdfReview, viewerRanges }
  from './localPdfReviewLedger';
import { beginPdfStudyBlockReview,listPdfStudyTextBlocks,updatePdfStudyBlockChoice } from './pdfStudyTextBlocks';
import { buildLocalPdfStudyOutline } from './localPdfStudyOutline';
import { buildReviewedPdfStudyExcerpt, createPdfStudyPackCatalog } from './pdfStudyPackExcerpt';

// The production browser build is exercised with the shipped worker, in PDF.js' local fake-worker mode.
// Layout output uses coordinates and does not render DOMMatrix/canvas in this test process.
before(async () => {
  // This installed Node lacks the TypedArray helper required by the modern bundled worker.
  if (!('toHex' in Uint8Array.prototype)) Object.defineProperty(Uint8Array.prototype, 'toHex', {
    configurable: true, value(this: Uint8Array) { return Buffer.from(this).toString('hex'); },
  });
  Object.defineProperty(globalThis, 'DOMMatrix', { configurable: true, value: class UnusedDomMatrix {} });
  Object.defineProperty(globalThis, 'pdfjsWorker', {
    configurable: true, value: await import('../../public/pdfjs/pdf.worker.min.mjs'),
  });
});

const scope = {workspaceId: 'local-workspace', runId: 'local-run-123', subjectId: 'chem'};
const name = 'matching-name.pdf';
type Page = {text?: string; kind?: 'blank' | 'scan' | 'vector'};

function stream(body: string, meta = '') {
  return '<< /Length ' + Buffer.byteLength(body) + ' ' + meta + ' >>\nstream\n' + body + '\nendstream';
}

function pdf(pages: readonly Page[], pageLabels = false, toUnicode?: string): Uint8Array<ArrayBuffer> {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R' + (pageLabels ? ' /PageLabels << /Nums [0 << /S /r >> 2 << /S /D /P (Sheet-) /St 7 >>] >>' : '') + ' >>',
    '<< /Type /Pages /Kids [' + pages.map((_, i) => (5 + i * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica' +
      (toUnicode ? ' /ToUnicode ' + (5 + pages.length * 2) + ' 0 R' : '') + ' >>',
    stream('DD2200>', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'),
  ];
  for (const page of pages) {
    const content = objects.length + 2;
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> ' +
      '/XObject << /Im1 4 0 R >> >> /Contents ' + content + ' 0 R >>');
    objects.push(stream(page.kind === 'scan' ? 'q 160 0 0 160 40 500 cm /Im1 Do Q' :
      page.kind === 'vector' ? '40 40 150 150 re f' : page.kind === 'blank' ? '' :
        'BT /F1 12 Tf 40 700 Td (' + (page.text ?? '').replace(/[()\\]/gu, '') + ') Tj ET'));
  }
  if (toUnicode) objects.push(stream(toUnicode));
  let body = '%PDF-1.4\n';
  const offsets = [];
  for (const [n, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body));
    body += (n + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(body);
  return new TextEncoder().encode(body + 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

const long = pdf(Array.from({length: 69}, (_, i) => ({
  text: 'First PDF page ' + (i + 1) + (i === 68 ? ' FIRST_69_CANARY' : ' study content'),
})), true);
const second = pdf([{text: 'Opening paragraph'}, {kind: 'scan'}, {text: 'Second PDF SECOND_FINAL_CANARY'}], true);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const file = (bytes: Uint8Array<ArrayBuffer>, fileName = name) => new File([bytes], fileName, {type: 'application/pdf'});
const base = (files: PdfStudyPreviewInput['files']): PdfStudyPreviewInput => ({scope, files, outputLanguage: 'si-lk'});
function unwrap(value: Awaited<ReturnType<typeof preparePdfStudyNotePreview>>) {
  if (value.status !== 'ready') throw new Error('Expected ready: ' + JSON.stringify(value));
  return value;
}

test('same-name real 69+3 PDFs yield full ordered viewer inventory, SHA-256, local labels and scan warning', async () => {
  const result = unwrap(await preparePdfStudyNotePreview(base([{file: file(long)}, {file: file(second)}])));
  const [first, next] = result.input.sources;
  assert.equal(result.input.outputLanguage, 'si-LK');
  assert.equal(first.fileName, next.fileName);
  assert.equal(first.contentSha256, digest(long));
  assert.equal(next.contentSha256, digest(second));
  assert.notEqual(first.sourceId, next.sourceId);
  assert.equal(first.pages.length, 69);
  assert.equal(next.pages.length, 3);
  assert.ok(first.pages[68].text?.includes('FIRST_69_CANARY'));
  assert.ok(next.pages[2].text?.includes('SECOND_FINAL_CANARY'));
  assert.equal(first.pages[0].printedLabel, 'i');
  assert.equal(first.pages[68].printedLabel, 'Sheet-73');
  assert.equal(next.pages[2].printedLabel, 'Sheet-7');
  assert.deepEqual(result.issues, [{reason: 'scan_needs_ocr', fileNumber: 2, viewerPage: 2}]);
  assert.equal(next.pages[1].textState, 'scan');
  assert.ok(Object.isFrozen(result.input) && Object.isFrozen(first) && Object.isFrozen(first.pages[68]));
  const plan = createPdfStudyNotePlan(result.input.scope.runId, result.input.sources);
  assert.equal(plan.pages.length, 72);
  assert.equal(plan.pages[70].status, 'scan_needs_ocr');
});

test('duplicate identical content gets deterministic occurrence IDs and labels do not replace viewer selections', async () => {
  const request = base([
    {file: file(second), selectedPages: [3, 1, 3]},
    {file: file(second, 'renamed.pdf'), selectedPages: []},
  ]);
  const one = unwrap(await preparePdfStudyNotePreview(request));
  const two = unwrap(await preparePdfStudyNotePreview(request));
  assert.deepEqual(one, two);
  const [first, next] = one.input.sources;
  assert.match(first.sourceId, /-1$/u);
  assert.match(next.sourceId, /-2$/u);
  assert.equal(first.contentSha256, next.contentSha256);
  assert.deepEqual(first.selectedPages, [1, 3]);
  assert.deepEqual(first.pages[1], {pageNumber: 2, printedLabel: 'ii'});
  assert.deepEqual(next.selectedPages, []);
  assert.ok(next.pages.every(page => page.text === undefined));
  assert.deepEqual(one.issues, []);
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: file(second), selectedPages: [7]}])),
    {status: 'blocked', issue: {reason: 'invalid_page_selection', fileNumber: 1}});
});

test('actual blank, vector-only, and image-only pages are not all called blank', async () => {
  const artifact = pdf([{kind: 'blank'}, {kind: 'vector'}, {kind: 'scan'}]);
  const output = unwrap(await preparePdfStudyNotePreview(base([{file: file(artifact)}])));
  assert.deepEqual(output.input.sources[0].pages.map(page => page.textState), ['blank', 'unreadable', 'scan']);
  assert.deepEqual(output.issues, [
    {reason: 'page_unreadable', fileNumber: 1, viewerPage: 2},
    {reason: 'scan_needs_ocr', fileNumber: 1, viewerPage: 3},
  ]);
});

test('raw limit preflight blocks before any arrayBuffer read; actual byte mismatch also blocks', async () => {
  let reads = 0;
  const handle: PdfStudyPreviewFile = {
    name, size: second.byteLength, arrayBuffer: async () => {reads++; return second.slice().buffer;},
  };
  for (const [extractionLimits, expected] of [
    [{maxFiles: 1}, {reason: 'file_count_limit'}],
    [{maxBytesPerFile: second.byteLength - 1}, {reason: 'file_size_limit', fileNumber: 1}],
    [{maxTotalBytes: second.byteLength}, {reason: 'total_byte_limit', fileNumber: 2}],
  ] as const) {
    assert.deepEqual(await preparePdfStudyNotePreview({...base([{file: handle}, {file: handle}]), extractionLimits}),
      {status: 'blocked', issue: expected});
  }
  assert.equal(reads, 0);
  const oversized = {name, size: 1, arrayBuffer: handle.arrayBuffer};
  assert.deepEqual(await preparePdfStudyNotePreview({...base([{file: oversized}]), extractionLimits: {maxBytesPerFile: 10}}),
    {status: 'blocked', issue: {reason: 'file_size_limit', fileNumber: 1}});
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: oversized}])),
    {status: 'blocked', issue: {reason: 'read_failed', fileNumber: 1}});
});

test('per-file and aggregate PDF.js page counts and extracted text bytes fail explicitly', async () => {
  const request = base([{file: file(long)}, {file: file(second)}]);
  assert.deepEqual(await preparePdfStudyNotePreview({...request, extractionLimits: {maxPagesPerFile: 68}}),
    {status: 'blocked', issue: {reason: 'file_page_limit', fileNumber: 1}});
  assert.deepEqual(await preparePdfStudyNotePreview({...request, extractionLimits: {maxTotalPages: 71}}),
    {status: 'blocked', issue: {reason: 'total_page_limit', fileNumber: 2}});
  assert.deepEqual(await preparePdfStudyNotePreview({...request, extractionLimits: {maxExtractedTextBytes: 1}}),
    {status: 'blocked', issue: {reason: 'extracted_text_limit', fileNumber: 1, viewerPage: 1}});
});

test('read failures, renamed non-PDFs and corrupt PDF structure cannot yield a partial manifest that hides the file', async () => {
  const readError: PdfStudyPreviewFile = {name, size: 1000, arrayBuffer: async () => {throw new Error('sensitive path');}};
  const malformed = new TextEncoder().encode('%PDF-1.7\nno page tree');
  const fake = new TextEncoder().encode('<html>This is not a PDF</html>');
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: file(second)}, {file: readError}])),
    {status: 'blocked', issue: {reason: 'read_failed', fileNumber: 2}});
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: file(fake)}])),
    {status: 'blocked', issue: {reason: 'invalid_pdf', fileNumber: 1}});
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: file(malformed)}])),
    {status: 'blocked', issue: {reason: 'invalid_pdf', fileNumber: 1}});
});

test('a real password-protected synthetic file returns an explicit encryption block', async () => {
  // One blank page encrypted in a synthetic pypdf fixture; no user content.
  const encrypted = Uint8Array.from(Buffer.from(
    'JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDQ2Zjg1MThjYWE+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCA3MiA3MiBdCi9QYXJlbnQgMiAwIFIKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL1YgMgovUiAzCi9MZW5ndGggMTI4Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPGE4MTcwMjhkM2IxMzMxODg3ZWM5ZmVlMjQ0YWFlNzBjNmIyZWU5NWNkMmViMDc2MTljNDA2ZjJiMzI2NjdjZjY+Ci9VIDw2NTJmODgxNjhmZmIwZGEwMjdlOThmNzhjODJjMThlODI4YmY0ZTVlNGU3NThhNDE2NDAwNGU1NmZmZmEwMTA4Pgo+PgplbmRvYmoKeHJlZgowIDYKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE1IDAwMDAwIG4gCjAwMDAwMDAwNTkgMDAwMDAgbiAKMDAwMDAwMDExOCAwMDAwMCBuIAowMDAwMDAwMTY3IDAwMDAwIG4gCjAwMDAwMDAyNTkgMDAwMDAgbiAKdHJhaWxlcgo8PAovU2l6ZSA2Ci9Sb290IDMgMCBSCi9JbmZvIDEgMCBSCi9JRCBbIDw2NDY2NjM2MTY2MzUzNDMyMzczOTMwMzMzMjMwMzY2NDY0MzEzMTM0MzQzMTY0MzA2MjM1NjI2MTM5MzYzMTYyPiA8NjQ2NjYzNjE2NjM1MzQzMjM3MzkzMDMzMzIzMDM2NjQ2NDMxMzEzNDM0MzE2NDMwNjIzNTYyNjEzOTM2MzE2Mj4gXQovRW5jcnlwdCA1IDAgUgo+PgpzdGFydHhyZWYKNDc0CiUlRU9GCg==',
    'base64',
  ));
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: file(encrypted)}])),
    {status: 'blocked', issue: {reason: 'encrypted_pdf', fileNumber: 1}});
});

test('pre-aborted and in-flight arrayBuffer reads stop without requesting the next file', async () => {
  const abort = new AbortController();
  let started!: () => void;
  let finishRead!: (value: ArrayBuffer) => void;
  const entered = new Promise<void>(resolve => {started = resolve;});
  let nextReads = 0;
  const delayed = {name, size: second.byteLength, arrayBuffer: async () => {
    started();
    return new Promise<ArrayBuffer>(resolve => { finishRead = resolve; });
  }};
  const next = {name, size: second.byteLength, arrayBuffer: async () => { nextReads++; return second.slice().buffer; }};
  assert.deepEqual(await preparePdfStudyNotePreview(base([{file: next}]), {signal: AbortSignal.abort()}), {status: 'cancelled'});
  const work = preparePdfStudyNotePreview(base([{file: delayed}, {file: next}]), {signal: abort.signal});
  await entered;
  abort.abort();
  assert.deepEqual(await work, {status: 'cancelled'});
  finishRead(second.slice().buffer);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(nextReads, 0);
});

test('mapped ZWNJ loss is blocked; ordinary joining-script text and deselected pages are not marked damaged', async () => {
  // A printable PDF source with one single-glyph ToUnicode ZWNJ. No environment fonts.
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /StudyFlowZwnjFixture def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    '3 beginbfchar <41> <0628> <42> <200C> <43> <062A> endbfchar',
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const input = base([{file: file(pdf([{text: 'ABC'}, {text: 'AC'}, {text: 'ABC'}], false, cmap)), selectedPages: [1, 2]}]);
  const result = unwrap(await preparePdfStudyNotePreview({...input, outputLanguage: 'en'}));
  assert.deepEqual(result.issues, [{reason: 'source_text_fidelity_loss', fileNumber: 1, viewerPage: 1}]);
  assert.deepEqual(result.input.sources[0].pages[0], {pageNumber: 1, textState: 'unreadable'});
  assert.equal(result.input.sources[0].pages[1].textState, 'text');
  assert.deepEqual(result.input.sources[0].pages[2], {pageNumber: 3});
  const plan = createPdfStudyNotePlan(result.input.scope.runId, result.input.sources);
  assert.deepEqual(plan.pages.map(page => page.status), ['unreadable', 'ready', 'not_selected']);
  assert.equal(plan.batches.flatMap(batch => batch.chunks).length, 1);
});

test('real ReportLab PDF with embedded Noto Sans Sinhala does not silently omit its two mapped U+200D', async t => {
  const font = process.env.STUDYFLOW_TEST_NOTO_SINHALA_FONT ??
    '/usr/share/fonts/truetype/noto/NotoSansSinhala-Regular.ttf';
  if (!existsSync(font)) return t.skip('Synthetic generator requires an installed Noto Sans Sinhala font');
  const generator = [
    'import io, sys',
    'try:',
    '  from reportlab.pdfgen import canvas',
    '  from reportlab.pdfbase import pdfmetrics',
    '  from reportlab.pdfbase.ttfonts import TTFont',
    'except ModuleNotFoundError:',
    '  raise SystemExit(77)',
    'pdfmetrics.registerFont(TTFont("NotoSinhala", sys.argv[1]))',
    'out = io.BytesIO()',
    'page = canvas.Canvas(out, invariant=1)',
    'page.setFont("NotoSinhala", 15)',
    'page.drawString(72, 720, "රසායන විද්‍යාව")',
    'page.drawString(72, 680, "ප්‍රොපේන් දහනයේ එන්තැල්පිය")',
    'page.showPage()',
    'page.setFont("Helvetica", 12)',
    'page.drawString(72, 720, "A safe independently extractable second viewer page")',
    'page.save()',
    'sys.stdout.buffer.write(out.getvalue())',
  ].join('\n');
  const generated = spawnSync('python3', ['-c', generator, font], {timeout: 15_000, maxBuffer: 1024 * 1024});
  if (generated.error && 'code' in generated.error && generated.error.code === 'ENOENT' || generated.status === 77) {
    return t.skip('Synthetic generator requires Python ReportLab');
  }
  assert.equal(generated.status, 0, generated.stderr?.toString());
  const bytes = Uint8Array.from(generated.stdout);
  const result = unwrap(await preparePdfStudyNotePreview(base([{file: file(bytes)}])));
  assert.deepEqual(result.issues, [{reason: 'source_text_fidelity_loss', fileNumber: 1, viewerPage: 1}]);
  assert.deepEqual(result.input.sources[0].pages[0], {pageNumber: 1, textState: 'unreadable'});
  assert.ok(result.input.sources[0].pages[1].text?.includes('independently extractable second viewer page'));
  const plan = createPdfStudyNotePlan(result.input.scope.runId, result.input.sources);
  assert.deepEqual(plan.pages.map(page => page.status), ['unreadable', 'ready']);
});

test('Sinhala base letters alone still qualify for the joiner probe', async () => {
  // Stripping the one standalone mapped joiner leaves only Sinhala letters
  // (no dependent vowel, virama, or other combining mark to trigger the probe).
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /StudyFlowBaseSinhalaFixture def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    '3 beginbfchar <41> <0D9A> <42> <200D> <43> <0DAB> endbfchar',
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const request = base([{file: file(pdf([{text: 'ABC'}, {text: 'AC'}], false, cmap))}]);
  const result = unwrap(await preparePdfStudyNotePreview(request));
  assert.deepEqual(result.issues, [{reason: 'source_text_fidelity_loss', fileNumber: 1, viewerPage: 1}]);
  assert.equal(result.input.sources[0].pages[0].textState, 'unreadable');
  assert.ok(result.input.sources[0].pages[1].text?.includes('කණ'));
});

function localReady(value: Awaited<ReturnType<typeof prepareLocalPdfReview>>) {
  if (value.status !== 'ready') throw new Error('Expected local evidence: ' + JSON.stringify(value));
  const plan = createPdfStudyNotePlan(value.input.scope.runId,value.input.sources);
  const ledger = buildLocalPdfReviewLedger(value.manifest,plan);
  return {...value,ledger,plan};
}

test('local ledger preserves 69- and 3-page same-name files across bad original slot and exact viewer ranges', async () => {
  const malformed = new TextEncoder().encode('not a PDF');
  const input = base([
    {file:file(long),selectedPages:[1,34,69]},
    {file:file(malformed,'invalid.pdf')},
    {file:file(second),selectedPages:[2,3]},
  ]);
  const result = localReady(await prepareLocalPdfReview(input));
  const [one,bad,three] = result.ledger.rows;
  assert.deepEqual(result.ledger.rows.map(row=>row.fileNumber),[1,2,3]);
  assert.equal(one.name,three.name);
  assert.equal(one.source?.sha256,digest(long));
  assert.equal(three.source?.sha256,digest(second));
  assert.equal(bad.content?.sha256,digest(malformed));
  assert.equal(bad.source,undefined);
  assert.equal(bad.unavailable,'invalid_pdf');
  assert.equal(bad.expectedPages,undefined);
  assert.equal(result.ledger.knownViewerPages,72);
  assert.equal(result.ledger.unknownPageTotals,1);
  assert.equal(result.ledger.inspected,5);
  assert.equal(result.ledger.partial,true);
  assert.deepEqual(one.coverage.readable,[[1,1],[34,34],[69,69]]);
  assert.deepEqual(one.coverage['not-selected'],[[2,33],[35,68]]);
  assert.deepEqual(three.coverage.scan,[[2,2]]);
  const catalog = createPdfStudyPackCatalog(result.input.sources,result.plan,result.ledger);
  assert.deepEqual(catalog.reviewable.map(page=>page.label),[
    'PDF 1, viewer page 1','PDF 1, viewer page 34','PDF 1, viewer page 69','PDF 3, viewer page 3',
  ]);
  const excerpt = buildReviewedPdfStudyExcerpt(catalog,'study',new Map(catalog.reviewable.map(page=>[page.key,'include'])));
  assert.match(excerpt.text,/First PDF page 34/);
  assert.match(excerpt.text,/FIRST_69_CANARY/);
  assert.match(excerpt.text,/SECOND_FINAL_CANARY/);
  assert.doesNotMatch(excerpt.text,/### PDF 2/);
  const evidence = buildLocalPdfDraftEvidence(result.ledger,result.input.scope.runId,excerpt.included.map(page=>page.anchor));
  assert.deepEqual(evidence?.rows.map(row=>row.approved),[[[1,1],[34,34],[69,69]],[],[[3,3]]]);
  assert.equal(evidence?.rows[1].expectedPages,undefined);
  assert.equal(buildLocalPdfDraftEvidence(result.ledger,'different-run',excerpt.included.map(page=>page.anchor)),undefined);
  assert.equal(buildLocalPdfDraftEvidence(result.ledger,result.input.scope.runId,[
    {...excerpt.included[0].anchor,sourceVersion:'forged-version'},
  ]),undefined);
});

test('all readable inventoried pages still produce a partial excerpt when a later PDF is rejected', async () => {
  const result = localReady(await prepareLocalPdfReview(base([
    {file:file(pdf([{text:'Early intact theory EARLIER'}]))},
    {file:file(new TextEncoder().encode('bad trailing file'))},
  ])));
  const catalog = createPdfStudyPackCatalog(result.input.sources,result.plan,result.ledger);
  const excerpt = buildReviewedPdfStudyExcerpt(catalog,'study',new Map([[catalog.reviewable[0].key,'include']]));
  assert.equal(excerpt.included.length,catalog.total);
  assert.equal(excerpt.partial,true);
  assert.match(excerpt.text,/EARLIER/);
});

test('local extraction cap keeps earlier text, attributes the attempted page and bounds missing viewer ranges', async () => {
  const tiny = pdf([{text:'Saved prior page FIRST'}, {text:'Unretained after cap SECOND PAGE'}, {text:'Should not inspect'}]);
  const result = localReady(await prepareLocalPdfReview({...base([{file:file(tiny)},{file:file(second)}]),
    extractionLimits:{maxExtractedTextBytes:35}}));
  assert.deepEqual(result.ledger.rows[0].coverage.readable,[[1,1]]);
  assert.deepEqual(result.ledger.rows[0].coverage.capped,[[2,3]]);
  assert.equal(result.ledger.rows[0].inspected,2);
  assert.equal(result.ledger.rows[1].expectedPages,undefined);
  assert.equal(result.ledger.rows[1].unavailable,'extracted_text_limit');
  assert.match(result.input.sources[0].pages[0].text ?? '',/FIRST/);
  assert.equal(result.input.sources[0].pages[1].text,undefined);
  const limited = localReady(await prepareLocalPdfReview({...base([{file:file(second)}, {file:file(long)}]),
    extractionLimits:{maxTotalPages:5}}));
  assert.equal(limited.ledger.rows[1].expectedPages,69);
  assert.deepEqual(limited.ledger.rows[1].coverage.capped,[[1,69]]);
  assert.equal(limited.ledger.rows[1].unavailable,'total_page_limit');
  assert.deepEqual(summarizeLocalPdfReview(limited.ledger),{
    knownViewerPages:72, inspected:3, readable:2, blank:0, unavailable:1,
    notSelected:0, notInspected:0, capped:69,
  });
  const catalog = createPdfStudyPackCatalog(limited.input.sources,limited.plan,limited.ledger);
  const evidence = buildLocalPdfDraftEvidence(limited.ledger,limited.input.scope.runId,[catalog.reviewable[0].anchor]);
  assert.deepEqual(evidence?.coverage,summarizeLocalPdfReview(limited.ledger));
});

test('stop exposes a bounded immutable completed-slot checkpoint, never late bytes', async () => {
  const controller = new AbortController();
  let used!: () => void;
  const entered = new Promise<void>(resolve=>{used=resolve;});
  let release!: (bytes:ArrayBuffer)=>void;
  const delayed: PdfStudyPreviewFile = {name:'delayed.pdf',size:second.length,arrayBuffer:()=>{
    used(); return new Promise(resolve=>{release=resolve;});
  }};
  let checkpoint: Awaited<ReturnType<typeof prepareLocalPdfReview>> | undefined;
  const run = prepareLocalPdfReview(base([{file:file(long),selectedPages:[69]}, {file:delayed}]),
    {signal:controller.signal,onCheckpoint:result=>{checkpoint=result;}});
  await entered;
  assert.ok(checkpoint);
  const before = localReady(checkpoint);
  assert.equal(before.ledger.rows[1].unavailable,'not-inspected');
  assert.equal(before.ledger.rows[1].expectedPages,undefined);
  assert.equal(before.ledger.partial,true);
  assert.ok(Object.isFrozen(before.manifest) && Object.isFrozen(before.manifest.slots));
  controller.abort();
  release(second.buffer);
  assert.equal((await run).status,'cancelled');
  assert.equal(before.input.sources.length,1);
  assert.match(before.input.sources[0].pages[68].text ?? '',/FIRST_69_CANARY/);
});

test('the exact hosted browser fixture reports Sinhala fidelity loss and scan on an older operator runtime', async () => {
  const name = 'getOrInsertComputed';
  const descriptor = Object.getOwnPropertyDescriptor(Map.prototype,name);
  try {
    assert.equal(Reflect.deleteProperty(Map.prototype,name),true);
    assert.equal(Object.getOwnPropertyDescriptor(Map.prototype,name),undefined);
    const checkedInSinhala = Uint8Array.from(readFileSync(new URL('../../tests/notes/pdfStudyNoteAcceptance.sinhala.pdf',import.meta.url)));
    const result = localReady(await prepareLocalPdfReview(base([
      {file:file(checkedInSinhala)},{file:file(pdf([{kind:'scan'}]))},
      {file:file(pdf([{text:'Available neighboring fixture'}]))},
    ])));
    assert.deepEqual(result.issues,[
      {reason:'source_text_fidelity_loss',fileNumber:1,viewerPage:1},
      {reason:'scan_needs_ocr',fileNumber:2,viewerPage:1},
    ]);
    assert.deepEqual(result.input.sources.slice(0,2).map(source=>source.pages[0]),[
      {pageNumber:1,textState:'unreadable'},{pageNumber:1,textState:'scan'},
    ]);
    assert.deepEqual(result.ledger.rows[0].coverage.fidelity,[[1,1]]);
    const catalog = createPdfStudyPackCatalog(result.input.sources,result.plan,result.ledger);
    assert.deepEqual(catalog.reviewable.map(page=>page.label),['PDF 3, viewer page 1']);
  } finally {
    if (descriptor) Object.defineProperty(Map.prototype,name,descriptor);
    else Reflect.deleteProperty(Map.prototype,name);
  }
});

test('PDF.js map compatibility preserves an existing native function and honors map callback semantics', () => {
  const name = 'getOrInsertComputed';
  const descriptor = Object.getOwnPropertyDescriptor(Map.prototype,name);
  try {
    const nativeStandIn = () => 'native';
    Object.defineProperty(Map.prototype,name,{value:nativeStandIn,writable:true,configurable:true});
    ensureLocalPdfOperatorCompatibility();
    assert.equal(Object.getOwnPropertyDescriptor(Map.prototype,name)?.value,nativeStandIn);

    assert.equal(Reflect.deleteProperty(Map.prototype,name),true);
    ensureLocalPdfOperatorCompatibility();
    const shim = Object.getOwnPropertyDescriptor(Map.prototype,name);
    assert.equal(shim?.enumerable,false);
    assert.equal(shim?.configurable,true);
    assert.equal(shim?.writable,true);
    const method = shim?.value as (this: Map<number,string|undefined>, key: number, compute: (key:number)=>string|undefined)=>string|undefined;
    const map = new Map<number,string|undefined>([[1,undefined]]);
    assert.equal(method.call(map,1,()=>{throw Error('Present key was computed');}),undefined);
    assert.equal(method.call(map,-0,key=>{assert.ok(Object.is(key,0)); map.set(key,'reentrant'); return 'computed';}),'computed');
    assert.equal(map.get(0),'computed');
    assert.throws(()=>method.call(map,2,()=>{throw Error('not stored');}),/not stored/u);
    assert.equal(map.has(2),false);
  } finally {
    if (descriptor) Object.defineProperty(Map.prototype,name,descriptor);
    else Reflect.deleteProperty(Map.prototype,name);
  }
});

test('real worker resolves mixed Sinhala teaching, formula and answer without approving an exercise or unclear block', async () => {
  const {mixedStudyPdf} = createRequire(import.meta.url)('../../tests/notes/pdfMixedStudyFixture.cjs');
  const result = localReady(await prepareLocalPdfReview(base([{file:file(Uint8Array.from(mixedStudyPdf()))}, {file:file(second)}])));
  const catalog = createPdfStudyPackCatalog(result.input.sources,result.plan,result.ledger);
  const page = catalog.reviewable[0], {blocks} = listPdfStudyTextBlocks(page.text);
  assert.match(page.text,/තාපය THEORY_KEEP/u);
  assert.deepEqual(blocks.map(block=>block.text.match(/\w+_(?:KEEP|OMIT)/u)?.[0]),[
    'THEORY_KEEP','FORMULA_KEEP','EXERCISE_OMIT','ANSWER_KEEP','UNCLEAR_OMIT',
  ]);
  let review = beginPdfStudyBlockReview(catalog.runId,page.anchor);
  for (const [index,choice] of [[3,'include'],[0,'include'],[1,'include'],[2,'exclude'],[4,'unclear']] as const) {
    const updated = updatePdfStudyBlockChoice(review,catalog.runId,page.anchor,page.text,blocks[index],choice);
    assert.ok(updated);
    review = updated;
  }
  const excerpt = buildReviewedPdfStudyExcerpt(catalog,'study',new Map(),new Map([[page.key,review]]));
  assert.deepEqual(excerpt.included[0].approvedBlocks?.map(block=>block.number),[1,2,4]);
  assert.match(excerpt.text,/තාපය THEORY_KEEP[\s\S]*FORMULA_KEEP[\s\S]*ANSWER_KEEP/u);
  assert.doesNotMatch(excerpt.text,/EXERCISE_OMIT|UNCLEAR_OMIT|SECOND_FINAL_CANARY/u);
  assert.ok(excerpt.partial);
  const evidence = buildLocalPdfDraftEvidence(result.ledger,catalog.runId,excerpt.included.map(page=>({...page.anchor,approvedBlocks:page.approvedBlocks})));
  assert.deepEqual(evidence?.rows[0].approved,[]);
  assert.deepEqual(evidence?.rows[0].partialApproved,[{viewerPage:1,blocks:[0,1,3].map(index=>{
    const {number,start,end} = blocks[index]; return {number,start,end};
  })}]);
  assert.doesNotMatch(JSON.stringify(evidence),/THEORY_KEEP|EXERCISE_OMIT/u);
  assert.equal(buildLocalPdfDraftEvidence(result.ledger,catalog.runId,[{...page.anchor,approvedBlocks:[{number:1,start:5,end:4}]}]),undefined);
});

test('real local outline evidence retains late input and same-name files with unknown trailing-source coverage', async () => {
  const {mixedStudyPdf} = createRequire(import.meta.url)('../../tests/notes/pdfMixedStudyFixture.cjs');
  const result = localReady(await prepareLocalPdfReview(base([{file:file(long)}, {file:file(second)},
    {file:file(Uint8Array.from(mixedStudyPdf()))}, {file:file(new TextEncoder().encode('invalid trailing source'))}])));
  const catalog=createPdfStudyPackCatalog(result.input.sources,result.plan,result.ledger);
  const first=catalog.reviewable.find(page=>page.label==='PDF 1, viewer page 69');
  const final=catalog.reviewable.find(page=>page.label==='PDF 2, viewer page 3');
  const mixed=catalog.reviewable.find(page=>page.label==='PDF 3, viewer page 1');
  assert.ok(first && final && mixed);
  const blocks=listPdfStudyTextBlocks(mixed.text).blocks;
  const review=updatePdfStudyBlockChoice(beginPdfStudyBlockReview(catalog.runId,mixed.anchor),catalog.runId,mixed.anchor,mixed.text,blocks[0],'include');
  assert.ok(review);
  const proof=buildReviewedPdfStudyExcerpt(catalog,'study',new Map([[first.key,'include'],[final.key,'include']]),new Map([[mixed.key,review]]));
  const outline=buildLocalPdfStudyOutline(proof,catalog.runId,new Map());
  assert.ok(outline);
  assert.deepEqual(outline.items.map(item=>item.citation),['PDF 1, viewer page 69','PDF 2, viewer page 3','PDF 3, viewer page 1 · text block 1 (partial page)']);
  assert.match(outline.text,/FIRST_69_CANARY[\s\S]*SECOND_FINAL_CANARY[\s\S]*තාපය THEORY_KEEP/u);
  assert.doesNotMatch(outline.text,/EXERCISE_OMIT|FORMULA_KEEP|ANSWER_KEEP/u);
  assert.equal(result.ledger.unknownPageTotals,1);
  assert.equal(proof.partial,true);
});

test('viewer range input is bounded and rejects printed labels/overflow rather than clipping', () => {
  const valid = parseLocalViewerRanges('1, 5–7, 6, 69');
  assert.ok(valid.ok);
  assert.deepEqual(valid.pages,[1,5,6,7,69]);
  assert.equal(formatViewerRanges(viewerRanges(valid.pages ?? [])),'1, 5–7, 69');
  assert.deepEqual(parseLocalViewerRanges('none'),{ok:true,pages:[]});
  assert.deepEqual(parseLocalViewerRanges('  '),{ok:true});
  for (const bad of ['i','Sheet-7','1,','7-2','0','501','1-501','1e2','1,,2','1,'.repeat(900)]) {
    assert.deepEqual(parseLocalViewerRanges(bad),{ok:false});
  }
});
