import test from 'node:test';
import assert from 'node:assert/strict';
import fixtures from './v2.json' with {type:'json'};
import {request,checkReply,validateDecision,continuous} from '../../src/companion/protocol.ts';
test('v2 handshake, stale review, partial selection, retry and peer binding',()=>{
  const {hello,snapshotRequest,wrongPeer,partial,stale,plan,retransmission}=fixtures;
  checkReply(request(hello),snapshotRequest);
  assert.throws(()=>checkReply(hello,wrongPeer));
  validateDecision(plan,request(partial));
  assert.throws(()=>validateDecision(plan,request(stale)));
  assert.throws(()=>validateDecision(plan,{...partial,choices:{'tasks/y':'both'}}));
  assert.equal(request(retransmission).tx,request(structuredClone(retransmission)).tx);
  assert.equal(continuous(1,3001),false);
  assert.equal(continuous(1,0),false);
});
test('incompatible input never reaches the apply boundary',()=>{
  const workspaces=structuredClone(fixtures.plan);
  for(const invalid of [{action:'commit',raw:'{}'}, {...fixtures.hello,capabilities:[]},
    ...[1,3,undefined].map(v=>({...fixtures.hello,v}))]){
    assert.throws(()=>{request(invalid);workspaces.rows=[]});
    assert.throws(()=>{checkReply(fixtures.hello,invalid);workspaces.rows=[]});
  }
  assert.deepEqual(workspaces,fixtures.plan);
});
