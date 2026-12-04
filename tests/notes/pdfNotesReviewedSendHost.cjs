// Dedicated loopback test host. This is not application auth or a deployable route mount.
const assert=require('node:assert/strict');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createHash,randomUUID}=require('node:crypto');
const {createPdfStudyNoteBatchRoute,createPdfStudyNoteGeminiTransport,pdfStudyNoteBatchDigest,PDF_STUDY_NOTE_BATCH_ENDPOINT:endpoint}
  =require('../../server/pdfStudyNoteBatchRoute.ts');
const {createPdfStudyNoteGrantReference,withPdfStudyNoteAttemptLease}=require('../../server/pdfStudyNoteGrantReference.ts');
const {parsePdfStudyNoteBatchRequest}=require('../../server/pdfStudyNoteBatchContract.ts');

const model='gemini-3.8-flash';
const cookieName='fixture_pdf_notes_session';

function createReviewedSendHost(allowedTexts,{hold=false}={}) {
  const current=new AsyncLocalStorage();
  const grants=createPdfStudyNoteGrantReference({limits:{
    grantTtlMs:30000,maxTrackedAccounts:2,maxTrackedRuns:16,maxTrackedRunsPerAccount:8,
    maxBatchesPerRun:1,maxConfirmationsPerRun:2,maxAccountAttempts:4,maxRunAttempts:2,maxBatchAttempts:2,
    maxAccountBytes:72000,maxRunBytes:36000,maxAccountConcurrent:1,maxRunConcurrent:1,maxBatchConcurrent:1,
  }});
  const sessions=new Map(),tickets=new Map(),active=new Map();
  const reviews=[],requests=[],upstream=[];
  let origin,route;
  function newSession(account='synthetic-reviewed-account') {
    assert.ok(sessions.size<2);
    const secret=randomUUID();
    const session=Object.freeze({secret,accountId:account,sessionId:randomUUID(),csrf:randomUUID()});
    sessions.set(secret,session);
    return session;
  }
  function cookieFor(session) {return cookieName+'='+session.secret;}
  function revoke(session,ticket) {
    const proof=tickets.get(ticket);
    if (!proof || proof.session!==session) return false;
    tickets.delete(ticket);
    if (active.get(proof.key)===ticket) {
      active.delete(proof.key);
      grants.clearCheckedSelection(proof.binding);
    }
    return true;
  }
  // Only a privileged fixture binding can call approve, never an HTTP body
  // masquerading as an identity/consent event. Its source is independently allowlisted.
  function approve(session,dto) {
    if (!session || sessions.get(session.secret)!==session || tickets.size>=16) return;
    let parsed;
    try {parsed=parsePdfStudyNoteBatchRequest(dto);}catch{return;}
    if (parsed.chunks.length!==1 || !allowedTexts.includes(parsed.chunks[0].text)) return;
    const serialized=JSON.stringify(parsed), bytes=Buffer.byteLength(serialized);
    if (bytes>18000 || Buffer.byteLength(parsed.chunks[0].text)>16000) return;
    const ticket=randomUUID();
    const binding=Object.freeze({accountId:session.accountId,sessionId:session.sessionId,runId:parsed.batchId});
    const key=JSON.stringify(binding);
    const prior=active.get(key);
    if (prior) revoke(session,prior);
    const digest=pdfStudyNoteBatchDigest(parsed);
    const selectionDigest=grants.registerCheckedSelection(binding,{
      revision:createHash('sha256').update(model+':'+digest).digest('hex'),batches:[{batchId:parsed.batchId,digest,requestBytes:bytes}],
    });
    if (!selectionDigest || !grants.recordConfirmedSend({kind:'pdf_notes_send_confirmed',eventId:ticket,binding,selectionDigest})) return;
    const proof={session,binding,key,serialized,consumed:false};
    tickets.set(ticket,proof);
    active.set(key,ticket);
    reviews.push({serialized,ticket});
    return {ticket,csrf:session.csrf};
  }
  function wire(mountOrigin) {
    origin=new URL(mountOrigin).origin;
    assert.match(origin,/^http:\/\/127[.]0[.]0[.]1:\d+$/u);
    const shaped=createPdfStudyNoteGeminiTransport(model,params=>{
      const observed=current.getStore();
      assert.ok(observed?.proof);
      const serialized=params.contents[0].parts[0].text;
      assert.equal(serialized,observed.proof.serialized);
      assert.equal(params.model,model);
      assert.equal(params.config.automaticFunctionCalling.disable,true);
      assert.equal(params.config.httpOptions.retryOptions.attempts,1);
      const wireInput=parsePdfStudyNoteBatchRequest(JSON.parse(serialized));
      const chunk=wireInput.chunks[0];
      const call={serialized,signal:params.config.abortSignal,release:undefined};
      upstream.push(call);
      const result={candidates:[{index:0,finishReason:'STOP',content:{role:'model',parts:[{text:JSON.stringify({
        batchId:wireInput.batchId,chunks:[{chunkId:chunk.chunkId,disposition:'noted'}],
        sections:[{kind:'concept',heading:'Shaped stub response',chunkIds:[chunk.chunkId],paragraphs:[chunk.text.trim()]}],
      })}]}}]};
      return hold ? new Promise(resolve=>{call.release=()=>resolve(result);}) : Promise.resolve(result);
    });
    route=createPdfStudyNoteBatchRoute({
      origin,
      async authorizeApprovedRun(context) {
        const state=current.getStore();
        const presented=(context.cookie??'').split(';').map(v=>v.trim())
          .filter(v=>v.startsWith(cookieName+'='));
        const session=presented.length===1 ? sessions.get(presented[0].slice(cookieName.length+1)) : undefined;
        const proof=tickets.get(/^PdfFixture ([a-f0-9-]{36})$/u.exec(context.authorization??'')?.[1]);
        if (!state || context.origin!==origin || context.remoteAddress!=='127.0.0.1' || !session ||
            !proof || proof.session!==session || proof.consumed || state.csrf!==session.csrf) return;
        const grant=grants.authorize(proof.binding);
        if (!grant) return;
        state.proof=proof;
        return {
          signal:grant.signal,isCurrent:grant.isCurrent,getAuthorizedBatchDigest:grant.getAuthorizedBatchDigest,
          async reserveProviderAttempt(input,signal) {
            // No await before marking the single-use ticket spent.
            if (state.lease || proof.consumed) return false;
            const lease=grant.reserveProviderAttempt(input,signal);
            if (!lease) return false;
            proof.consumed=true;
            state.lease=lease;
            return true;
          },
        };
      },
      async transport(request,signal) {
        const state=current.getStore();
        assert.ok(state?.lease);
        signal.throwIfAborted();
        return withPdfStudyNoteAttemptLease(state.lease,signal=>shaped(request,signal));
      },
    });
  }

  function middleware(req,res,next) {
    if (req.url?.split('?',1)[0]!==endpoint) return next();
    if (!route) {res.statusCode=503;res.end();return;}
    requests.push({method:req.method}); // No request text, tokens or private metadata.
    const state={csrf:req.headers['x-pdf-fixture-csrf']};
    void current.run(state,async()=>{
      try {await route(req,res);}
      catch(error){res.destroy(error);}
      finally {state.lease?.abandon();}
    });
  }
  function dispose() {grants.dispose();for(const call of upstream)call.release?.();sessions.clear();tickets.clear();active.clear();}
  return {wire,middleware,approve,revoke,newSession,cookieFor,dispose,reviews,requests,upstream,endpoint};
}

module.exports={createReviewedSendHost,cookieName};
