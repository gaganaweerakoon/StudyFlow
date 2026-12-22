import test from 'node:test';
import assert from 'node:assert/strict';
import {Session} from '../../src/companion/session.ts';
import fixture from './v2.json' with {type:'json'};

const hello=fixture.hello;
const start=async()=>{
  const session=new Session('pair','pc-1',hello,0);
  const call=(q,now=0,peer='pair',action='live')=>session.exchange(peer,q,async()=>({
    pcRev:6,baseline:'b1',result:{action}
  }),()=>now);
  await call(hello,0,'pair','snapshot');
  const poll={...hello,session:session.id,pc:'pc-1',action:'poll',seq:1,requestId:'r1'};
  return {session,poll,call};
};
test('replay cached once, never extends the lease',async()=>{
  const {session,call,poll}=await start();
  const reply=await call(poll);
  assert.equal(session.state,'live');
  assert.equal(await call(poll,2999),reply);
  await assert.rejects(call(poll,3000));
  assert.equal(session.state,'interrupted');
});
test('pair swap, stale session, clock jump, skipped seq, old packet and invalidation',async()=>{
  for(const changes of [{pc:'wrong'},{phone:'wrong'},{session:'old'},{seq:3},{v:1},{action:'commit'}]){
    const {call,poll}=await start();
    await assert.rejects(call({...poll,...changes}));
    await assert.rejects(call(poll));
  }
  for(const state of ['paused','revoked','interrupted']){
    const {session,poll,call}=await start();
    session.interrupt(state);
    await assert.rejects(call(poll));
  }
  for(const [time,peer] of [[1,'new'],[-1,'pair'],[3001,'pair']]){
    const {call,poll}=await start();
    await assert.rejects(call(poll,time,peer));
  }
});
test('idle heartbeats stay small and omit records',async()=>{
  const {call,poll}=await start();
  for(let seq=1;seq<=100;seq++){
    const reply=await call({...poll,seq,requestId:'r'+seq},seq*500);
    assert.ok(JSON.stringify(reply).length<350);
    assert.equal('raw' in reply,false);
  }
});
