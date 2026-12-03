/* Actual Notes route acceptance. Local loopback only; synthetic auth/provider are test aliases.
 * PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/path/to/chromium node tests/notes/pdfNotesRouteAcceptance.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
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
  assert.equal(await modal(page).getByRole('button',{name:'Run injected analysis'}).count(),0);
  await modal(page).getByText(/AI analysis is unavailable in this preview/u).waitFor();
  await modal(page).getByText(/Extracted text only/u).waitFor();
  assert.ok(!requests.some(url=>/pdfStudyNotePreviewAdapter|pdf\.worker/u.test(url)), 'opening alone does not inspect any files');
  await pick(page,[sinhala,imageOnly,freshFile,mixedHeader]);
  await exact(page,'PDF 1, viewer page 1: Text fidelity warning: the PDF reader appears to have lost joining characters. This page was withheld.');
  await exact(page,'PDF 2, viewer page 1: Image-only page. Text recognition (OCR) is unavailable here.');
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

async function startServer(env,temp,mode='development') {
  const [{createServer},{default:react}]=await Promise.all([import('vite'),import('@vitejs/plugin-react')]);
  const fake=path.join(__dirname,'pdfNotesRouteTestPorts.tsx');
  const server=await createServer({
    root:project,configFile:false,mode,cacheDir:path.join(temp,'vite-'+env+'-'+mode),plugins:[react()],
    define:{'import.meta.env.VITE_STUDYFLOW_PDF_LOCAL_PREVIEW':env==='default'?'undefined':JSON.stringify(env)},
    resolve:{alias:[
      {find:/^(?:\.\.\/)+firebase\/AuthContext$/u,replacement:fake},
      {find:/^(?:\.\.\/)+assistant\/AssistantContext$/u,replacement:fake},
    ]},
    server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,
      fs:{allow:[project,fs.realpathSync(path.join(project,'node_modules')),temp]}},
  });
  await server.listen();
  return server;
}

async function runPage(browser,server,query,check) {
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
      await page.goto(origin+'/tests/notes/pdfNotesRouteAcceptance.html'+query);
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
  let browser,offline,enabled,sites;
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
    await browser?.close();await offline?.close();await enabled?.close();await sites?.close();fs.rmSync(temp,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
