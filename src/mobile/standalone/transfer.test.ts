import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkSize,transfer} from './transfer';
import {pack,unpack} from '../../companion/records';

test('one generation, ordered chunks and Unicode across chunk boundaries',async()=>{
  const packet={text:'සිංහල'.repeat(14000)};
  let upload='',generation='';
  const reply=pack(JSON.stringify(packet));
  const progress:number[]=[];
  assert.deepEqual(await transfer(packet,async(action,f:any)=>{
    generation ||= f.generation;
    assert.equal(f.generation,generation);
    if(action==='put'){
      assert.equal(f.offset,upload.length);
      upload+=f.chunk;
      if(f.final)assert.deepEqual(JSON.parse(unpack(upload)),packet);
      return {accepted:true};
    }
    return {total:reply.length,chunk:reply.slice(f.offset,f.offset+chunkSize),final:f.offset+chunkSize>=reply.length};
  },undefined,n=>progress.push(n)),packet);
  assert.equal(progress[0],chunkSize/reply.length);
  assert.equal(progress.at(-1),1);
});
test('reject malformed, truncated, oversized and revoked responses',async()=>{
  for(const result of [{chunk:'YQ==',total:8,final:true},{chunk:'',final:true},{chunk:'YQ==',final:false},
    {chunk:'A'.repeat(chunkSize+1),final:true},{chunk:'!!!!',final:true},{revoked:true}]){
    await assert.rejects(transfer({},async action=>action==='put'?{accepted:true}:result));
  }
});
test('cancel in flight and ignore late results',async()=>{
  const control=new AbortController();
  let calls=0;
  await assert.rejects(transfer({},async()=>{
    calls++;
    control.abort();
    return {accepted:true};
  },control.signal));
  assert.equal(calls,1);
});

import {Client,capabilities} from './client';
function fake(overrides:object){
  let reply='';
  return new Client('phone','windows',async(action,f:any)=>{
    if(action==='put'){
      const request=JSON.parse(unpack(f.chunk));
      reply=pack(JSON.stringify({...request,pc:'windows',session:'session',pcRev:1,
        capabilities,action:'snapshot',...overrides}));
      return {accepted:true};
    }
    return {chunk:reply,final:true};
  },new AbortController().signal);
}
test('negotiate once and fail closed on stale, foreign or legacy messages',async()=>{
  const client=fake({});
  assert.equal((await client.send(1,null,{action:'hello'})).action,'snapshot');
  assert.equal((await client.send(1,null,{action:'poll'})).seq,1);
  for(const patch of [{v:1},{v:3},{pc:'foreign'},{phone:'other'},{seq:2},{phoneRev:0},
    {requestId:'old'},{capabilities:['review']},{action:'commit'},{action:'unknown'}]){
    const invalid=fake(patch);
    await assert.rejects(invalid.send(1,null,{action:'hello'}));
    await assert.rejects(invalid.send(1,null,{action:'poll'}));
  }
});

test('reject ambiguous review keys and non-receipt acknowledgement replies',async()=>{
  const ambiguous=fake({action:'review',plan:{id:'review',pcRev:1,phoneRev:1,rows:[{
    id:'tasks/approved',key:'tasks/other',kind:'delete',pc:null,phone:{title:'Other'},options:['pc'],
  }]}});
  await assert.rejects(ambiguous.send(1,null,{action:'hello'}),/ambiguous review/);
  const receipt=fake({baseline:'tx'});
  await receipt.send(1,'tx',{action:'hello'});
  await assert.rejects(receipt.send(1,'tx',{action:'ack',tx:'tx'}),/Windows receipt/);
});

test('updated phone never grants older Windows automatic approval of offline phone edits',async()=>{
  let reply='';
  const client=new Client('phone','windows',async(action,f:any)=>{
    if(action==='put'){
      const request=JSON.parse(unpack(f.chunk));
      assert.ok(request.capabilities.includes('pc-review-live-v1'));
      assert.ok(!request.capabilities.includes('safe-reconnect-v1'));
      reply=pack(JSON.stringify({...request,session:'session',pcRev:1,capabilities,action:'prepare',
        tx:'tx',planId:'plan',raw:'{}',choices:{'tasks/offline':'phone'},reviewed:false,reconnectSafe:true}));
      return {accepted:true};
    }
    return {chunk:reply,final:true};
  },new AbortController().signal,true);
  await assert.rejects(client.send(1,'base',{action:'hello'}),/Review offline phone changes/);
});
