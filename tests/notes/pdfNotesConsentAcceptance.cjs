/* Synthetic mounted consent/lease/HTTP proof, not a production mount or auth service.
 * Run: PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/path/to/chromium \
 *      node --import tsx tests/notes/pdfNotesConsentAcceptance.cjs
 */
const assert=require('node:assert/strict');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createHash,randomUUID}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require(process.env.PIP_DRIVER||'playwright-core');
const {createPdfStudyNoteBatchRoute,createPdfStudyNoteGeminiTransport,pdfStudyNoteBatchDigest,PDF_STUDY_NOTE_BATCH_ENDPOINT:endpoint}
  =require('../../server/pdfStudyNoteBatchRoute.ts');
const {createPdfStudyNoteGrantReference,withPdfStudyNoteAttemptLease}
  =require('../../server/pdfStudyNoteGrantReference.ts');
const {parsePdfStudyNoteBatchRequest}=require('../../server/pdfStudyNoteBatchContract.ts');
const root=path.resolve(__dirname,'../..');
const oldText='Selected study evidence SELECTED_PAGE_CANARY';
const freshText='Selected replacement evidence REPLACED_NOTE_CANARY';
const hidden='UNCHECKED_PAGE_MUST_NOT_LEAVE';
const seed='{"notes":["WORKSPACE_PRIVATE_CANARY"]}';

function pdf(checked) {
  const textStream=text=>{const source='BT /F1 12 Tf 40 700 Td ('+text+') Tj ET';return '<< /Length '+source.length+' >>\nstream\n'+source+'\nendstream';};
  const page=ref=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents '+ref+' 0 R >>';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page(6),page(7),'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',textStream(hidden),textStream(checked)];
  let bytes='%PDF-1.4\n';const offsets=[];
  for(const [i,object] of objects.entries()){offsets.push(bytes.length);bytes+=(i+1)+' 0 obj\n'+object+'\nendobj\n';}
  const xref=bytes.length;
  bytes+='xref\n0 8\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return {name:'private-original-filename.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)};
}
const old=pdf(oldText),fresh=pdf(freshText);
const digest=value=>createHash('sha256').update(value).digest('hex');

function hostState(options={}) {
  let time=10_000;
  const grants=createPdfStudyNoteGrantReference({now:()=>time,limits:{grantTtlMs:5_000,maxAccountConcurrent:1}});
  const stages=new Map();
  const requests=[];
  const calls=[];
  const confirmations=[];
  let active;
  return {
    grants,stages,requests,calls,confirmations,
    stage(dto) {
      const wire=parsePdfStudyNoteBatchRequest(dto);
      assert.equal(wire.chunks.length,1);
      assert.ok([oldText,freshText].includes(wire.chunks[0].text),'only known fixture data can be staged');
      const id=randomUUID();
      // A privileged test bridge fixes the synthetic account/session and binds one checked DTO.
      // This is deliberately not a deployable client attestation or real session verifier.
      const binding={accountId:'synthetic_account',sessionId:'synthetic_session',runId:id};
      const serialized=JSON.stringify(wire);
      const selectionDigest=grants.registerCheckedSelection(binding,{
        revision:digest('test-fixture-checked-p2:'+id),
        batches:[{batchId:wire.batchId,digest:pdfStudyNoteBatchDigest(wire),requestBytes:Buffer.byteLength(serialized)}],
      });
      assert.ok(selectionDigest);
      stages.set(id,{binding,selectionDigest,serialized});
      return id;
    },
    confirm(id) {
      const stage=stages.get(id);if(!stage)return false;
      const granted=grants.recordConfirmedSend({
        kind:'pdf_notes_send_confirmed',eventId:'fixture_click_'+id,binding:stage.binding,selectionDigest:stage.selectionDigest,
      });
      confirmations.push(granted);
      if(granted)active=stage;
      if(options.expireBeforePost)time+=5_001;
      return granted;
    },
    dismiss(id) {
      const stage=stages.get(id);if(!stage)return;
      grants.revokeRun(stage.binding);
      if(active===stage)active=undefined;
    },
    active:()=>active,
    recordTransport(request,signal) {
      const body=request.contents[0].parts[0].text;
      const wire=parsePdfStudyNoteBatchRequest(JSON.parse(body));
      assert.equal(wire.chunks.length,1);
      assert.deepEqual(request.contents,[{role:'user',parts:[{text:body}]}]);
      assert.equal(request.config.tools,undefined);
      assert.equal(request.config.cachedContent,undefined);
      assert.equal(request.config.automaticFunctionCalling.disable,true);
      assert.equal(request.config.httpOptions.retryOptions.attempts,1);
      const call={body,signal,release:undefined};
      calls.push(call);
      const marker=wire.chunks[0].text.includes('REPLACED_NOTE_CANARY')?'REPLACED_NOTE_CANARY':'SELECTED_PAGE_CANARY';
      const result={candidates:[{finishReason:'STOP',index:0,content:{role:'model',parts:[{text:JSON.stringify({
        batchId:wire.batchId,
        chunks:[{chunkId:wire.chunks[0].chunkId,disposition:'noted'}],
        sections:[{kind:'concept',heading:'Approved synthetic study note',paragraphs:['Only cited '+marker],chunkIds:[wire.chunks[0].chunkId]}],
      })}]}}]};
      if(!options.holdTransport)return Promise.resolve(result);
      // Deliberately keep the raw provider alive after disconnect to test lease lifetime.
      return new Promise(resolve=>{call.release=()=>resolve(result);}).finally(()=>{call.settled=true;});
    },
    dispose() {
      for(const call of calls)call.release?.();
      grants.dispose();
    },
  };
}

