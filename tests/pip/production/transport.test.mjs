import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
const bundle = await build({
  stdin:{resolveDir:resolve('.studyflow-preview/src/assistant'),contents:
    "export * from './chatClient';export * from './outbound';export * from './studyPreferences'"},
  platform:'node',bundle:true,write:false,format:'esm',
  define:{'import.meta.env':'{}',__STUDYFLOW_EDITION__:'"offline"'},
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/^@tauri-apps\/api\/core$/},()=>({path:'ipc',namespace:'test'}));
    b.onLoad({filter:/ipc/,namespace:'test'},()=>({contents:
      'export class Channel{}; export const invoke=(...args)=>globalThis.ipc(...args), isTauri=()=>!!globalThis.ipc;'}));
  }}],
});
const {sendChat,outbound,snapshot,defaults,liveFact}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const request = {provider:'gemini',prompt:'Help',history:[],context:'',maxOutput:1200};
test('no repeated metadata outside disclosure, no durable one-turn preference',()=>{
  for(const k of Object.keys(defaults)){
    const result=outbound(snapshot(request),{...defaults,[k]:false},{...request,clientContext:'private title and style'});
    assert.doesNotMatch(JSON.stringify(result),/private title/);
  }
  assert.ok(liveFact('Answer briefly for this chat'));
  assert.ok(liveFact('Give a hint this time'));
  assert.ok(!liveFact('Give a hint before the solution'));
});
test('Stop releases a pending desktop request without waiting for IPC', {timeout:2000},async t=>{
  const controller=new AbortController();
  const calls=[];
  globalThis.ipc=async name=>{
    calls.push(name);
    if(name==='assistant_chat'){
      queueMicrotask(()=>controller.abort());
      return new Promise(()=>{});
    }
  };
  t.after(()=>delete globalThis.ipc);
  await assert.rejects(sendChat(request,undefined,controller.signal,{beforeDispatch(){}}).next(),{name:'AbortError'});
  assert.deepEqual(calls.slice(0,3),['stage_assistant_chat','assistant_chat','cancel_assistant_chat']);
});
test('one pre-output retry, no replay after output or quota, untrusted gateway body suppressed',async t=>{
  const original=globalThis.fetch;
  globalThis.window=globalThis;
  t.after(()=>{globalThis.fetch=original;delete globalThis.window;});
  for(const status of [503,429,200]){
    let checks=0;
    globalThis.fetch=async()=>status===200
      ? new Response('{"type":"text","text":"first"}\n{"type":"error","status":503}\n',{headers:{'Content-Type':'application/x-ndjson'}})
      : new Response('{"message":"untrusted gateway detail"}',{status,headers:{'Retry-After':'1'}});
    const events=await Array.fromAsync(sendChat(request,undefined,new AbortController().signal,{beforeDispatch(){checks++}}));
    assert.equal(checks,status===503?2:1);
    assert.doesNotMatch(JSON.stringify(events),/untrusted gateway/);
    assert.equal(events.at(-1).type,'error');
  }
});
