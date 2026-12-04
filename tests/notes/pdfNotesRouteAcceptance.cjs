/* Actual Notes route acceptance. Local loopback only; synthetic auth/provider are test aliases.
 * PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/path/to/chromium node tests/notes/pdfNotesRouteAcceptance.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const {mixedStudyPdf} = require('./pdfMixedStudyFixture.cjs');
const project = path.resolve(__dirname, '../..');
const fileName = 'same-source-title.pdf';
const seedKey = 'notes-preview-acceptance-existing-data';
const seedValue = '{"revision":6,"notes":["existing unmodified workspace canary"]}';

function pdf(text, scan = false) {
  const stream = (data, extra = '') => '<< /Length ' + Buffer.byteLength(data) + ' ' + extra + ' >>\nstream\n' + data + '\nendstream';
  const drawing = 'q 160 0 0 160 40 500 cm /Im1 Do Q';
  const textLayer = 'BT /F1 12 Tf 40 700 Td (' + text + ') Tj ET';
  const body = scan === 'mixed' ? drawing + ' ' + textLayer : scan ? drawing : textLayer;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 4 0 R >>',
    stream(body), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('FF8800>', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'),
  ];
  let output = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(output.length);
    output += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const index = output.length;
  output += 'xref\n0 7\n0000000000 65535 f \n' + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + index + '\n%%EOF\n';
  return {name:fileName,mimeType:'application/pdf',buffer:Buffer.from(output)};
}

function stream(body, extra = '') {
  return '<< /Length ' + Buffer.byteLength(body) + ' ' + extra + ' >>\nstream\n' + body + '\nendstream';
}

function makePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pages.map((_, n) => (5 + n * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('FF8800>', '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'),
  ];
  for (const page of pages) {
    const contentRef = objects.length + 2;
    const height = page.height || 792;
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ' + height + '] /Resources << /Font << /F1 3 0 R >> ' +
      '/XObject << /Im1 4 0 R >> >> /Contents ' + contentRef + ' 0 R >>');
    const textLines = String(page.text ?? '').split('\n').map(line => line.replace(/[\\()]/g, ''));
    objects.push(stream(page.scan ? 'q 160 0 0 160 40 500 cm /Im1 Do Q' : 'BT /F1 12 Tf 40 ' + (height-92) + ' Td ' + textLines.map(line => '(' + line + ') Tj').join(' 0 -20 Td ') + ' ET'));
  }
  let doc = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(doc));
    doc += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = Buffer.byteLength(doc);
  doc += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  doc += offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  doc += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return {name: fileName, mimeType: 'application/pdf', buffer: Buffer.from(doc)};
}

const oldFile = pdf('Original ROUTE_STALE_CANARY');
const freshFile = pdf('Replacement REPLACEMENT_ROUTE_CANARY');
const imageOnly = {...pdf('', true), name:'image-only.pdf'};
const mixedHeader = {...pdf('Only a digital header above an image', 'mixed'), name:'digital-header-image.pdf'};
const sinhala = {name:'synthetic-sinhala.pdf',mimeType:'application/pdf',
  buffer:fs.readFileSync(path.join(__dirname,'pdfStudyNoteAcceptance.sinhala.pdf'))};
const checksum = source => createHash('sha256').update(source.buffer).digest('hex');
const button = (page, label) => page.getByRole('button', {name:label,exact:true});
const modal = page => page.getByRole('dialog', {name:'Inspect local PDFs',exact:true});
const exact = (page, label) => page.getByText(label,{exact:true}).waitFor({state:'visible'});
const getTrace = page => page.evaluate(() => window.__PDF_NOTES_ROUTE_FIXTURE__.trace());

async function pick(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await modal(page).getByLabel('Choose local PDF files').click();
  await (await chooser).setFiles(files);
}

async function open(page) {
  await button(page,'Inspect PDFs').click();
  await modal(page).waitFor({state:'visible'});
}

async function checkNoWrites(page, allowedPreferenceKeys = []) {
  const state = await page.evaluate(([key, seed, allowedKeys]) => ({
    notes: window.__PDF_NOTES_ROUTE_FIXTURE__.noteCount(),
    workspaceWrites: window.__PDF_NOTES_ROUTE_FIXTURE__.writes(),
    storage: localStorage.getItem(key) === seed,
    mutationCalls: window.__pdfRouteStorageMutations.filter(entry =>
      entry.name !== 'setItem' || !allowedKeys.includes(entry.key)),
  }), [seedKey,seedValue,allowedPreferenceKeys]);
  assert.deepEqual(state,{notes:0,workspaceWrites:0,storage:true,mutationCalls:[]});
}

async function checkDefaultOff(page, requests) {
  await button(page,'Create new note').waitFor();
  assert.equal(await button(page,'Inspect PDFs').count(),0);
  assert.equal(await modal(page).count(),0);
  assert.equal((await getTrace(page)).length,0);
  assert.ok(!requests.some(url=>/NotesPdfLocalPreview|pdfStudyNotePreviewAdapter|pdf\.worker/u.test(url)),
    'default-off Notes must not even load the feature modules, adapter, or worker');
  await checkNoWrites(page);
}

async function checkLocalOnly(page, requests) {
  await open(page);
  // Exercise the older Chromium path intentionally, even if the pinned driver
  // is later upgraded to a browser with this Map method.
  await page.evaluate(()=>{
    if(!Reflect.deleteProperty(Map.prototype,'getOrInsertComputed') || 'getOrInsertComputed' in Map.prototype)
      throw Error('Could not exercise a renderer without Map#getOrInsertComputed');
  });
  assert.equal(await modal(page).getByRole('button',{name:'Run injected analysis'}).count(),0);
  await modal(page).getByText(/AI analysis is unavailable in this preview/u).waitFor();
  await modal(page).getByText(/Extracted text only/u).waitFor();
  assert.ok(!requests.some(url=>/pdfStudyNotePreviewAdapter|pdf\.worker/u.test(url)), 'opening alone does not inspect any files');
  await pick(page,[sinhala,imageOnly,freshFile,mixedHeader]);
  await exact(page,'PDF 1, viewer page 1: Text fidelity warning: the PDF reader appears to have lost joining characters. This page was withheld.');
  await exact(page,'PDF 2, viewer page 1: Image-only page. Text recognition (OCR) is unavailable here.');
  assert.deepEqual(await modal(page).getByLabel('Choose a readable viewer page to review')
    .locator('option').allTextContents(),['Choose a page','PDF 3, viewer page 1','PDF 4, viewer page 1']);
  await modal(page).getByText('PDF 3: '+fileName+' (1 viewer pages)',{exact:true}).click();
  await exact(page,checksum(freshFile));
  await exact(page,'pdfjs-study-text-v1:'+checksum(freshFile));
  await modal(page).getByRole('list',{name:'Viewer pages for PDF 3'}).getByText('Viewer page 1: Text extracted',{exact:true}).waitFor();
  await modal(page).getByText('PDF 4: digital-header-image.pdf (1 viewer pages)',{exact:true}).click();
  await modal(page).getByRole('list',{name:'Viewer pages for PDF 4'}).getByText('Viewer page 1: Text extracted',{exact:true}).waitFor();
  await modal(page).getByText('Extracted text only. Images and scans may contain material this inspection cannot read.',{exact:true}).waitFor();
  assert.equal(await modal(page).getByRole('button',{name:/save|apply/i}).count(),0);
  assert.equal((await getTrace(page)).length,0);
  assert.ok(requests.some(url=>/pdf\.worker\.min\.mjs/u.test(url)));
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await page.keyboard.press('Escape');
  await modal(page).waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Inspect PDFs');
  await checkNoWrites(page);
}


async function checkStudyPack(page, requests) {
  // A real browser textarea canonicalizes CRLF and CR; this feeds such
  // extractor output through the same pure production excerpt formatter.
  const lineEndings = await page.evaluate(async ()=>{
    const {buildReviewedPdfStudyExcerpt}=await import('/src/notes/pdfStudyPackExcerpt.ts');
    const text='Alpha\r\n  තාපය\r\n\rBeta  \rGamma';
    const review=buildReviewedPdfStudyExcerpt({runId:'fixture',total:1,reviewable:[{
      key:'page',label:'PDF 1, viewer page 2',text,questionList:false,
    }],blank:0,uninspected:0,unavailable:0},'transcription',new Map([['page','include']]));
    const box=document.createElement('textarea');
    box.value=review.text;
    box.select();
    return {programmatic:review.text, displayed:box.value,
      manual:box.value.slice(box.selectionStart,box.selectionEnd), extracted:review.included[0].text};
  });
  assert.equal(lineEndings.programmatic,lineEndings.displayed);
  assert.equal(lineEndings.programmatic,lineEndings.manual);
  assert.ok(lineEndings.programmatic.endsWith('Alpha\n  තාපය\n\nBeta  \nGamma'));
  assert.equal(lineEndings.extracted,'Alpha\r\n  තාපය\r\n\rBeta  \rGamma');
  const first = makePdf(Array.from({length:69}, (_, index) => ({text:index===0 ?
    '1. What is WKS_FIRST_QUESTION?\n2. What is WKS_SECOND_QUESTION?' :
    index===68 ? 'Exact late file one theory FIRST_FINAL_STUDY_CANARY' : 'Unreviewed early theory EARLY_OMIT_CANARY'})));
  const second = makePdf([{scan:true}, {text:'User-excluded example MANUAL_OMIT_CANARY'},
    {text:'Exact late file two worked example SECOND_FINAL_STUDY_CANARY'}]);
  const broken = {name:'broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a valid PDF')};
  await open(page);
  await pick(page,[first,broken,second]);
  await modal(page).getByText('PDF 2: This file could not be read as a valid PDF.',{exact:true}).waitFor();
  // Earlier successful text remains after a later file fails. Never
  // compact the original slot numbers or call the unknown total complete.
  await modal(page).getByRole('region',{name:'Local study pack'}).waitFor();
  await modal(page).getByText('PDF 2: broken.pdf (viewer total unknown)',{exact:true}).waitFor();
  await modal(page).getByText(/Viewer totals unknown for 1 PDF slot/u).waitFor();
  await modal(page).getByText('71 readable of 72 known viewer pages · 0 blank · 1 unavailable · 0 not selected · 0 not inspected · 0 capped',{exact:true}).waitFor();
  const choice=modal(page).getByLabel('Choose a readable viewer page to review');
  const exactBox=modal(page).getByLabel('Exact text to copy');
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  await choice.selectOption({label:'PDF 1, viewer page 1 (apparent question list)'});
  await modal(page).getByText(/This apparent question list is withheld/u).waitFor();
  assert.equal(await button(page,'Include as teaching material').count(),0);
  await choice.selectOption({label:'PDF 1, viewer page 69'});
  await modal(page).getByText(/FIRST_FINAL_STUDY_CANARY/u).waitFor();
  await button(page,'Include as teaching material').click();
  await choice.selectOption({label:'PDF 3, viewer page 2'});
  await button(page,'Exclude this page').click();
  await choice.selectOption({label:'PDF 3, viewer page 3'});
  await button(page,'Include as teaching material').click();
  await modal(page).getByText('2 included · 1 excluded by you · 1 apparent question lists withheld · 67 not reviewed',{exact:true}).waitFor();
  await button(page,'Review exact excerpt').click();
  const exact=await exactBox.inputValue();
  assert.ok(exact.includes('### PDF 1, viewer page 69\n\nExact late file one theory FIRST_FINAL_STUDY_CANARY'));
  assert.ok(exact.includes('### PDF 3, viewer page 3\n\nExact late file two worked example SECOND_FINAL_STUDY_CANARY'));
  assert.ok(!/WKS_|EARLY_OMIT|MANUAL_OMIT/u.test(exact));
  await modal(page).getByText('Partial excerpt, not the entire PDF selection.',{exact:true}).waitFor();
  await page.evaluate(()=>{
    window.__copyCalls=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>window.__copyCalls.push(value)}});
  });
  assert.deepEqual(await page.evaluate(()=>window.__copyCalls),[]);
  await button(page,'Copy reviewed excerpt').click();
  await modal(page).getByText('Copied to the clipboard. Nothing was saved in StudyFlow.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__copyCalls),[exact]);
  await page.evaluate(()=>{
    navigator.clipboard.writeText=value=>new Promise(resolve=>{
      window.__copyCalls.push(value);
      window.__finishApprovedClipboardWrite=resolve;
    });
  });
  await button(page,'Copy reviewed excerpt').click();
  assert.deepEqual(await page.evaluate(()=>window.__copyCalls),[exact,exact]);
  await modal(page).getByLabel('Excerpt mode').selectOption('transcription');
  await page.evaluate(()=>window.__finishApprovedClipboardWrite());
  assert.equal(await modal(page).getByText(/Copied to the clipboard/u).count(),0);
  assert.equal(await exactBox.count(),0);
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  await choice.selectOption({label:'PDF 1, viewer page 1'});
  await button(page,'Include extracted page').click();
  await button(page,'Review exact excerpt').click();
  const transcript=await exactBox.inputValue();
  assert.match(transcript,/WKS_FIRST_QUESTION/u);
  assert.match(transcript,/WKS_SECOND_QUESTION/u);
  assert.doesNotMatch(transcript,/FINAL_STUDY_CANARY/u);
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async ()=>{throw new Error('Denied');}}});
  });
  await button(page,'Copy reviewed excerpt').click();
  await modal(page).getByText('Clipboard access failed. Select and copy the text in the preview manually.',{exact:true}).waitFor();
  assert.equal(await exactBox.inputValue(),transcript);
  await pick(page,[freshFile]);
  await modal(page).getByText('1 readable of 1 viewer pages · 0 blank · 0 unavailable · 0 not selected · 0 not inspected · 0 capped',{exact:true}).waitFor();
  assert.equal(await exactBox.count(),0);
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  assert.equal(await modal(page).getByText(/Files excluded after a failed inspection/u).count(),0);
  assert.equal((await getTrace(page)).length,0);
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await checkNoWrites(page);
}

const draftModal = page => page.getByRole('dialog',{name:'Unsaved PDF note draft',exact:true});

async function approveDraftPage(page, label) {
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label});
  await button(page,'Include as teaching material').click();
}

async function openDraft(page, marker, expected) {
  await button(page,'Review exact excerpt').click();
  const exact=await modal(page).getByLabel('Exact text to copy').inputValue();
  if(expected) assert.equal(exact,expected);
  assert.ok(exact.includes(marker));
  await button(page,'Open as note draft').click();
  const title = draftModal(page).getByLabel('Draft title');
  await title.waitFor({state:'visible'});
  await page.waitForFunction(()=>document.activeElement?.closest('label')?.textContent?.trim()==='Draft title');
  assert.equal(await title.inputValue(),'');
  assert.equal(await draftModal(page).getByLabel('Draft body').inputValue(),exact);
  return exact;
}

async function checkDraft(page,requests) {
  const first=makePdf(Array.from({length:69},(_,index)=>({text:index===68 ?
    'FIRST_PDF_DRAFT_LATE' : 'UNSELECTED_FIRST_DRAFT_EARLY'})));
  const other=makePdf([{scan:true},{text:'SECOND_PDF_DRAFT_LATE'}]);
  await open(page);
  await pick(page,[first,other]);
  await approveDraftPage(page,'PDF 1, viewer page 69');
  await approveDraftPage(page,'PDF 2, viewer page 2');
  await page.evaluate(()=>{
    window.__draftClipboardWrites=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>window.__draftClipboardWrites.push(value)}});
  });
  const exact=await openDraft(page,'SECOND_PDF_DRAFT_LATE');
  assert.match(exact,/FIRST_PDF_DRAFT_LATE/u);
  assert.doesNotMatch(exact,/UNSELECTED_FIRST_DRAFT_EARLY/u);
  assert.equal(await modal(page).getByLabel('Choose local PDF files').count(),0);
  assert.equal(await button(page,'Open as note draft').count(),0);
  assert.equal(await draftModal(page).getByLabel('Draft source coverage').innerText(),
    'Study excerpt · 2 approved · Attempted 71 of 71 known viewer pages · 1 unavailable · Partial source');
  const subject=draftModal(page).getByLabel('Draft subject');
  const unit=draftModal(page).getByLabel('Draft unit');
  const chapter=draftModal(page).getByLabel('Draft chapter');
  assert.equal(await subject.inputValue(),'');
  assert.equal(await unit.inputValue(),'');
  assert.equal(await chapter.inputValue(),'');
  await subject.selectOption('synthetic-subject-id');
  assert.equal(await unit.inputValue(),'');
  await unit.selectOption('synthetic-unit-id');
  assert.equal(await chapter.inputValue(),'');
  const listed=await chapter.locator('option').allTextContents();
  assert.deepEqual(listed,['Choose a chapter','Distinct verified chapter']);
  await chapter.selectOption('draft-active');
  await draftModal(page).getByText('No destination selected for this draft.',{exact:true}).waitFor();
  await button(page,'Confirm draft destination').click();
  await draftModal(page).getByText(/Draft destination: .* → Unit → Distinct verified chapter/u).waitFor();
  await draftModal(page).getByLabel('Draft title').fill('Dirty test title');
  await draftModal(page).getByLabel('Draft body').fill(exact+'\nONLY_IN_MEMORY');
  await page.keyboard.press('Escape');
  await draftModal(page).getByRole('group',{name:'Confirm discarding unsaved draft'}).waitFor();
  await button(page,'Keep editing').click();
  assert.equal(await draftModal(page).getByLabel('Draft title').inputValue(),'Dirty test title');
  assert.equal(await draftModal(page).getByLabel('Draft body').inputValue(),exact+'\nONLY_IN_MEMORY');
  assert.deepEqual(await page.evaluate(()=>window.__draftClipboardWrites),[]);
  await button(page,'Discard draft').click();
  await button(page,'Discard and return to PDF review').click();
  assert.equal(await draftModal(page).count(),0);
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Open as note draft');
  assert.equal(await modal(page).getByLabel('Exact text to copy').inputValue(),exact);
  await button(page,'Copy reviewed excerpt').click();
  await modal(page).getByText(/Copied to the clipboard/u).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__draftClipboardWrites),[exact]);
  // Same-name re-selection and switching mode must discard the reviewed seed.
  await pick(page,[freshFile]);
  await modal(page).getByLabel('Choose a readable viewer page to review').waitFor();
  assert.equal(await button(page,'Open as note draft').count(),0);
  await approveDraftPage(page,'PDF 1, viewer page 1');
  await modal(page).getByLabel('Excerpt mode').selectOption('transcription');
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  assert.equal(await button(page,'Open as note draft').count(),0);
  assert.equal((await getTrace(page)).length,0);
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await checkNoWrites(page);
}

async function checkDraftExport(page,requests) {
  const first=makePdf([{text:'Original source for portable draft'},{text:'FINAL_SOURCE_LINE'}]);
  const second=makePdf([{scan:true},{text:'SECOND_UNSELECTED_SOURCE'}]);
  await open(page);
  await pick(page,[first,second]);
  await approveDraftPage(page,'PDF 1, viewer page 2');
  const source=await openDraft(page,'FINAL_SOURCE_LINE');
  const editor=draftModal(page);
  const title=editor.getByLabel('Draft title');
  const body=editor.getByLabel('Draft body');
  const exact=editor.getByLabel('Exact portable Markdown');
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await title.fill('Edited [portable] note');
  await body.fill(' ');
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  const bodyText='**තාපය** — my authored explanation\n\nEdited body final canary.  ';
  await body.fill(bodyText);

  const chapter=editor.getByLabel('Draft chapter');
  await editor.getByLabel('Draft subject').selectOption('synthetic-subject-id');
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await editor.getByLabel('Draft unit').selectOption('synthetic-unit-id');
  await chapter.selectOption('draft-active');
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await button(page,'Confirm draft destination').click();
  await page.evaluate(()=>{
    window.__exportCalls=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>window.__exportCalls.push(value)}});
  });
  await button(page,'Review edited Markdown').click();
  assert.equal(await exact.evaluate(el=>el===document.activeElement),true);
  const artifact=await exact.inputValue();
  assert.ok(artifact.startsWith('<!-- StudyFlow PDF text excerpt -->\n\n# Edited \\[portable\\] note'));
  assert.match(artifact,/Syllabus reference \(not assigned in StudyFlow\): Test subject → Unit → Distinct verified chapter/u);
  assert.match(artifact,/1 approved; attempted 4 of 4 known viewer pages; 1 unavailable/u);
  assert.match(artifact,/edited from a PDF study excerpt; not a faithful transcript\. Partial source\./u);
  assert.ok(artifact.endsWith('\n\n'+bodyText));
  assert.doesNotMatch(artifact,/FINAL_SOURCE_LINE|SECOND_UNSELECTED_SOURCE|draft-active/u);
  assert.deepEqual(await page.evaluate(()=>window.__exportCalls),[]);
  await button(page,'Copy edited draft').click();
  await editor.getByText('Edited Markdown copied to the clipboard. Nothing was saved in StudyFlow.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__exportCalls),[artifact]);
  await page.evaluate(()=>{
    navigator.clipboard.writeText=async value=>{window.__exportCalls.push(value);throw new Error('Permission denied');};
  });
  await button(page,'Copy edited draft').click();
  await editor.getByText('Clipboard access failed. The Markdown is selected above; copy it manually.',{exact:true}).waitFor();
  assert.equal(await exact.evaluate(el=>el===document.activeElement && el.selectionStart===0 && el.selectionEnd===el.value.length),true);
  assert.equal(await exact.inputValue(),artifact);
  assert.deepEqual(await page.evaluate(()=>window.__exportCalls),[artifact,artifact]);

  await page.evaluate(()=>{
    navigator.clipboard.writeText=value=>new Promise(resolve=>{
      window.__exportCalls.push(value);window.__resolveExport=resolve;
    });
  });
  await button(page,'Copy edited draft').click();
  await page.waitForFunction(()=>typeof window.__resolveExport==='function');
  await body.fill(bodyText+'\nCHANGED_AFTER_COPY');
  assert.equal(await exact.count(),0);
  await page.evaluate(()=>window.__resolveExport());
  await button(page,'Review edited Markdown').click();
  assert.match(await exact.inputValue(),/CHANGED_AFTER_COPY/u);
  assert.equal(await editor.getByText(/copied to the clipboard/u).count(),0);
  await editor.getByLabel('Draft subject').selectOption('');
  assert.equal(await exact.count(),0);
  await button(page,'Review unplaced Markdown').click();
  assert.match(await exact.inputValue(),/Syllabus reference \(not assigned in StudyFlow\): None selected/u);
  assert.doesNotMatch(await exact.inputValue(),/Distinct verified chapter/u);
  await button(page,'Return to Notes').click();
  await editor.getByRole('group',{name:'Confirm discarding unsaved draft'}).waitFor();
  await button(page,'Keep editing').click();
  assert.equal(await body.inputValue(),bodyText+'\nCHANGED_AFTER_COPY');
  await button(page,'Return to Notes').click();
  await button(page,'Discard draft and return to Notes').click();
  await editor.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Inspect PDFs');
  await open(page);
  assert.equal(await exact.count(),0);
  assert.notEqual(source,artifact);
  assert.equal((await getTrace(page)).length,0);
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await checkNoWrites(page);
}

async function checkDraftTooLong(page) {
  const tall = makePdf(Array.from({length:8},(_,index)=>({height:5400,text:
    Array.from({length:245},(_unused,line)=>`Formula explanation page ${index+1} line ${line}: test source text. TAIL_${index+1}_${line}`).join('\n')
  })));
  await open(page);
  await pick(page,[tall]);
  for(let pos=1;pos<=8;pos++)await approveDraftPage(page,'PDF 1, viewer page '+pos);
  await button(page,'Review exact excerpt').click();
  const box=modal(page).getByLabel('Exact text to copy');
  const full=await box.inputValue();
  assert.ok(full.length>120000,full.length);
  assert.match(full,/TAIL_8_244/u);
  assert.equal(await button(page,'Open as note draft').isDisabled(),true);
  assert.equal(await button(page,'Copy reviewed excerpt').isEnabled(),true);
  await modal(page).getByText(/Draft editor limit: 120,000 characters/u).waitFor();
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label:'PDF 1, viewer page 1 (included)'});
  await button(page,'Exclude this page').click();
  await openDraft(page,'TAIL_8_244');
  assert.equal(await draftModal(page).getByLabel('Draft body').evaluate(el=>el.maxLength),120000);
  await checkNoWrites(page);
}

async function checkDraftRevocation(page,kind) {
  if(kind==='restore') {
    await page.waitForFunction(()=>typeof window.__PDF_NOTES_ROUTE_FIXTURE__?.initializeBrowserWorkspace==='function');
    await page.evaluate(async ()=>{
      await window.__PDF_NOTES_ROUTE_FIXTURE__.initializeBrowserWorkspace();
      window.__pdfRouteStorageMutations.length=0;
    });
  }
  await open(page);
  await pick(page,[oldFile]);
  await approveDraftPage(page,'PDF 1, viewer page 1');
  await openDraft(page,'ROUTE_STALE_CANARY');
  await draftModal(page).getByLabel('Draft title').fill('Discard pending export');
  await draftModal(page).getByLabel('Draft body').fill('DIRTY_DRAFT_NOT_PRESERVED');
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:()=>new Promise(resolve=>{
      window.__releasePdfDraftClipboard=resolve;
    })}});
  });
  await button(page,'Review unplaced Markdown').click();
  await button(page,'Copy edited draft').click();
  await page.waitForFunction(()=>typeof window.__releasePdfDraftClipboard==='function');
  let restored;
  if(kind==='restore') restored=await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.restoreSameIds());
  if(kind==='route') await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.leaveNotes());
  if(kind==='auth') await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setAccount('fixture-auth-account-b',true));
  if(restored) assert.ok(restored.after>restored.before && restored.sameIds && restored.payloadChanged);
  await draftModal(page).waitFor({state:'detached'});
  await page.evaluate(()=>window.__releasePdfDraftClipboard());
  assert.equal(await page.getByText(/Edited Markdown copied to the clipboard/u).count(),0);
  if(kind==='route') await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.returnToNotes());
  await open(page);
  assert.equal(await page.getByText(/DIRTY_DRAFT_NOT_PRESERVED/u).count(),0);
  assert.equal(await button(page,'Open as note draft').count(),0);
  assert.equal(await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.noteCount()),0);
  if(kind!=='restore') await checkNoWrites(page);
}

async function checkLocalViewerRanges(page) {
  await page.setViewportSize({width:375,height:690});
  await open(page);
  const first = makePdf(Array.from({length:69},(_,index)=>({
    text:index===0?'Exact first page RANGE_ONE':index===33?'Exact reviewed formula RANGE_34':
      index===68?'Worked conclusion RANGE_69':'UNSELECTED_SOURCE_CANARY',
  })));
  await page.evaluate(()=>{
    window.__rangeCopyCalls=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.__rangeCopyCalls++;}}});
  });
  await modal(page).getByLabel('Initial viewer pages (optional)').fill('1, 34, 69');
  await pick(page,[first]);
  await modal(page).getByText('3 readable of 69 viewer pages · 0 blank · 0 unavailable · 66 not selected · 0 not inspected · 0 capped',{exact:true}).waitFor();
  const chooser=modal(page).getByLabel('Choose a readable viewer page to review');
  assert.deepEqual(await chooser.locator('option').allTextContents(),[
    'Choose a page','PDF 1, viewer page 1','PDF 1, viewer page 34','PDF 1, viewer page 69',
  ]);
  assert.equal(await modal(page).evaluate(dialog=>dialog.scrollWidth <= dialog.clientWidth+1),true);
  const refine = modal(page).getByText('Refine viewer pages by PDF',{exact:true});
  await refine.focus();
  await page.keyboard.press('Enter');
  await modal(page).getByLabel(/^Viewer pages for PDF 1:/u).fill('34, 69');
  await modal(page).getByText('Updated ranges have not been inspected yet.',{exact:true}).waitFor();
  assert.equal(await button(page,'Review exact excerpt').count(),0);
  await button(page,'Inspect selected ranges').click();
  await modal(page).getByText('2 readable of 69 viewer pages · 0 blank · 0 unavailable · 67 not selected · 0 not inspected · 0 capped',{exact:true}).waitFor();
  await chooser.selectOption({label:'PDF 1, viewer page 34'});
  await button(page,'Include as teaching material').click();
  await chooser.selectOption({label:'PDF 1, viewer page 69'});
  await button(page,'Include as teaching material').click();
  const exact=await openDraft(page,'RANGE_34');
  assert.match(exact,/RANGE_69/u);
  assert.doesNotMatch(exact,/RANGE_ONE|UNSELECTED_SOURCE_CANARY/u);
  await draftModal(page).getByText('Reviewed PDF sources',{exact:true}).click();
  await draftModal(page).getByText(/Viewer pages 34, 69 approved/u).waitFor();
  assert.equal(await page.evaluate(()=>window.__rangeCopyCalls),0);
  assert.equal(await draftModal(page).getByLabel('Draft chapter').inputValue(),'');
  await checkNoWrites(page);
}

async function checkMixedBlocksAndExistingChapter(page) {
  await page.setViewportSize({width:375,height:700});
  const readScope = page.getByTestId('active-scope');
  const notesChapter = page.getByRole('combobox',{name:'Filter notes by chapter',exact:true});
  // Initial navigation selects the fixture's default chapter. Observe that
  // actual Notes state before operating the real filter; an immediate test
  // hook can race the route effect and get overwritten by the default.
  await readScope.filter({hasText:/^private-chapter-one$/u}).waitFor();
  const chooseNotesChapter = async id => {
    await notesChapter.selectOption(id);
    await page.waitForFunction(chapter=>document.querySelector('[data-testid="active-scope"]')?.textContent===chapter,id);
    assert.equal(await notesChapter.inputValue(),id);
  };
  await chooseNotesChapter('draft-active');
  await open(page);
  await page.evaluate(()=>{
    window.__mixedClipboardCalls=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.__mixedClipboardCalls++;}}});
  });
  const mixed={name:fileName,mimeType:'application/pdf',buffer:mixedStudyPdf()};
  await pick(page,[mixed,oldFile]);
  const chooser=modal(page).getByLabel('Choose a readable viewer page to review');
  await chooser.selectOption({label:'PDF 1, viewer page 1'});
  const showBlocks=button(page,'Review teaching by text block');
  await showBlocks.focus();
  await page.keyboard.press('Enter');
  const pickBlock = (number,label) => modal(page).getByRole('group',{name:'Text block '+number,exact:true})
    .getByRole('button',{name:label,exact:true});
  await modal(page).getByRole('region',{name:'Exact teaching blocks'}).waitFor();
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  assert.equal(await button(page,'Include as teaching material').count(),0);
  await pickBlock(4,'Include teaching').click();
  await pickBlock(1,'Include teaching').click();
  await pickBlock(2,'Include teaching').click();
  await pickBlock(3,'Exclude exercise').click();
  await pickBlock(5,'Unclear').click();
  await button(page,'Review exact excerpt').click();
  const preview = modal(page).getByLabel('Exact text to copy');
  const before = await preview.inputValue();
  assert.match(before,/තාපය THEORY_KEEP[\s\S]*FORMULA_KEEP[\s\S]*ANSWER_KEEP/u);
  assert.doesNotMatch(before,/EXERCISE_OMIT|UNCLEAR_OMIT|ROUTE_STALE_CANARY/u);
  assert.match(before,/text block 1 \(partial page\)/u);
  assert.equal(await modal(page).evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1),true);

  // Reinspect identical bytes/ranges under a new run; never reuse approval or a prior copy receipt.
  await modal(page).getByText('Refine viewer pages by PDF',{exact:true}).click();
  await button(page,'Inspect selected ranges').click();
  await chooser.selectOption({label:'PDF 1, viewer page 1'});
  assert.equal(await preview.count(),0);
  assert.equal(await button(page,'Review exact excerpt').isDisabled(),true);
  await button(page,'Review teaching by text block').click();
  for(const [number,label] of [[1,'Include teaching'],[2,'Include teaching'],[3,'Exclude exercise'],[4,'Include teaching'],[5,'Unclear']])
    await pickBlock(number,label).click();
  assert.equal(await openDraft(page,'THEORY_KEEP'),before);
  const editor = draftModal(page);
  await editor.getByText('Reviewed PDF sources',{exact:true}).click();
  await editor.getByText('Viewer page 1: text blocks 1, 2, 4 approved (partial page)',{exact:true}).waitFor();
  const chapter = editor.getByLabel('Draft chapter');
  assert.equal(await chapter.inputValue(),'');
  await editor.getByText(/Current Notes chapter: Test subject.*Distinct verified chapter/u).waitFor();
  await editor.getByLabel('Draft title').fill('Synthetic mixed draft');
  await button(page,'Use current Notes chapter').click();
  assert.equal(await chapter.inputValue(),'draft-active');
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await button(page,'Confirm draft destination').click();
  await button(page,'Review edited Markdown').click();
  const artifact = await editor.getByLabel('Exact portable Markdown').inputValue();
  assert.match(artifact,/1 approved only by text block/u);
  assert.match(artifact,/Syllabus reference \(not assigned in StudyFlow\): Test subject → Unit → Distinct verified chapter/u);
  assert.doesNotMatch(artifact,/EXERCISE_OMIT|UNCLEAR_OMIT|draft-active/u);

  // The native modal makes controls behind it inert. Inject an external
  // scope change only to test revocation while the reviewed draft is open.
  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setChapter('private-chapter-two'));
  await editor.waitFor({state:'hidden'});
  await readScope.filter({hasText:/^private-chapter-two$/u}).waitFor();
  await chooseNotesChapter('private-chapter-one');
  await open(page);
  await pick(page,[mixed]);
  await chooser.selectOption({label:'PDF 1, viewer page 1'});
  await button(page,'Review teaching by text block').click();
  await pickBlock(1,'Include teaching').click();
  await openDraft(page,'THEORY_KEEP');
  assert.equal(await button(page,'Use current Notes chapter').count(),0); // Duplicate visible chapter names.
  assert.equal(await draftModal(page).getByLabel('Draft chapter').inputValue(),'');
  assert.equal(await page.evaluate(()=>window.__mixedClipboardCalls),0);
  await checkNoWrites(page);
}

async function checkStructuredStudyOutline(page,requests) {
  await page.setViewportSize({width:375,height:700});
  await page.getByTestId('active-scope').filter({hasText:/^private-chapter-one$/u}).waitFor();
  await page.getByRole('combobox',{name:'Filter notes by chapter',exact:true}).selectOption('draft-active');
  await page.getByTestId('active-scope').filter({hasText:/^draft-active$/u}).waitFor();
  await open(page);
  await page.evaluate(()=>{
    window.__outlineClipboard=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>window.__outlineClipboard.push(value)}});
  });
  const first=makePdf(Array.from({length:69},(_,index)=>({text:index===68?'LATE_69_KEEP theory':'EARLY_NOT_APPROVED'})));
  const second=makePdf([{text:'SECOND_EARLY_NOT_APPROVED'},{text:'SECOND_FINAL_KEEP'}]);
  const mixed={name:fileName,mimeType:'application/pdf',buffer:mixedStudyPdf()};
  const rejected={name:'missing.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid source')};
  await pick(page,[first,second,mixed,rejected]);
  await modal(page).getByText('PDF 4: This file could not be read as a valid PDF.',{exact:true}).waitFor();
  assert.equal(await button(page,'Review structured outline').isDisabled(),true);
  await approveDraftPage(page,'PDF 2, viewer page 2');
  await approveDraftPage(page,'PDF 1, viewer page 69');
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label:'PDF 3, viewer page 1'});
  await button(page,'Review teaching by text block').click();
  for(const [number,label] of [[1,'Include teaching'],[2,'Include teaching'],[3,'Exclude exercise'],[4,'Include teaching'],[5,'Unclear']])
    await modal(page).getByRole('group',{name:'Text block '+number,exact:true}).getByRole('button',{name:label,exact:true}).click();

  await button(page,'Review structured outline').click();
  const outline = modal(page).getByRole('region',{name:'Structured study outline',exact:true});
  const output = modal(page).getByRole('textbox',{name:'Exact outline text',exact:true});
  const labeledOutput = modal(page).getByLabel('Exact outline text',{exact:true});
  await outline.getByText('5 of 5 approved pieces used · 3 of 72 known selected viewer pages used.',{exact:true}).waitFor();
  assert.match(await output.inputValue(),/### Unsorted/u);
  assert.equal(await labeledOutput.inputValue(),await output.inputValue());
  await outline.getByText(/Selected viewer totals unknown for 1 PDF slot/u).waitFor();
  await modal(page).getByText('Partial source, not the entire PDF selection.',{exact:true}).waitFor();
  const getCategory = ref => outline.getByRole('combobox',{name:ref,exact:true});
  assert.equal(await getCategory('PDF 3, viewer page 1 · text block 1 (partial page)').inputValue(),'unsorted');
  for(const [citation,group,heading] of [
    ['PDF 1, viewer page 69','concept','Concepts'],
    ['PDF 3, viewer page 1 · text block 1 (partial page)','concept','Concepts'],
    ['PDF 3, viewer page 1 · text block 2 (partial page)','formula','Formulas'],
    ['PDF 3, viewer page 1 · text block 4 (partial page)','example','Worked examples'],
  ]) {
    const select = getCategory(citation);
    await select.selectOption(group);
    assert.equal(await select.inputValue(),group);
    assert.ok((await output.inputValue()).includes('### '+heading+'\n'));
  }
  const structured = await output.inputValue();
  assert.match(structured,/### Concepts[\s\S]*PDF 1, viewer page 69[\s\S]*LATE_69_KEEP[\s\S]*තාපය THEORY_KEEP[\s\S]*### Formulas[\s\S]*FORMULA_KEEP[\s\S]*### Worked examples[\s\S]*ANSWER_KEEP[\s\S]*### Unsorted[\s\S]*PDF 2, viewer page 2[\s\S]*SECOND_FINAL_KEEP/u);
  for(const canary of ['LATE_69_KEEP','THEORY_KEEP','FORMULA_KEEP','ANSWER_KEEP','SECOND_FINAL_KEEP'])
    assert.equal(structured.split(canary).length,2);
  assert.doesNotMatch(structured,/EXERCISE_OMIT|UNCLEAR_OMIT|EARLY_NOT_APPROVED|same-source-title|missing\.pdf/u);
  assert.equal(await modal(page).evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1),true);
  assert.deepEqual(await page.evaluate(()=>window.__outlineClipboard),[]);
  assert.deepEqual(await getTrace(page),[]);
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await checkNoWrites(page);

  await button(page,'Review exact excerpt').click();
  const original=await modal(page).getByRole('textbox',{name:'Exact text to copy',exact:true}).inputValue();
  assert.match(original,/LATE_69_KEEP[\s\S]*SECOND_FINAL_KEEP[\s\S]*THEORY_KEEP/u);
  assert.doesNotMatch(original,/### Concepts|EXERCISE_OMIT|UNCLEAR_OMIT/u);
  await button(page,'Review structured outline').click();
  assert.equal(await output.inputValue(),structured);
  await button(page,'Copy reviewed outline').click();
  await modal(page).getByText('Copied to the clipboard. Nothing was saved in StudyFlow.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__outlineClipboard),[structured]);
  await getCategory('PDF 2, viewer page 2').selectOption('formula');
  assert.equal(await modal(page).getByText('Copied to the clipboard. Nothing was saved in StudyFlow.',{exact:true}).count(),0);
  assert.notEqual(await output.inputValue(),structured);
  await getCategory('PDF 2, viewer page 2').selectOption('unsorted');
  assert.equal(await output.inputValue(),structured);
  await button(page,'Open as note draft').click();
  const editor = draftModal(page);
  assert.equal(await editor.getByLabel('Draft body').inputValue(),structured);
  await editor.getByLabel('Draft title').fill('Offline structured fixture');
  assert.equal(await editor.getByLabel('Draft chapter').inputValue(),'');
  await button(page,'Use current Notes chapter').click();
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await button(page,'Confirm draft destination').click();
  await button(page,'Review edited Markdown').click();
  const artifact = await editor.getByLabel('Exact portable Markdown').inputValue();
  assert.match(artifact,/reviewed PDF structured outline[.] Partial source/u);
  assert.match(artifact,/5 of 5 approved pieces used across 3 of 72 known selected viewer pages; selected viewer totals unknown for 1 PDF slot/u);
  assert.match(artifact,/Syllabus reference \(not assigned in StudyFlow\): Test subject → Unit → Distinct verified chapter/u);
  assert.doesNotMatch(artifact,/EXERCISE_OMIT|UNCLEAR_OMIT/u);
  assert.deepEqual(await page.evaluate(()=>window.__outlineClipboard),[structured]);
  await checkNoWrites(page);

  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setChapter('private-chapter-one'));
  await editor.waitFor({state:'hidden'});
  await open(page);
  await pick(page,[first]);
  await approveDraftPage(page,'PDF 1, viewer page 69');
  await button(page,'Review structured outline').click();
  assert.equal(await getCategory('PDF 1, viewer page 69').inputValue(),'unsorted');
  assert.doesNotMatch(await output.inputValue(),/### Concepts|SECOND_FINAL_KEEP|THEORY_KEEP/u);
  await modal(page).getByLabel('Excerpt mode').selectOption('transcription');
  assert.equal(await button(page,'Review structured outline').count(),0);
  assert.equal(await output.count(),0);
  await checkNoWrites(page);
}

async function checkSyntheticStructuredStudy(page,requests) {
  await page.getByTestId('active-scope').filter({hasText:/^private-chapter-one$/u}).waitFor();
  await page.getByRole('combobox',{name:'Filter notes by chapter',exact:true}).selectOption('draft-active');
  await page.getByTestId('active-scope').filter({hasText:/^draft-active$/u}).waitFor();
  await open(page);
  await page.evaluate(()=>{
    window.__syntheticClipboard=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.__syntheticClipboard++;}}});
  });
  const work='Given 2 W over 80 s. STRUCTURED_WORK_SETUP\nMultiply power by time. STRUCTURED_WORK_STEP\nEnergy is 160 J. STRUCTURED_WORK_CONCLUSION';
  const first=makePdf(Array.from({length:69},(_,index)=>({text:index===68?'SYNTH_LATE_69':index===67?work:'SYNTH_EARLY_UNAPPROVED'})));
  const second=makePdf([{text:'SYNTH_SECOND_UNAPPROVED'},{text:'Alternate 160 J WRONG_OTHER_CONCLUSION'}]);
  await pick(page,[first,second,{name:fileName,mimeType:'application/pdf',buffer:mixedStudyPdf()},
    {name:'invalid-synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')}]);
  await modal(page).getByText('PDF 4: This file could not be read as a valid PDF.',{exact:true}).waitFor();
  assert.deepEqual(await getTrace(page),[]);
  await approveDraftPage(page,'PDF 1, viewer page 68');
  await approveDraftPage(page,'PDF 1, viewer page 69');
  await approveDraftPage(page,'PDF 2, viewer page 2');
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label:'PDF 3, viewer page 1'});
  await button(page,'Review teaching by text block').click();
  await modal(page).getByRole('group',{name:'Text block 1',exact:true}).getByRole('button',{name:'Include teaching',exact:true}).click();
  await button(page,'Review structured outline').click();
  await modal(page).getByRole('region',{name:'Outline categories',exact:true})
    .getByRole('combobox',{name:'PDF 1, viewer page 68',exact:true}).selectOption('example');
  const synthetic = modal(page).getByRole('region',{name:'Synthetic structured study fixture',exact:true});
  assert.deepEqual(await getTrace(page),[]);
  await button(page,'Run synthetic structured preview').click();
  await synthetic.getByText('Synthetic coverage: 3 of 4 approved pieces verified.',{exact:true}).waitFor();
  await synthetic.getByText('Source review: 4 accepted viewer pages of 72 known selected (some PDF totals unknown).',{exact:true}).waitFor();
  await synthetic.getByText('PDF 1, viewer page 69',{exact:true}).waitFor();
  await synthetic.getByText('PDF 2, viewer page 2',{exact:true}).waitFor();
  await synthetic.getByText('PDF 3, viewer page 1 · text block 1 (partial page)',{exact:true}).waitFor();
  assert.doesNotMatch(await synthetic.innerText(),/STRUCTURED_WORK_CONCLUSION|Conclusion:|Hidden injected heading/u);
  assert.equal(await button(page,'Open synthetic note draft').isDisabled(),true);
  const trace=await getTrace(page);
  assert.equal(trace.length,4);
  for(const call of trace) {
    assert.deepEqual(Object.keys(call).sort(),['batchId','chunks','outputLanguage']);
    assert.match(call.batchId,/^[a-f0-9-]{36}$/u);
    assert.deepEqual(Object.keys(call.chunks[0]).sort(),['chunkId','text']);
    assert.match(call.chunks[0].chunkId,/^[a-f0-9-]{36}$/u);
  }
  assert.doesNotMatch(JSON.stringify(trace),/SYNTH_EARLY_UNAPPROVED|SYNTH_SECOND_UNAPPROVED|EXERCISE_OMIT|UNCLEAR_OMIT|same-source-title|draft-active|invalid-synthetic/u);
  await button(page,'Acknowledge partial synthetic result').click();
  assert.equal(await button(page,'Open synthetic note draft').isDisabled(),false);
  await button(page,'Retry unverified pieces').click();
  await synthetic.getByText('Synthetic coverage: 4 of 4 approved pieces verified.',{exact:true}).waitFor();
  assert.equal(await button(page,'Open synthetic note draft').isDisabled(),true);
  await synthetic.getByText('Conclusion: Energy is 160 J. STRUCTURED_WORK_CONCLUSION',{exact:true}).waitFor();
  const retried=await getTrace(page);
  assert.equal(retried.length,5);
  assert.deepEqual(retried[4],trace[0]);
  await button(page,'Acknowledge partial synthetic result').click();
  await button(page,'Open synthetic note draft').click();
  const editor=draftModal(page);
  const body=await editor.getByLabel('Draft body').inputValue();
  assert.match(body,/STRUCTURED_WORK_SETUP[\s\S]*STRUCTURED_WORK_STEP[\s\S]*STRUCTURED_WORK_CONCLUSION[\s\S]*SYNTH_LATE_69[\s\S]*WRONG_OTHER_CONCLUSION[\s\S]*තාපය THEORY_KEEP/u);
  assert.doesNotMatch(body,/EXERCISE_OMIT|UNCLEAR_OMIT|Hidden injected heading/u);
  await editor.getByLabel('Draft title').fill('Synthetic verified test');
  assert.equal(await editor.getByLabel('Draft chapter').inputValue(),'');
  await button(page,'Use current Notes chapter').click();
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await button(page,'Confirm draft destination').click();
  await button(page,'Review edited Markdown').click();
  const artifact=await editor.getByLabel('Exact portable Markdown').inputValue();
  assert.match(artifact,/Synthetic test coverage: 4 of 4 approved pieces verified[.] No live model was used/u);
  assert.match(artifact,/Test subject → Unit → Distinct verified chapter/u);

  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setChapter('private-chapter-one'));
  await editor.waitFor({state:'hidden'});
  await open(page);
  await pick(page,[pdf('SYNTH_STALE_HOLD')]);
  await approveDraftPage(page,'PDF 1, viewer page 1');
  await button(page,'Run synthetic structured preview').click();
  await page.waitForFunction(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.trace().length===6);
  await pick(page,[freshFile]);
  await page.waitForFunction(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.aborted().includes(6));
  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.release(6));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await button(page,'Open synthetic note draft').count(),0);
  assert.equal(await synthetic.getByText(/SYNTH_STALE_HOLD/u).count(),0);
  assert.equal(await page.evaluate(()=>window.__syntheticClipboard),0);
  assert.ok(!requests.some(url=>/\/api\/|Google|Gemini/u.test(url)));
  await checkNoWrites(page);
}

async function checkReviewedSyntheticSend(page,host) {
  const origin=new URL(page.url()).origin;
  const session=host.newSession();
  const [cookieName,value]=host.cookieFor(session).split('=');
  await page.context().addCookies([{name:cookieName,value,url:origin,httpOnly:true,sameSite:'Strict'}]);
  function sourceIsFixture(source) {
    return source.frame===page.mainFrame() && source.frame.url()===origin+'/tests/notes/pdfNotesReviewedSendFixture.html';
  }
  await page.exposeBinding('__pdfNotesReviewedApprove',(source,request)=>{
    assert.ok(sourceIsFixture(source));
    return host.approve(session,request);
  });
  await page.exposeBinding('__pdfNotesReviewedRevoke',(source,ticket)=>{
    if (sourceIsFixture(source)) host.revoke(session,ticket);
  });
  await page.getByTestId('active-scope').filter({hasText:/^private-chapter-one$/u}).waitFor();
  await page.getByRole('combobox',{name:'Filter notes by chapter',exact:true}).selectOption('draft-active');
  await page.getByTestId('active-scope').filter({hasText:/^draft-active$/u}).waitFor();
  await open(page);
  await page.evaluate(()=>{
    window.__reviewSendClipboard=0;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{window.__reviewSendClipboard++;}}});
  });
  await pick(page,[{name:fileName,mimeType:'application/pdf',buffer:mixedStudyPdf()},
    {name:'unreadable-second.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')}]);
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label:'PDF 1, viewer page 1'});
  await button(page,'Review teaching by text block').click();
  await modal(page).getByRole('group',{name:'Text block 1',exact:true}).getByRole('button',{name:'Include teaching',exact:true}).click();
  const sendReview=modal(page).getByRole('region',{name:'Review before sending PDF note',exact:true});
  const exact=sendReview.getByLabel('Exact synthetic request',{exact:true});
  await button(page,'Review before sending').click();
  assert.equal(JSON.parse(await exact.textContent()).chunks[0].text,'තාපය THEORY_KEEP');
  await sendReview.getByText(/Gemini-shaped stub.*gemini-3[.]8-flash.*loopback test only/u).waitFor();
  await sendReview.getByText(/Unapproved text is withheld.*Some PDF totals are unknown/u).waitFor();
  assert.deepEqual([host.reviews.length,host.requests.length,host.upstream.length],[0,0,0]);
  await button(page,'Cancel without sending').click();
  await sendReview.waitFor({state:'hidden'});
  assert.deepEqual([host.reviews.length,host.requests.length,host.upstream.length],[0,0,0]);
  await button(page,'Retry unverified pieces').click();
  const approved=await exact.textContent();
  assert.doesNotMatch(approved,/EXERCISE_OMIT|FORMULA_KEEP|UNCLEAR_OMIT|same-source-title|draft-active|unreadable-second/u);
  assert.deepEqual(Object.keys(JSON.parse(approved)).sort(),['batchId','chunks','outputLanguage']);
  assert.deepEqual([host.reviews.length,host.requests.length,host.upstream.length],[0,0,0]);
  await button(page,'Confirm one synthetic send').evaluate(el=>{el.click();el.click();});
  const shown=modal(page).getByRole('region',{name:'Synthetic structured study fixture',exact:true});
  await shown.getByText('Synthetic coverage: 1 of 1 approved pieces verified.',{exact:true}).waitFor();
  assert.deepEqual([host.reviews.length,host.requests.length,host.upstream.length],[1,1,1]);
  assert.equal(host.upstream[0].serialized,approved);
  assert.equal(await button(page,'Open synthetic note draft').isDisabled(),true);
  await button(page,'Acknowledge partial synthetic result').click();
  await button(page,'Open synthetic note draft').click();
  const editor=draftModal(page);
  const body=await editor.getByLabel('Draft body').inputValue();
  assert.match(body,/PDF 1, viewer page 1 · text block 1 \(partial page\)[\s\S]*තාපය THEORY_KEEP/u);
  assert.doesNotMatch(body,/EXERCISE_OMIT|FORMULA_KEEP|UNCLEAR_OMIT/u);
  await editor.getByLabel('Draft title').fill('Reviewed loopback note');
  await button(page,'Use current Notes chapter').click();
  assert.equal(await button(page,'Review edited Markdown').isDisabled(),true);
  await button(page,'Confirm draft destination').click();
  await button(page,'Review edited Markdown').click();
  assert.match(await editor.getByLabel('Exact portable Markdown').inputValue(),/Test subject → Unit → Distinct verified chapter/u);
  assert.equal(await page.evaluate(()=>window.__reviewSendClipboard),0);
  await checkNoWrites(page);

  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setChapter('private-chapter-one'));
  await editor.waitFor({state:'hidden'});
  await open(page);
  const approvedFile={name:fileName,mimeType:'application/pdf',buffer:mixedStudyPdf()};
  await pick(page,[approvedFile]);
  await modal(page).getByLabel('Choose a readable viewer page to review').selectOption({label:'PDF 1, viewer page 1'});
  await button(page,'Review teaching by text block').click();
  await modal(page).getByRole('group',{name:'Text block 1',exact:true}).getByRole('button',{name:'Include teaching',exact:true}).click();
  await button(page,'Review before sending').click();
  await sendReview.waitFor();
  await pick(page,[freshFile]);
  await sendReview.waitFor({state:'hidden'});
  assert.equal(await button(page,'Confirm one synthetic send').count(),0);
  assert.deepEqual([host.reviews.length,host.requests.length,host.upstream.length],[1,1,1]);
  await checkNoWrites(page);
}

async function checkKnownCappedCoverage(page) {
  await open(page);
  const oversized = {...makePdf(Array.from({length:301},()=>({text:'MUST_NOT_EXTRACT_ANY_CAPPED_PAGE'}))),
    name:'known-but-capped.pdf'};
  await pick(page,[freshFile,oversized]);
  await modal(page).getByText('1 readable of 302 viewer pages · 0 blank · 0 unavailable · 0 not selected · 0 not inspected · 301 capped',{exact:true}).waitFor();
  await approveDraftPage(page,'PDF 1, viewer page 1');
  const exact = await openDraft(page,'REPLACEMENT_ROUTE_CANARY');
  assert.doesNotMatch(exact,/MUST_NOT_EXTRACT_ANY_CAPPED_PAGE/u);
  assert.equal(await draftModal(page).getByLabel('Draft source coverage').innerText(),
    'Study excerpt · 1 approved · Attempted 1 of 302 known viewer pages · 301 capped · 1 PDF files excluded · Partial source');
  await checkNoWrites(page);
}

async function checkStopKeepsCompletedFile(page) {
  await open(page);
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=function(){
      if(this.name !== 'held-second.pdf') return original.call(this);
      File.prototype.arrayBuffer=original;
      return new Promise((resolve,reject)=>{
        const file=this;
        window.__releaseLateLedgerRead=()=>original.call(file).then(resolve,reject);
      });
    };
  });
  await pick(page,[freshFile,{...oldFile,name:'held-second.pdf'}]);
  await page.waitForFunction(()=>typeof window.__releaseLateLedgerRead==='function');
  await button(page,'Cancel inspection').click();
  await modal(page).getByText('PDF 2: held-second.pdf (viewer total unknown)',{exact:true}).waitFor();
  await modal(page).getByText(/Viewer totals unknown for 1 PDF slot/u).waitFor();
  await page.evaluate(()=>window.__releaseLateLedgerRead());
  await approveDraftPage(page,'PDF 1, viewer page 1');
  const exact=await openDraft(page,'REPLACEMENT_ROUTE_CANARY');
  assert.doesNotMatch(exact,/ROUTE_STALE_CANARY/u);
  await checkNoWrites(page);
}

async function checkCancelInspection(page) {
  await open(page);
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=function(){
      File.prototype.arrayBuffer=original;
      return new Promise((resolve,reject)=>{
        const file=this;
        window.__releaseCancelledRead=()=>original.call(file).then(resolve,reject);
      });
    };
  });
  await pick(page,[oldFile]);
  await page.waitForFunction(()=>typeof window.__releaseCancelledRead==='function');
  await button(page,'Cancel inspection').click();
  assert.equal(await modal(page).getByRole('region',{name:'PDF page inventory'}).count(),0);
  await page.evaluate(()=>window.__releaseCancelledRead());
  await pick(page,[freshFile]);
  await modal(page).getByText('PDF 1: '+fileName+' (1 viewer pages)',{exact:true}).click();
  await exact(page,checksum(freshFile));
  assert.equal(await modal(page).getByText(checksum(oldFile),{exact:true}).count(),0);
  await checkNoWrites(page);
}

async function checkReadReselection(page) {
  await open(page);
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer;let hold=true;
    File.prototype.arrayBuffer=function(){
      if(!hold)return original.call(this);
      hold=false;return new Promise((resolve,reject)=>{
        const file=this;
        window.__releaseOldNotesRead=()=>original.call(file).then(resolve,reject);
      });
    };
  });
  await pick(page,[oldFile]);
  await page.waitForFunction(()=>!!window.__releaseOldNotesRead);
  await pick(page,[freshFile]);
  await modal(page).getByText('PDF 1: '+fileName+' (1 viewer pages)',{exact:true}).click();
  await exact(page,checksum(freshFile));
  await page.evaluate(()=>window.__releaseOldNotesRead());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.getByText(checksum(oldFile),{exact:true}).count(),0);
  assert.equal((await getTrace(page)).length,0);
  await checkNoWrites(page);
}

async function startInjected(page, file, nth) {
  await pick(page,[file]);
  await button(page,'Run injected analysis').click();
  await page.waitForFunction(n=>window.__PDF_NOTES_ROUTE_FIXTURE__.trace().length===n,nth);
}

async function checkProviderReselection(page) {
  await open(page);
  await startInjected(page,oldFile,1);
  await startInjected(page,freshFile,2);
  await page.waitForFunction(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.aborted().includes(1));
  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.release(2));
  await exact(page,'Fresh REPLACEMENT_ROUTE_CANARY');
  await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.release(1));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await exact(page,'Fresh REPLACEMENT_ROUTE_CANARY');
  assert.equal(await page.getByText('Old ROUTE_STALE_CANARY',{exact:true}).count(),0);
  const trace = await getTrace(page);
  assert.equal(trace.length,2);
  assert.notEqual(trace[0].batchId,trace[1].batchId);
  for (const row of trace) assert.deepEqual(Object.keys(row).sort(),['batchId','chunks','outputLanguage']);
  assert.ok(!/fixture-auth|private-chapter|same-source-title/u.test(JSON.stringify(trace)));
  await checkNoWrites(page);
}

async function checkRevocation(page, mode) {
  await exact(page,'private-chapter-one');
  assert.equal(await page.getByTestId('active-chapter-title').textContent(),'Same chapter title');
  await open(page);
  await startInjected(page,oldFile,1);
  await page.evaluate(mode=>{
    const harness=window.__PDF_NOTES_ROUTE_FIXTURE__;
    if(mode==='scope')harness.setChapter('private-chapter-two');
    if(mode==='route')harness.leaveNotes();
    if(mode==='auth')harness.setAccount(null,false);
    if(mode==='auth-switch')harness.setAccount('fixture-auth-account-b',true);
    if(mode==='provider')harness.swapProvider();
  },mode);
  await modal(page).waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.aborted().includes(1));
  if(mode==='scope') {
    await exact(page,'private-chapter-two');
    assert.equal(await page.getByTestId('active-chapter-title').textContent(),'Same chapter title');
  }
  if(mode==='route') await exact(page,'Different route');
  if(mode==='auth') assert.equal(await button(page,'Inspect PDFs').count(),0);
  await page.evaluate(mode=>{
    const harness=window.__PDF_NOTES_ROUTE_FIXTURE__;
    harness.release(1);
    if(mode==='scope')harness.setChapter('private-chapter-one');
    if(mode==='route')harness.returnToNotes();
    if(mode==='auth')harness.setAccount('fixture-auth-account-b',true);
  },mode);
  await button(page,'Inspect PDFs').waitFor();
  assert.equal(await modal(page).count(),0);
  assert.equal(await page.getByText('Old ROUTE_STALE_CANARY',{exact:true}).count(),0);
  assert.equal((await getTrace(page)).length,1);
  await checkNoWrites(page);
}

async function checkBrowserRestore(page) {
  // Use the actual AppProvider browser restore/read-back boundary, no cloud connection.
  await page.waitForFunction(() => !!window.__PDF_NOTES_ROUTE_FIXTURE__);
  await page.evaluate(() => window.__PDF_NOTES_ROUTE_FIXTURE__.initializeBrowserWorkspace());
  await exact(page,'private-chapter-one');
  await open(page);
  await startInjected(page,oldFile,1);
  const applied=await page.evaluate(() => window.__PDF_NOTES_ROUTE_FIXTURE__.restoreSameIds());
  assert.ok(applied.after>applied.before,'workspace generation must advance');
  assert.equal(applied.sameIds,true,'restore intentionally preserves subject, unit and chapter IDs/titles');
  assert.equal(applied.payloadChanged,true,'replacement is a real workspace content revision');
  await modal(page).waitFor({state:'hidden'});
  await exact(page,'private-chapter-one');
  await page.waitForFunction(() => window.__PDF_NOTES_ROUTE_FIXTURE__.aborted().includes(1));
  await page.evaluate(() => window.__PDF_NOTES_ROUTE_FIXTURE__.release(1));
  await button(page,'Inspect PDFs').waitFor();
  assert.equal(await modal(page).count(),0);
  assert.equal(await page.getByText('Old ROUTE_STALE_CANARY',{exact:true}).count(),0);
  await open(page);
  await startInjected(page,freshFile,2);
  await page.evaluate(() => window.__PDF_NOTES_ROUTE_FIXTURE__.release(2));
  await exact(page,'Fresh REPLACEMENT_ROUTE_CANARY');
  // The signed-in AppProvider persists only these companion preferences on mount/restore.
  await checkNoWrites(page, [
    'studyflow.companion.ledger.v1.account.fixture-auth-account-a',
    'studyflow.companion.followups.v1.account.fixture-auth-account-a',
  ]);
}

async function startServer(env,temp,mode='development',offlineFonts=false,reviewedHost) {
  const [{createServer},{default:react},{default:tailwind}]=await Promise.all([
    import('vite'),import('@vitejs/plugin-react'),import('@tailwindcss/vite'),
  ]);
  const fake=path.join(__dirname,'pdfNotesRouteTestPorts.tsx');
  const server=await createServer({
    root:project,configFile:false,mode,cacheDir:path.join(temp,'vite-'+env+'-'+mode+(reviewedHost?'-reviewed-send':'')),plugins:[react(),tailwind(),
      ...(reviewedHost ? [{name:'dedicated-reviewed-send-fixture',configureServer(vite){vite.middlewares.use(reviewedHost.middleware);}}] : []),
    ],
    define:{'import.meta.env.VITE_STUDYFLOW_PDF_LOCAL_PREVIEW':env==='default'?'undefined':JSON.stringify(env)},
    resolve:{alias:[
      {find:/^(?:\.\.\/)+firebase\/AuthContext$/u,replacement:fake},
      {find:/^(?:\.\.\/)+assistant\/AssistantContext$/u,replacement:fake},
      ...(offlineFonts ? [{find:/^(?:\.\.\/)+notes\/unicodeFonts$/u,
        replacement:path.join(__dirname,'reviewedNoteSaveOfflineFonts.ts')}] : []),
    ]},
    server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,
      fs:{allow:[project,fs.realpathSync(path.join(project,'node_modules')),temp]}},
  });
  await server.listen();
  return server;
}

async function runPage(browser,server,query,check, entry='pdfNotesRouteAcceptance.html') {
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const context=await browser.newContext({serviceWorkers:'block'});
  const outside=[],requests=[],errors=[];
  try {
    await context.route('**/*',route=>{
      const url=route.request().url();
      if(new URL(url).origin===origin){ requests.push(url);return route.continue(); }
      outside.push(url);return route.abort('blockedbyclient');
    });
    await context.addInitScript(([key,seed])=>{
      localStorage.setItem(key,seed);window.__pdfRouteStorageMutations=[];
      for(const name of ['setItem','removeItem','clear']){
        const original=Storage.prototype[name];
        Storage.prototype[name]=function(...args){
          if(name==='setItem'||(name==='clear'?this.length>0:this.getItem(args[0])!==null))
            window.__pdfRouteStorageMutations.push({name,key:String(args[0] ?? '')});
          return original.apply(this,args);
        };
      }
    },[seedKey,seedValue]);
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error));
    page.setDefaultTimeout(12_000);
    try {
      await page.goto(origin+'/tests/notes/'+entry+query);
      await check(page,requests);
    } catch(error) {
      console.error('Page:',(await page.locator('body').innerText()).slice(0,2200));
      if(errors.length)console.error(errors);
      throw error;
    }
    assert.deepEqual(outside,[]);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}