async function serverFor(flag,mode,temp) {
  const [{createServer},{default:react}]=await Promise.all([import('vite'),import('@vitejs/plugin-react')]);
  const alias=path.join(__dirname,'pdfNotesRouteTestPorts.tsx');
  const requestLocal=new AsyncLocalStorage();
  let route,activeFixture;
  const server=await createServer({
    root,mode,configFile:false,cacheDir:path.join(temp,flag+'-'+mode),plugins:[react(),{
      name:'isolated-pdf-notes-consent-test-mount',
      configureServer(vite) {
        vite.middlewares.use((req,res,next)=>{
          if(req.url?.split('?',1)[0]!==endpoint)return next();
          const host=activeFixture;
          if(!host){res.statusCode=403;res.end();return;}
          const storage={host,approved:host.active(),lease:undefined};
          host.requests.push({method:req.method,origin:req.headers.origin,auth:req.headers.authorization,cookie:req.headers.cookie});
          // A request-local holder bridges the existing boolean reservation signature.
          // The lease actually encloses transport settlement; finally abandons only if unused.
          void requestLocal.run(storage,async()=>{
            try { await route(req,res); }
            catch(error){res.destroy(error);}
            finally { storage.lease?.abandon(); }
          });
        });
      },
    }],
    define:{'import.meta.env.VITE_STUDYFLOW_PDF_LOCAL_PREVIEW':flag==='default'?'undefined':JSON.stringify(flag)},
    resolve:{alias:[
      {find:/^(?:\.\.\/)+firebase\/AuthContext$/u,replacement:alias},
      {find:/^(?:\.\.\/)+assistant\/AssistantContext$/u,replacement:alias},
    ]},
    server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,
      fs:{allow:[root,fs.realpathSync(path.join(root,'node_modules')),temp]}},
  });
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  const shapedTransport=createPdfStudyNoteGeminiTransport('gemini-3.8-flash',params=>{
    const state=requestLocal.getStore();
    assert.ok(state);
    const body=params.contents[0].parts[0].text;
    assert.equal(body,state.approved.serialized,'provider input must be exactly the click-approved canonical DTO');
    return state.host.recordTransport(params,params.config.abortSignal);
  });
  route=createPdfStudyNoteBatchRoute({
    origin,
    authorizeApprovedRun:async function(context){
      const state=requestLocal.getStore();
      if(!state?.approved||context.origin!==origin||context.remoteAddress!=='127.0.0.1'||context.cookie||context.authorization)return;
      const grant=state.host.grants.authorize(state.approved.binding);
      if(!grant)return;
      return {signal:grant.signal,isCurrent:grant.isCurrent,getAuthorizedBatchDigest:grant.getAuthorizedBatchDigest,
        reserveProviderAttempt:async (attempt,signal)=>{
          if(state.lease)return false;
          state.lease=grant.reserveProviderAttempt(attempt,signal);
          return !!state.lease;
        },
      };
    },
    transport:async (request,signal)=>{
      const state=requestLocal.getStore();
      assert.ok(state?.lease,'never dispatch without a request-local approved lease');
      signal.throwIfAborted();
      return withPdfStudyNoteAttemptLease(state.lease,attemptSignal=>shapedTransport(request,attemptSignal));
    },
  });
  return {origin,server,use(host){activeFixture=host;}};
}

