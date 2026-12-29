import test from 'node:test';
import assert from 'node:assert/strict';
import {chunkSize,transfer} from './transfer';
import {pack,unpack} from '../../companion/records';

test('one generation, ordered chunks and Unicode across chunk boundaries',async()=>{
  const packet={text:'සිංහල'.repeat(14000)};
  let upload='',generation='';
  const reply=pack(JSON.stringify(packet));
  assert.deepEqual(await transfer(packet,async(action,f:any)=>{
    generation ||= f.generation;
    assert.equal(f.generation,generation);
    if(action==='put'){
      assert.equal(f.offset,upload.length);
      upload+=f.chunk;
      if(f.final)assert.deepEqual(JSON.parse(unpack(upload)),packet);
      return {accepted:true};
    }
    return {chunk:reply.slice(f.offset,f.offset+chunkSize),final:f.offset+chunkSize>=reply.length};
  }),packet);
});
test('reject malformed, truncated, oversized and revoked responses',async()=>{
  for(const result of [{chunk:'',final:true},{chunk:'YQ==',final:false},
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

import {decodeBytes,encodeBytes} from '../../companion/base64';

test('packet and attachment bytes match the prior wire format on modern and older WebViews',()=>{
  for (const size of [0,1,2,3,255,8191,8192,8193,280000]) {
    const bytes=Uint8Array.from({length:size},(_,i)=>i%256);
    const expected=Buffer.from(bytes).toString('base64');
    assert.equal(encodeBytes(bytes),expected);
    Object.defineProperty(bytes,'toBase64',{value:undefined});
    assert.equal(encodeBytes(bytes),expected);
    assert.deepEqual(decodeBytes(expected),new Uint8Array(bytes));
  }
  assert.equal(pack('පන්ති → 📖'),Buffer.from('පන්ති → 📖').toString('base64'));
  assert.throws(()=>unpack('a==='));
  assert.throws(()=>unpack('/w==')); // Valid bytes, invalid UTF-8.
});
