/* Built alternate entry, actual Notes/React/PDF worker and a synthetic SQLite IPC host.
 * This cannot stand in for Windows WebView2, native commands, or an OS close request.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {chromium} = require(process.env.PIP_DRIVER || 'playwright-core');
const {open, pick, approveDraftPage, openDraft, button, draftModal, pdf} =
  require('../../../tests/notes/pdfNotesRouteAcceptance.cjs');

const WORKSPACE_ID = '0123456789abcdef'.repeat(2);
const binding = {workspaceId: WORKSPACE_ID, generation: 1};
const TITLE = 'Stage D edited exact title';
// Textarea input normalizes CRLF; native adapter/fixture isolated tests cover raw CRLF.
const BODY = '**තාපය** · ක‍‍්‍රමය · Cafe\u0301\n\nExact edited draft.  ';
const TASK = 'Stage D unrelated fixture task';
const initial = {
  subjects: [{
    id:'fixture-subject', name:'Synthetic science', code:'FIX', color:'#4652aa', icon:'flask',
    instructor:'Fixture', totalHours:0, weeklyTargetHours:0, lastStudied:'',
    nextExamDate:'', nextExamTitle:'', currentGrade:'', targetGrade:'',
    units:[{id:'fixture-unit', title:'Fixture unit'}],
    chapters:[{id:'fixture-chapter', unitId:'fixture-unit', title:'Fixture chapter', topics:[]}],
  }],
  notes:[], tasks:[], folders:[],
};
const mime = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript',
  '.woff':'font/woff', '.woff2':'font/woff2', '.ttf':'font/ttf'};
const dist = path.join(__dirname, 'dist');

async function serve() {
  assert.ok(fs.existsSync(path.join(dist, 'index.html')), 'Build the separate mounted asset directory first');
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://127.0.0.1').pathname;
    const relative = name === '/' ? '/index.html' : name;
    const file = path.resolve(dist, '.' + relative);
    if (!file.startsWith(dist + path.sep) || !Object.hasOwn(mime, path.extname(file))) { res.writeHead(404).end(); return; }
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.writeHead(404).end());
    stream.on('open', () => { res.writeHead(200, {'Content-Type':mime[path.extname(file)]}); stream.pipe(res); });
  });
  await new Promise((resolve,reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  return {base:'http://127.0.0.1:' + server.address().port, close:() => new Promise(resolve=>server.close(resolve))};
}

function createHost(file) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE workspace (revision INTEGER NOT NULL, data TEXT NOT NULL, pending TEXT)');
  db.prepare('INSERT INTO workspace VALUES(1,?,NULL)').run(JSON.stringify(initial));
  let phase = 'run';
  let operation;
  let release;
  let submittedResolve;
  const submitted = new Promise(resolve=> {submittedResolve=resolve;});
  const events = [];
  function head() {
    const reader = new DatabaseSync(file, {readOnly:true});
    try {
      const row = reader.prepare('SELECT * FROM workspace').get();
      return {version:1,binding,revision:row.revision,snapshotJson:row.data,pendingOperationId:row.pending};
    } finally {reader.close();}
  }
  function scope(value) {assert.deepEqual(value,binding);}
  async function invoke(command,args) {
    events.push(command);
    const before = head();
    if (command === 'mounted_notes_boot') return {version:1,phase,head:before};
    if (command === 'mounted_notes_read_head') {scope(args.binding); return before;}
    if (command === 'mounted_notes_save_ordinary') {
      assert.equal(phase, 'run');
      const {request} = args;
      scope(request.binding);
      assert.equal(request.version,1);
      const saved=db.prepare('UPDATE workspace SET revision=revision+1,data=? WHERE revision=? AND pending IS NULL')
        .run(request.snapshotJson,request.revision);
      if (saved.changes !== 1) throw Error('synthetic stale/fenced ordinary save');
      return {version:1,binding,revision:request.revision+1};
    }
    if (command === 'mounted_notes_submit_reviewed') {
      assert.equal(phase,'run');
      assert.equal(operation,undefined,'no duplicate exact submit');
      const {intent} = args;
      scope(intent.binding);
      const {operationId,revision,draft} = intent;
      assert.equal(draft.title,TITLE);
      assert.equal(draft.content,BODY);
      assert.deepEqual(draft.destination,{subjectId:'fixture-subject',unitId:'fixture-unit',chapterId:'fixture-chapter'});
      const data=JSON.parse(before.snapshotJson);
      data.notes.unshift({id:'notebook-import-'+operationId,folderId:'notes',subjectId:draft.destination.subjectId,
        syllabusLinks:{chapterIds:[draft.destination.chapterId],unitIds:[]},title:draft.title,updatedAt:'Just now',
        pinned:false,tags:[],content:draft.content,linkedResources:[],attachments:[],pdfHighlights:[]});
      const saved=db.prepare('UPDATE workspace SET revision=revision+1,data=?,pending=? WHERE revision=? AND pending IS NULL')
        .run(JSON.stringify(data),operationId,revision);
      assert.equal(saved.changes,1);
      operation=operationId;
      await new Promise(resolve=> {release=resolve;submittedResolve();});
      return {version:1,binding,revision:revision+1,operationId};
    }
    if (command === 'mounted_notes_inspect_reviewed') {
      const {intent} = args;
      scope(intent.binding);
      assert.equal(intent.operationId,operation);
      assert.equal(intent.revision+1,before.revision);
      return {version:1,binding,revision:before.revision,operationId:operation,note:JSON.parse(before.snapshotJson).notes[0]};
    }
    if (command === 'mounted_notes_acknowledge_reviewed') {
      const {receipt} = args;
      scope(receipt.binding);
      assert.equal(receipt.operationId,operation);
      assert.equal(db.prepare('UPDATE workspace SET pending=NULL WHERE revision=? AND pending=?')
        .run(receipt.revision,operation).changes,1);
      return {version:1,binding,revision:receipt.revision,operationId:operation};
    }
    return assert.fail(command);
  }
  return {invoke,head,events,submitted,release:()=>release?.(),reopen:()=>{phase='reopen';},close:()=>db.close()};
}

async function scenario(browser, server, host) {
  const requests = [];
  const blocked = [];
  async function openPage(synthetic) {
    const page=await browser.newPage();
    page.on('request', req => requests.push(req.url()));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === server.base) return route.continue();
      blocked.push(route.request().url());
      return route.abort();
    });
    if (synthetic) await page.exposeFunction('__STUDYFLOW_MOUNTED_NOTES_TEST_INVOKE__',host.invoke);
    await page.goto(server.base + (synthetic ? '/?synthetic-ipc=1' : '/'));
    return page;
  }
  const absent=await openPage(false);
  await absent.getByText('Mounted fixture unavailable: isolated host verification failed.').waitFor();
  await absent.close();
  const page=await openPage(true);
  await page.getByText('run',{exact:true}).waitFor();
  await open(page);
  await pick(page,[pdf('Stage D synthetic reference for local extraction only.')]);
  await approveDraftPage(page,'PDF 1, viewer page 1');
  await openDraft(page,'synthetic reference');
  const editor=draftModal(page);
  await editor.getByLabel('Draft title').fill(TITLE);
  await editor.getByLabel('Draft body').fill(BODY);
  await editor.getByLabel('Draft subject').selectOption('fixture-subject');
  await editor.getByLabel('Draft unit').selectOption('fixture-unit');
  await editor.getByLabel('Draft chapter').selectOption('fixture-chapter');
  await button(page,'Confirm draft destination').click();
  await button(page,'Review edited Markdown').click();
  await button(page,'Save reviewed note in fixture').click();
  let timer;
  try {
    await Promise.race([host.submitted,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Fixture never dispatched exact save')),6000);})]);
  } finally {clearTimeout(timer);}
  assert.equal(await editor.getByText('Verified and saved in the disposable workspace.', {exact:true}).count(),0);
  assert.equal(await page.getByTestId('mounted-notes-count').textContent(),'0');
  // Exercise the actual AppProvider action while its modal owner is still pending.
  await button(page,'Add unrelated fixture task').evaluate(el=>el.click());
  assert.deepEqual(JSON.parse(host.head().snapshotJson).tasks,[]);
  host.release();
  await editor.getByText('Verified and saved in the disposable workspace.',{exact:true}).waitFor();
  await button(page,'Return to Notes after verified save').click();
  await button(page,'Verify fixture close').click();
  await page.getByText(/^Close state verified at revision /).waitFor();
  const committed = host.head();
  assert.equal(committed.pendingOperationId,null);
  const data = JSON.parse(committed.snapshotJson);
  assert.equal(data.notes.length,1);
  assert.equal(data.notes[0].content,BODY);
  assert.equal(data.notes[0].syllabusLinks.chapterIds[0],'fixture-chapter');
  assert.equal(data.tasks[0].title,TASK);
  assert.ok(requests.some(url => url === server.base+'/pdfjs/pdf.worker.min.mjs'));
  assert.equal(host.events.filter(event=>event==='mounted_notes_submit_reviewed').length,1);
  await page.close();
  const writes=host.events.filter(name=>name==='mounted_notes_save_ordinary').length;
  host.reopen();
  const reopened=await openPage(true);
  await reopened.getByText('reopen',{exact:true}).waitFor();
  await reopened.getByText(TITLE,{exact:true}).first().waitFor();
  assert.equal(await reopened.getByTestId('mounted-notes-task').textContent(),TASK);
  await button(reopened,'Verify fixture close').click();
  await reopened.getByText(/^Close state verified at revision /).waitFor();
  assert.deepEqual(host.head(),committed);
  assert.equal(host.events.filter(name=>name==='mounted_notes_save_ordinary').length,writes);
  assert.deepEqual(blocked,[]);
  await reopened.close();
}

(async () => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studyflow-mounted-browser-'));
  let server,browser,host;
  try {
    server=await serve();
    host=createHost(path.join(temp,'fixture.sqlite'));
    browser=await chromium.launch({headless:true,executablePath:process.env.PIP_CHROMIUM_PATH,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    await scenario(browser,server,host);
    console.log('PASS real bundled browser Notes/worker and React merge through scoped synthetic SQLite IPC and independent reopen');
  } finally {
    host?.release();
    await browser?.close(); await server?.close(); host?.close();
    fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
