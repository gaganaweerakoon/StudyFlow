import assert from 'node:assert/strict';
import test from 'node:test';
import {workspace} from '../../src/mobile/standalone/storage.ts';
import {deletions} from '../../src/mobile/standalone/journal.ts';
import {freshTask} from '../../src/mobile/standalone/model.ts';
import {confirmMatchingSnapshot,recoverMissingReceipt} from '../../src/mobile/standalone/transactions.ts';
Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=>null},configurable:true});

test('PC restore after lost acknowledgement keeps later edits and fences old tombstones',async()=>{
  const phone=await workspace();
  const task=freshTask('පාඩම');
  const first=await phone.write({...phone.data,tasks:[task]});
  await phone.transition(phone.journal().rev,j=>{
    j.pc='pc'; j.peer='pair'; j.baseline=j.receipt='last-commit'; j.receiptRev=j.rev;
    j.applied=['tasks/'+task.id];
  });
  const later=freshTask('Later offline edit');
  await phone.write({...first,tasks:[later]});
  const before=phone.journal();
  assert.deepEqual(deletions(before),['tasks/'+task.id]);
  await assert.rejects(recoverMissingReceipt(phone,before.rev,'wrong',()=>{}),/Stale/);
  await assert.rejects(recoverMissingReceipt(phone,before.rev,before.receipt,()=>{throw Error('paused')}),/paused/);
  assert.deepEqual(phone.journal(),before);
  await recoverMissingReceipt(phone,before.rev,before.receipt,()=>{});
  const reopened=await workspace();
  const restored=reopened.journal();
  assert.equal(restored.pc,'pc');
  assert.equal(restored.peer,'pair');
  assert.equal(restored.receipt,undefined);
  assert.equal(restored.baseline,undefined);
  assert.deepEqual(restored.pending,before.pending);
  assert.deepEqual(deletions({...restored,baseline:'new'}),[]);
  assert.deepEqual(reopened.data.tasks,[later]);
});

test('only a matching snapshot can compact redundant edits, never a newer revision',async()=>{
  const phone=await workspace();
  await phone.transition(phone.journal().rev,j=>{j.baseline='agreed'});
  await phone.write({...phone.data,tasks:[freshTask('One')]});
  const {rev}=phone.journal();
  await phone.write({...phone.data,tasks:[freshTask('Two')]});
  const latest=phone.journal();
  await assert.rejects(confirmMatchingSnapshot(phone,rev,'agreed',()=>{}),/changed/);
  await assert.rejects(confirmMatchingSnapshot(phone,latest.rev,'wrong',()=>{}),/changed/);
  assert.deepEqual(phone.journal(),latest);
  assert.ok(latest.pending.length);
  await confirmMatchingSnapshot(phone,latest.rev,'agreed',()=>{});
  const reopened=await workspace();
  assert.deepEqual(reopened.journal().pending,[]);
  assert.equal(reopened.journal().rev,latest.rev);
  assert.equal(reopened.data.tasks[0].title,'Two');
});

test('Android reads the shared v2 decision keys and rejects the wrong peer fixture',async()=>{
  const {default:vectors}=await import('../lan/v2.json',{with:{type:'json'}});
  const {Client}=await import('../../src/mobile/standalone/client.ts');
  const {pack,unpack}=await import('../../src/companion/records.ts');
  function peer(foreign){
    let raw;
    return new Client(vectors.hello.phone,null,async(action,fields)=>{
      if(action==='put'){
        const q=JSON.parse(unpack(fields.chunk));
        const response=foreign?vectors.wrongPeer:vectors.snapshotRequest;
        raw=pack(JSON.stringify({...response,requestId:q.requestId,seq:q.seq,
          ...(q.action==='snapshot'?{action:'review',plan:vectors.plan}:{})}));
        return {accepted:true};
      }
      return {chunk:raw,final:true};
    },new AbortController().signal);
  }
  const {phoneRev,baseline}=vectors.hello;
  await assert.rejects(peer(true).send(phoneRev,baseline,{action:'hello'}),/identity/);
  const client=peer(false);
  assert.equal((await client.send(phoneRev,baseline,{action:'hello'})).action,'snapshot');
  const reply=await client.send(phoneRev,baseline,{action:'snapshot',raw:'{}',deleted:[]});
  assert.deepEqual(reply.plan,vectors.plan);
  assert.equal(reply.plan.rows.filter(row=>vectors.partial.choices[row.key]).length,1);
});
