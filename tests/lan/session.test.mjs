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
test('ordered native chunks keep a large frame live across the heartbeat window', async () => {
  const { session, call, poll } = await start();
  session.observeTransfer('large-upload', 2400, 2395, 2400);
  session.observeTransfer('large-upload', 2400, 4795, 4800);
  session.observeTransfer('large-upload', 2400, 7195, 7200);
  assert.equal((await call(poll, 7220)).action, 'live');
  session.observeTransfer('large-upload', 7200, 9600, 9600, true);
  assert.equal((await call({ ...poll, seq: 2, requestId: 'r2' }, 11990)).action, 'live');
});
test('native progress cannot resurrect an expired session or extend paused approval', async () => {
  const { session, call, poll } = await start();
  session.observeTransfer('late', 3500, 3200, 3500);
  await assert.rejects(call(poll, 3500), /Session expired/);

  const paused = (await start()).session;
  paused.interrupt('paused');
  paused.observeTransfer('paused', 2400, 2395, 2400);
  assert.equal(paused.valid(2400), false);
});
test('an unfinished transfer cannot renew a replay or a replacement generation', async () => {
  const { session, call, poll } = await start();
  await call(poll);
  session.observeTransfer('replay', 2000, 2100, 2100);
  await assert.rejects(call(poll, 4000), /Session expired/);

  const other = await start();
  other.session.observeTransfer('unfinished', 2000, 2800, 2800);
  other.session.observeTransfer('replacement', 3100, 3200, 3200);
  await assert.rejects(other.call(other.poll, 3200), /Session expired/);
});
