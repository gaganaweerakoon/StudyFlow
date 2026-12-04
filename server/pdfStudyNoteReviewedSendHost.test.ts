import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import type { AddressInfo } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PDF_STUDY_NOTE_BATCH_ENDPOINT } from './pdfStudyNoteBatchRoute.ts';

const {createReviewedSendHost}=createRequire(import.meta.url)('../tests/notes/pdfNotesReviewedSendHost.cjs');
const source='තාපය Reviewed fixture teaching.';
const dto=()=>({batchId:randomUUID(),outputLanguage:'und',chunks:[{chunkId:randomUUID(),text:source}]});

async function runHost(check:(host:ReturnType<typeof createReviewedSendHost>,origin:string)=>Promise<void>,hold=false) {
  const host=createReviewedSendHost([source,'a'.repeat(18001)],{hold});
  const server=httpServer((req,res)=>host.middleware(req,res,()=>{res.statusCode=404;res.end();}));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  host.wire(origin);
  try {await check(host,origin);}
  finally {host.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
}

test('reviewed send fixture admits only exact parsed approval from its session, origin and CSRF, once', async()=>{
  await runHost(async(host,origin)=>{
    const account=host.newSession(),other=host.newSession('independent synthetic account');
    const input=dto();
    const approval=host.approve(account,input);
    assert.ok(approval);
    const cookie=host.cookieFor(account);
    const send=(body:unknown,headers:Record<string,string>={})=>fetch(origin+PDF_STUDY_NOTE_BATCH_ENDPOINT,{
      method:'POST',headers:{origin,cookie,'Content-Type':'application/json','Authorization':'PdfFixture '+approval.ticket,
        'X-Pdf-Fixture-Csrf':approval.csrf,...headers},body:JSON.stringify(body),
    });
    const deniedHeaders: readonly Record<string,string>[] = [
      {cookie:''},{cookie:host.cookieFor(other)},{origin:'http://127.0.0.1:1'},{'X-Pdf-Fixture-Csrf':''},{Authorization:''},
    ];
    for (const headers of deniedHeaders) assert.equal((await send(input,headers)).status,403);
    assert.equal((await send({...input,unknown:'unlisted field'})).status,400);
    assert.equal((await send({...input,chunks:[]})).status,400);
    assert.equal((await send({...input,chunks:[{...input.chunks[0],text:'Not part of the review'}]})).status,403);
    assert.equal(host.upstream.length,0);

    // Reordering fields is the same parsed DTO, not a second approval.
    assert.equal((await send({chunks:input.chunks,outputLanguage:input.outputLanguage,batchId:input.batchId})).status,200);
    assert.equal(host.upstream.length,1);
    assert.equal(host.upstream[0].serialized,JSON.stringify(input));
    assert.equal((await send(input)).status,403);
    assert.equal(host.upstream.length,1);
    assert.equal(host.approve(account,{...dto(),chunks:[{chunkId:randomUUID(),text:'a'.repeat(18001)}]}),undefined);
    assert.equal(host.approve(account,{...dto(),chunks:[{chunkId:randomUUID(),text:'Outside checked fixture'}]}),undefined);
  });
});

test('review revoke refuses a pending send or discards a later stub response without a false receipt', async()=>{
  await runHost(async(host,origin)=>{
    const account=host.newSession(),input=dto();
    const send=(approval:{ticket:string;csrf:string})=>fetch(origin+PDF_STUDY_NOTE_BATCH_ENDPOINT,{
      method:'POST',headers:{origin,cookie:host.cookieFor(account),'Content-Type':'application/json',
        'Authorization':'PdfFixture '+approval.ticket,'X-Pdf-Fixture-Csrf':approval.csrf},body:JSON.stringify(input),
    });
    const earlier=host.approve(account,input);
    assert.ok(earlier && host.revoke(account,earlier.ticket));
    assert.equal((await send(earlier)).status,403);
    assert.equal(host.upstream.length,0);
    const live=host.approve(account,input);
    assert.ok(live);
    const request=send(live);
    for(let count=0;count<300&&!host.upstream.length;count++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(host.upstream.length,1);
    assert.equal(host.revoke(account,live.ticket),true);
    host.upstream[0].release();
    assert.equal((await request).status,409);
    assert.equal(host.upstream[0].signal.aborted,true);
    assert.equal(host.approve(account,input),undefined); // confirmation/run cap survives revoke
  },true);
});