const button=(page,name)=>page.getByRole('button',{name,exact:true});
const dialog=page=>page.getByRole('dialog',{name:'Inspect local PDFs',exact:true});
const consent=page=>page.getByRole('region',{name:'Synthetic upload consent',exact:true});
const result=page=>page.getByRole('region',{name:'Injected analysis preview',exact:true});
async function readBeforeSend(page,file=old,alreadyOpen=false){
  if(!alreadyOpen)await button(page,'Inspect PDFs').click();
  await dialog(page).waitFor({state:'visible'});
  const choose=page.waitForEvent('filechooser');
  await dialog(page).getByLabel('Choose local PDF files').click();
  await (await choose).setFiles(file);
  await dialog(page).getByText('PDF 1: private-original-filename.pdf (2 viewer pages)',{exact:true}).click();
  await dialog(page).getByText('Viewer page 1: Not selected',{exact:true}).waitFor({state:'visible'});
  await dialog(page).getByText('Viewer page 2: Text extracted',{exact:true}).waitFor({state:'visible'});
  await button(page,'Run injected analysis').click();
  await consent(page).waitFor({state:'visible'});
  const exact=await consent(page).getByLabel('Exact JSON sent to the synthetic endpoint').textContent();
  const dto=JSON.parse(exact);
  assert.deepEqual(Object.keys(dto).sort(),['batchId','chunks','outputLanguage']);
  assert.equal(dto.chunks.length,1);
  assert.deepEqual(Object.keys(dto.chunks[0]).sort(),['chunkId','text']);
  assert.doesNotMatch(exact,/UNCHECKED_PAGE_MUST_NOT_LEAVE|private-original|private-chapter|fixture-auth|WORKSPACE_PRIVATE_CANARY|%PDF-/u);
  return exact;
}
async function zeroWrites(page, allowedPreferenceKeys = []){
  const status=await page.evaluate((allowedKeys)=>({workspace:window.__PDF_NOTES_ROUTE_FIXTURE__.writes(),
    notes:window.__PDF_NOTES_ROUTE_FIXTURE__.noteCount(),local:localStorage.getItem('synthetic-notes-consent-seed'),
    storage:window.__syntheticNotesConsentStorageWrites.filter(entry =>
      entry.method !== 'setItem' || !allowedKeys.includes(entry.key))}),allowedPreferenceKeys);
  assert.deepEqual(status,{workspace:0,notes:0,local:seed,storage:[]});
}
const wait=async predicate=>{
  for(let n=0;n<500;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.fail('timed out waiting for host observation');
};
async function checkCold(page,host,urls){
  await button(page,'Create new note').waitFor();assert.equal(await button(page,'Inspect PDFs').count(),0);
  assert.equal(host.stages.size,0);assert.equal(host.requests.length,0);assert.equal(host.calls.length,0);
  assert.ok(!urls.some(url=>/NotesPdfLocalPreview|pdfStudyNotePreviewAdapter|pdf\.worker/u.test(url)));
  await zeroWrites(page);
}
async function checkApproved(page,host){
  const preview=await readBeforeSend(page);
  assert.equal(JSON.parse(preview).chunks[0].text,oldText);
  assert.equal(host.stages.size,0);assert.equal(host.requests.length,0);assert.equal(host.calls.length,0);assert.equal(host.confirmations.length,0);
  await button(page,'Confirm and send selected text').evaluate(el=>{el.click();el.click();});
  await result(page).getByText('Only cited SELECTED_PAGE_CANARY',{exact:true}).waitFor();
  const refs=result(page).getByRole('list',{name:'Verified local viewer-page citations'});
  await refs.getByText('PDF 1, viewer page 2',{exact:true}).waitFor();
  assert.equal(await refs.getByRole('listitem').count(),1);
  assert.equal(host.calls.length,1);assert.equal(host.requests.length,1);assert.deepEqual(host.confirmations,[true]);
  assert.equal(host.calls[0].body,preview);
  assert.deepEqual(host.requests.map(r=>[r.auth,r.cookie]),[[undefined,undefined]]);
  await zeroWrites(page);
}
async function checkDeclined(page,host){
  await readBeforeSend(page);
  await button(page,'Cancel selected text send').click();
  await consent(page).waitFor({state:'hidden'});
  await result(page).getByText('0 / 1 viewer pages accounted for',{exact:true}).waitFor();
  assert.equal(host.stages.size,0);assert.equal(host.confirmations.length,0);assert.equal(host.requests.length,0);assert.equal(host.calls.length,0);
  await zeroWrites(page);
}
async function checkExpired(page,host){
  await readBeforeSend(page);
  await button(page,'Confirm and send selected text').click();
  await page.getByText('Synthetic endpoint returned 403.',{exact:true}).waitFor();
  await result(page).getByText('0 / 1 viewer pages accounted for',{exact:true}).waitFor();
  assert.equal(host.calls.length,0);assert.equal(host.requests.length,1);assert.deepEqual(host.confirmations,[true]);
  assert.equal(await result(page).getByRole('list',{name:'Verified local viewer-page citations'}).count(),0);
  await zeroWrites(page);
}
async function checkRevoked(page,host,reason){
  if(reason==='restore'){
    await page.waitForFunction(()=>!!window.__PDF_NOTES_ROUTE_FIXTURE__);
    await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.initializeBrowserWorkspace());
  }
  await page.getByText('private-chapter-one',{exact:true}).waitFor();
  await readBeforeSend(page);
  await button(page,'Confirm and send selected text').click();
  await wait(()=>host.calls.length===1);
  if(reason==='cancel')await button(page,'Close PDF inspection').click();
  if(reason==='chapter')await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setChapter('private-chapter-two'));
  if(reason==='account')await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.setAccount('another-fixture-user',true));
  if(reason==='route')await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.leaveNotes());
  if(reason==='restore'){
    const restored=await page.evaluate(()=>window.__PDF_NOTES_ROUTE_FIXTURE__.restoreSameIds());
    assert.ok(restored.sameIds&&restored.payloadChanged&&restored.after>restored.before);
  }
  if(reason!=='source')await dialog(page).waitFor({state:'hidden'});
  if(reason==='source'){
    const preview=await readBeforeSend(page,fresh,true);
    assert.equal(JSON.parse(preview).chunks[0].text,freshText);
  }
  await wait(()=>host.calls[0].signal.aborted);
  if(reason==='source'){
    // Aborted client/route has settled, but the first actual synthetic transport is still pending.
    // A second confirmed POST must not escape the held account concurrency lease.
    await button(page,'Confirm and send selected text').click();
    await page.getByText('Synthetic endpoint returned 429.',{exact:true}).waitFor();
    assert.equal(host.calls.length,1);assert.equal(host.requests.length,2);
  }
  host.calls[0].release();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.getByText('Only cited SELECTED_PAGE_CANARY',{exact:true}).count(),0);
  assert.equal(await page.getByText('Only cited REPLACED_NOTE_CANARY',{exact:true}).count(),0);
  if(reason==='source') {
    await wait(()=>host.calls[0].settled);
    const preview=await readBeforeSend(page,fresh,true);
    await button(page,'Confirm and send selected text').click();
    await wait(()=>host.calls.length===2);
    assert.equal(host.calls[1].body,preview);
    host.calls[1].release();
    await result(page).getByText('Only cited REPLACED_NOTE_CANARY',{exact:true}).waitFor();
    assert.equal(await page.getByText('Only cited SELECTED_PAGE_CANARY',{exact:true}).count(),0);
    assert.equal(host.requests.length,3);
  }
  // The synthetic restore intentionally uses the signed-in workspace and its two companion preferences.
  await zeroWrites(page, reason === 'restore' ? [
    'studyflow.companion.ledger.v1.account.fixture-auth-account-a',
    'studyflow.companion.followups.v1.account.fixture-auth-account-a',
  ] : []);
}

