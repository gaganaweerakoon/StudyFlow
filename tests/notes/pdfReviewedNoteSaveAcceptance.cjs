/* Mounted Notes/AppProvider synthetic save lane. No provider or credential. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIP_DRIVER || 'playwright-core');
const { startServer, runPage, open, pick, approveDraftPage, openDraft, button, draftModal, pdf }
  = require('./pdfNotesRouteAcceptance.cjs');

const BODY = '**තාපය** — edits with the exact k‍‍J text.\n\nLocal review body.  ';
const TITLE = 'Fixture reviewed exact title';
const saveLabel = 'Save reviewed note in fixture';
const savedLabel = 'Verified and saved in the disposable workspace.';
const pendingLabel = 'Save verification pending. The draft is held; this is not a save receipt.';
const inspect = page => page.evaluate(() => window.__mountedNoteSaveFixture.inspect());
const live = page => page.evaluate(() => window.__mountedNoteSaveFixture.liveNoteIds());
const release = page => page.evaluate(() => window.__mountedNoteSaveFixture.resume());
const hasSubmitted = page => page.waitForFunction(() => window.__mountedNoteSaveFixture.inspect().pending);
const submittedCount = data => data.events.filter(({event}) => event === 'submit').length;
const pendingStatus = page => draftModal(page).getByText(pendingLabel, {exact:true}).waitFor();
const savedStatus = page => draftModal(page).getByText(savedLabel, {exact:true}).waitFor();

async function draft(page, expectedGate = true) {
  await open(page);
  await pick(page, [pdf('Local synthetic source for review and verification only.')]);
  await approveDraftPage(page, 'PDF 1, viewer page 1');
  await openDraft(page, 'synthetic source');
  assert.equal(await button(page,saveLabel).count(), expectedGate ? 1 : 0);
  if (!expectedGate) return;
  assert.equal(await button(page,saveLabel).isDisabled(),true);
  const editor = draftModal(page);
  await editor.getByLabel('Draft title').fill(TITLE);
  await editor.getByLabel('Draft body').fill(BODY);
  await editor.getByLabel('Draft subject').selectOption('fixture-subject');
  await editor.getByLabel('Draft unit').selectOption('fixture-unit');
  await editor.getByLabel('Draft chapter').selectOption('fixture-chapter');
  await button(page,'Confirm draft destination').click();
  assert.equal(await button(page,saveLabel).isDisabled(),true);
  await button(page,'Review edited Markdown').click();
  assert.equal(await button(page,saveLabel).isEnabled(),true);
}

async function checkMerge(page) {
  await draft(page);
  assert.deepEqual(await page.evaluate(() => window.__mountedNoteSaveFixture.verifyDocumentGuards()), [true,true,true]);
  await button(page,saveLabel).click();
  await hasSubmitted(page);
  assert.equal(await draftModal(page).getByLabel('Draft body').getAttribute('readonly'),'');
  assert.equal(await button(page,'Close note draft').isDisabled(),true);
  assert.equal(await draftModal(page).getByText(savedLabel,{exact:true}).count(),0);
  await page.keyboard.press('Escape');
  assert.equal(await draftModal(page).count(),1);
  assert.deepEqual(await live(page),[]);
  await page.evaluate(() => window.__mountedNoteSaveFixture.putTask());
  await page.waitForFunction(() => document.querySelector('[data-testid=fixture-live-task]')?.textContent === 'Held unrelated fixture task');
  assert.deepEqual((await inspect(page)).tasks,[]);
  await release(page);
  await savedStatus(page);
  await page.waitForFunction(() => window.__mountedNoteSaveFixture.inspect().tasks.length === 1);
  const state = await inspect(page);
  assert.deepEqual(state.diskTitles,[TITLE]);
  assert.equal(state.noteContent,BODY);
  assert.equal(state.destination,'fixture-chapter');
  assert.equal(submittedCount(state),1);
  assert.deepEqual(await live(page),['notebook-import-'+state.operationId]);
  assert.equal(state.pending,undefined);
  const i = state.events.findIndex(event => event.event === 'submit');
  assert.deepEqual(state.events.slice(i).map(({event}) => event), ['submit','inspect','ack','ordinary']);
  await button(page,'Return to Notes after verified save').click();
  assert.equal(await draftModal(page).count(),0);
}

async function checkPending(page, kind) {
  await draft(page);
  await button(page,saveLabel).click();
  if (kind !== 'lost-ack') { await hasSubmitted(page); await release(page); }
  await pendingStatus(page);
  assert.equal(await draftModal(page).getByText(savedLabel,{exact:true}).count(),0);
  assert.equal(await draftModal(page).getByLabel('Draft body').inputValue(),BODY);
  if (kind !== 'lost-ack') assert.deepEqual(await live(page),[]);
  assert.equal(await button(page,'Discard draft').isDisabled(),true);
  if (kind === 'corrupt') await page.evaluate(() => window.__mountedNoteSaveFixture.makeProofExact());
  await button(page,'Check pending fixture save').click();
  await savedStatus(page);
  const state = await inspect(page);
  assert.equal(submittedCount(state),1);
  assert.equal(state.events.filter(event=>event.event==='ack').length,1);
  assert.equal(state.events.filter(event=>event.event==='inspect').length,2);
  assert.deepEqual(state.diskTitles,[TITLE]);
}

async function checkAckWindowMutation(page) {
  await draft(page);
  await button(page,saveLabel).click();
  await hasSubmitted(page);
  await release(page);
  await page.waitForFunction(() => window.__mountedNoteSaveFixture.inspect().events.some(({event}) => event === 'ack'));
  await page.evaluate(() => window.__mountedNoteSaveFixture.mutateMergedNote());
  await page.waitForFunction(() => window.__mountedNoteSaveFixture.liveNoteContent() === 'Unexpected local note mutation');
  await page.evaluate(() => window.__mountedNoteSaveFixture.releaseAck());
  await pendingStatus(page);
  assert.equal(await draftModal(page).getByText(savedLabel,{exact:true}).count(),0);
  assert.equal(await draftModal(page).getByLabel('Draft body').inputValue(),BODY);
  const state = await inspect(page);
  assert.equal(state.noteContent,BODY);
  assert.equal(submittedCount(state),1);
  const i = state.events.findIndex(({event}) => event === 'ack');
  assert.deepEqual(state.events.slice(i).map(({event}) => event),['ack']);
}

async function checkForeignBaseline(page) {
  await draft(page);
  await page.evaluate(() => window.__mountedNoteSaveFixture.changeRemoteSnapshot());
  await button(page,saveLabel).click();
  await draftModal(page).getByText('The isolated save could not start. Your draft remains editable.',{exact:true}).waitFor();
  assert.equal(submittedCount(await inspect(page)),0);
  assert.deepEqual(await live(page),[]);
  assert.equal(await draftModal(page).getByLabel('Draft body').inputValue(),BODY);
  assert.equal(await draftModal(page).getByLabel('Draft body').getAttribute('readonly'),null);
}

async function checkScopeChange(page, kind) {
  await draft(page);
  await button(page,saveLabel).click();
  await hasSubmitted(page);
  if (kind === 'route') {
    await page.evaluate(() => window.__mountedNoteSaveFixture.leave());
    await page.getByRole('heading',{name:'Fixture left Notes'}).waitFor();
    assert.equal(await draftModal(page).count(),0);
  } else {
    await page.evaluate(() => window.__mountedNoteSaveFixture.replaceBinding());
  }
  await release(page);
  if (kind === 'generation') await pendingStatus(page);
  // Change is injected while the native-like submit is in flight, not before.
  assert.equal(await page.getByText(savedLabel,{exact:true}).count(),0);
  assert.deepEqual(await live(page),[]);
  const state = await inspect(page);
  assert.equal(submittedCount(state),1);
  assert.equal(state.events.some(event=>event.event==='ack'),false);
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mounted-reviewed-note-'));
  let browser, server, inactive;
  const openFixture = (host, query, test) => runPage(browser,host,query,test,'pdfReviewedNoteSaveAcceptance.html');
  try {
    browser = await chromium.launch({headless:true, executablePath:process.env.PIP_CHROMIUM_PATH,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    server = await startServer('true',dir,'development',true);
    inactive = await startServer('default',dir,'development',true);
    await openFixture(inactive,'',async page => {
      await page.waitForFunction(() => Boolean(window.__mountedNoteSaveFixture));
      assert.equal(await button(page,'Inspect PDFs').count(),0);
    });
    await openFixture(server,'?cap=no-port',page=>draft(page,false));
    await openFixture(server,'?cap=no-panel',page=>draft(page,false));
    console.log('PASS actual Notes defaults off and requires both opt-in boundaries');
    await openFixture(server,'',checkMerge);
    console.log('PASS exact original editor bytes, verified React merge before ACK, one note, retained ordinary edit');
    for (const kind of ['corrupt','inspect-fails','lost-ack']) {
      await openFixture(server,'?case='+kind,page=>checkPending(page,kind));
      console.log('PASS held draft, read-only recovery without duplicate submit: '+kind);
    }
    await openFixture(server,'?case=held-ack',checkAckWindowMutation);
    console.log('PASS local mutation while ACK is held cannot publish success or clobber the exact disk note');
    await openFixture(server,'',checkForeignBaseline);
    console.log('PASS rejects a foreign same-generation baseline with editable draft intact');
    for (const kind of ['generation','route']) {
      await openFixture(server,'?case='+kind,page=>checkScopeChange(page,kind));
      console.log('PASS no ACK or receipt on stale '+kind);
    }
  } finally {
    await browser?.close(); await server?.close(); await inactive?.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