async function main(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studyflow-notes-route-'));
  let browser,offline,enabled,sites,sendServer,sendHost;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.PIP_CHROMIUM_PATH,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    offline=await startServer('default',temp);
    enabled=await startServer('true',temp);
    sites=await startServer('true',temp,'sites');
    await runPage(browser,offline,'?preview=true&provider=test',checkDefaultOff);
    console.log('PASS default-off actual Notes, even with URL/test provider');
    await runPage(browser,sites,'?preview=true&provider=test',checkDefaultOff);
    console.log('PASS Sites build stays excluded even with the flag true');
    await runPage(browser,enabled,'',checkLocalOnly);
    console.log('PASS opt-in local inspection, scan/fidelity warnings, digests, no provider');
    await runPage(browser,enabled,'',checkStudyPack);
    console.log('PASS local evidence through a failed original slot, 69 pages, same-name files and exact excerpt');
    await runPage(browser,enabled,'',checkLocalViewerRanges);
    console.log('PASS keyboard/375px viewer ranges, precise canaries, and unsaved draft evidence');
    await runPage(browser,enabled,'',checkMixedBlocksAndExistingChapter);
    console.log('PASS exact Sinhala teaching/answer blocks, stale retry, and separate current-chapter confirmation');
    await runPage(browser,enabled,'',checkStructuredStudyOutline);
    console.log('PASS offline structured outline includes all exact approved pieces, late pages, partial scope and unsaved draft');
    await runPage(browser,enabled,'',checkSyntheticStructuredStudy,'pdfNotesStructuredFixture.html');
    console.log('PASS synthetic structured fixture keeps only exact approved source evidence, rejects cross-example answer, retries and revokes stale results');
    require('tsx/cjs');
    const {createReviewedSendHost}=require('./pdfNotesReviewedSendHost.cjs');
    sendHost=createReviewedSendHost(['තාපය THEORY_KEEP']);
    sendServer=await startServer('true',temp,'development',false,sendHost);
    sendHost.wire('http://127.0.0.1:'+sendServer.httpServer.address().port);
    await runPage(browser,sendServer,'',page=>checkReviewedSyntheticSend(page,sendHost),'pdfNotesReviewedSendFixture.html');
    console.log('PASS reviewed send shows exact approved text, cancels without HTTP, confirms one authenticated stub call and opens only unsaved draft');
    await runPage(browser,enabled,'',checkKnownCappedCoverage);
    console.log('PASS admitted + known capped source stays truthful through unsaved draft');
    await runPage(browser,enabled,'',checkStopKeepsCompletedFile);
    console.log('PASS explicit stop preserves prior file, never accepts late bytes');
    await runPage(browser,enabled,'',checkDraft);
    console.log('PASS exact editable PDF note draft, explicit unambiguous destination, dirty discard, focus and clipboard fallback; zero writes');
    await runPage(browser,enabled,'',checkDraftExport);
    console.log('PASS portable edited note, explicit syllabus status, exact clipboard/manual fallback, stale receipt and return to Notes');
    await runPage(browser,enabled,'',checkDraftTooLong);
    console.log('PASS oversized exact excerpt disables draft but keeps Copy, narrowing re-enables exact draft');
    for(const mode of ['route','auth','restore']){
      await runPage(browser,enabled,mode==='restore'?'?restore=browser':'',page=>checkDraftRevocation(page,mode));
      console.log('PASS unsaved PDF note draft revoked by '+mode);
    }
    await runPage(browser,enabled,'',checkCancelInspection);
    console.log('PASS explicit local inspection cancellation discards late file bytes and permits a new selection');
    await runPage(browser,enabled,'',checkReadReselection);
    await runPage(browser,enabled,'?provider=test',checkProviderReselection);
    console.log('PASS same-name replacement during read and injected analysis');
    for(const mode of ['scope','auth','auth-switch','provider','route']){
      await runPage(browser,enabled,'?provider=test',page=>checkRevocation(page,mode));
      console.log('PASS pending analysis revoked by '+mode);
    }
    await runPage(browser,enabled,'?provider=test&restore=browser',checkBrowserRestore);
    console.log('PASS actual browser restore with same catalogue IDs and new workspace revision revoked pending preview');
    console.log('PDF Notes route Chromium acceptance passed; no external requests or workspace writes.');
  } finally {
    await browser?.close();await offline?.close();await enabled?.close();await sites?.close();sendHost?.dispose();await sendServer?.close();fs.rmSync(temp,{recursive:true,force:true});
  }
}
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports = {startServer, runPage, open, pick, approveDraftPage, openDraft, button, draftModal, pdf};