async function scenario(browser,mount,options,check,query='?provider=consent'){
  const fixture=hostState(options);mount.use(fixture);
  const context=await browser.newContext({serviceWorkers:'block'});
  const urls=[],outside=[],errors=[],posted=[];
  try{
    await context.route('**/*',action=>{
      const url=action.request().url();
      if(new URL(url).origin===mount.origin){
        urls.push(url);
        if (new URL(url).pathname===endpoint) posted.push(action.request().postData());
        return action.continue();
      }
      outside.push(url);return action.abort('blockedbyclient');
    });
    await context.addInitScript(value=>{
      localStorage.setItem('synthetic-notes-consent-seed',value);window.__syntheticNotesConsentStorageWrites=[];
      for(const method of ['setItem','removeItem','clear']){
        const native=Storage.prototype[method];
        Storage.prototype[method]=function(...args){
          if(method==='setItem'||(method==='clear'?this.length>0:this.getItem(args[0])!==null))
            window.__syntheticNotesConsentStorageWrites.push({method,key:String(args[0] ?? '')});
          return native.apply(this,args);
        };
      }
    },seed);
    const page=await context.newPage();
    await page.exposeBinding('__pdfConsentStage',(_source,request)=>fixture.stage(request));
    await page.exposeBinding('__pdfConsentConfirm',(_source,id)=>fixture.confirm(id));
    await page.exposeBinding('__pdfConsentRevoke',(_source,id)=>fixture.dismiss(id));
    page.on('pageerror',error=>errors.push(error));
    page.setDefaultTimeout(12_000);
    await page.goto(mount.origin+'/tests/notes/pdfNotesRouteAcceptance.html'+query);
    try{await check(page,fixture,urls);}
    catch(error){console.error('Fixture:',(await page.locator('body').innerText()).slice(0,2400));throw error;}
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    assert.equal(posted.length,fixture.requests.length);
    for(const body of posted)
      assert.ok([...fixture.stages.values()].some(stage=>stage.serialized===body),
        'real browser POST bytes must equal a locally displayed consent DTO exactly');
  }finally{await context.close();fixture.dispose();}
}

