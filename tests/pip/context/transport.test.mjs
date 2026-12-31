import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {runInNewContext} from 'node:vm';

const output=await build({entryPoints:['.studyflow-preview/src/assistant/chatClient.ts'],
  bundle:true,write:false,format:'cjs',define:{'import.meta.env':'{}'}});
function client(fetch) {
  const module={exports:{}};
  runInNewContext("(function(){"+output.outputFiles[0].text+"})();",{module,fetch,AbortSignal,TextDecoder,
    window:{setTimeout,clearTimeout},crypto});
  return module.exports.sendChat;
}
const request={provider:'gemini',prompt:'Synthetic',history:[]};
const headers={'Content-Type':'application/x-ndjson'};

test('HTTP retries one short 503 before content and preserves UTF-8 across chunks',async()=>{
  let attempts=0,checks=0;
  const send=client(async()=>{
    if(++attempts===1) return new Response('private detail',{status:503,headers:{'Retry-After':'1'}});
    const data=new TextEncoder().encode('{"type":"text","text":"雨"}\n{"type":"done"}\n{"type":"text","text":"late"}');
    return new Response(new ReadableStream({start(c){
      for(const byte of data)c.enqueue(Uint8Array.of(byte));
      c.close();
    }}),{headers});
  });
  const result=await Array.fromAsync(send(request,undefined,new AbortController().signal,{beforeDispatch(){checks++;}}));
  assert.deepEqual(result.map(e=>e.type),['retry','text','done']);
  assert.equal(result[1].text,'雨');
  assert.deepEqual([attempts,checks],[2,2]);
});

test('HTTP stops on cancellation during backoff and drops diagnostics',async()=>{
  let calls=0;
  const send=client(async()=>{calls++;return new Response('private detail',{status:503,headers:{'Retry-After':'1'}});});
  const control=new AbortController();
  const events=send(request,undefined,control.signal,{beforeDispatch(){}});
  assert.equal((await events.next()).value.type,'retry');
  control.abort();
  await assert.rejects(events.next(),{name:'AbortError'});
  assert.equal(calls,1);
  const result=await Array.fromAsync(send(request,undefined,new AbortController().signal,{beforeDispatch(){},retry:false}));
  assert.equal(result[0].status,503);
  assert.doesNotMatch(JSON.stringify(result),/private detail/);
});