async function main(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studyflow-pdf-consent-test-'));
  let browser;const mounts=[];
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.PIP_CHROMIUM_PATH,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
    for(const [flag,mode] of [['default','development'],['true','sites'],['true','development']])
      mounts.push(await serverFor(flag,mode,temp));
    const [off,sites,on]=mounts;
    await scenario(browser,off,{},checkCold);await scenario(browser,sites,{},checkCold);
    console.log('PASS default OFF and Sites are cold');
    await scenario(browser,on,{},checkApproved);
    console.log('PASS exact one-page consent / HTTP / one citation; double click did not repeat');
    await scenario(browser,on,{},checkDeclined);await scenario(browser,on,{expireBeforePost:true},checkExpired);
    console.log('PASS declined and expired consent fail closed');
    for(const reason of ['cancel','chapter','account','route','source','restore']){
      await scenario(browser,on,{holdTransport:true},(page,host)=>checkRevoked(page,host,reason),
        '?provider=consent'+(reason==='restore'?'&restore=browser':''));
      console.log('PASS no stale preview after '+reason);
    }
    console.log('PASS synthetic loopback consent/lease/route composition; no app enablement, external calls, or workspace writes.');
  }finally{await browser?.close();await Promise.all(mounts.map(m=>m.server.close()));fs.rmSync(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
