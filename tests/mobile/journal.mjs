// Run with node --import fake-indexeddb/auto --import tsx --test tests/mobile/journal.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,freshTask} from '../../src/mobile/standalone/model.ts';
import {workspace,backup,restore} from '../../src/mobile/standalone/storage.ts';
import {deletions} from '../../src/mobile/standalone/journal.ts';

test('upgrade, rapid edits, stale writers, aborted transactions, reopen and reset',async()=>{
  const old={...empty(),tasks:[freshTask('පාඩම')]};
  await new Promise((resolve,reject)=>{
    const request=indexedDB.open('studyflow-standalone',1);
    request.onupgradeneeded=()=>{
      const table=request.result.createObjectStore('phone');
      table.put(old,'data');
      table.put(8,'revision');
    };
    request.onsuccess=()=>{request.result.close();resolve()};
    request.onerror=()=>reject(request.error);
  });
  const phone=await workspace(),stale=await workspace();
  assert.deepEqual(phone.data,old);
  await phone.transition(0,j=>{j.baseline='paired'});
  const next={...old,tasks:[{...old.tasks[0],title:'edited'}]};
  await Promise.all([phone.write(next),phone.write(empty())]);
  await assert.rejects(stale.write(old));
  const reopened=await workspace();
  const state=reopened.journal();
  assert.deepEqual(state,phone.journal());
  assert.equal(state.pending.length,2);
  assert.equal(new Set(state.pending.map(x=>x.id)).size,2);
  assert.deepEqual(deletions(state),['tasks/'+old.tasks[0].id]);
  assert.equal(reopened.data.tasks.length,0);
  const put=IDBObjectStore.prototype.put;
  try{
    IDBObjectStore.prototype.put=function(value,key){
      if(key==='data')throw new DOMException('No space','QuotaExceededError');
      return put.call(this,value,key);
    };
    await assert.rejects(reopened.write(old));
  }finally{IDBObjectStore.prototype.put=put}
  assert.deepEqual((await workspace()).journal(),state);
  await reopened.write(old,true);
  assert.equal(reopened.journal().baseline,undefined);
  assert.deepEqual(deletions(reopened.journal()),[]);
  const raw=await backup(old);
  assert.ok(!raw.includes(state.phone));
  assert.deepEqual(restore(raw),old);
});

import {prepare,applyCommit,acknowledge} from '../../src/mobile/standalone/transactions.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
test('restart at prepare and apply, duplicate commit, later edit and missing ack',async()=>{
  const phone=await workspace();
  const rev=phone.journal().rev;
  await phone.transition(rev,j=>{j.peer='pin';j.pc='windows'});
  const updated={...phone.data,tasks:[{...phone.data.tasks[0],title:'PC'}]};
  const key='tasks/'+updated.tasks[0].id;
  const packet={phoneRev:rev,pcRev:2,pc:'windows',tx:'transfer',planId:'plan',choices:{[key]:'pc'},
    reviewed:true,raw:await encodePhone(updated)};
  const check=()=>{};
  await assert.rejects(prepare(phone,phone.data,{...packet,reviewed:false},false,check));
  const plan={id:'plan',pcRev:2,phoneRev:rev,rows:[{id:key,key,kind:'edit',
    pc:updated.tasks[0],phone:phone.data.tasks[0],options:['pc','phone']}]};
  await assert.rejects(prepare(phone,phone.data,packet,false,check,{...plan,id:'expired'}));
  const injected=await encodePhone({...updated,tasks:[...updated.tasks,freshTask('deferred')]});
  await assert.rejects(prepare(phone,phone.data,{...packet,raw:injected},false,check,plan),/Deferred/);
  await prepare(phone,phone.data,packet,false,check,plan);
  const ready=await workspace();
  assert.equal(ready.journal().stage.tx,packet.tx);
  assert.notEqual(ready.data.tasks[0].title,'PC');
  await assert.rejects(applyCommit(ready,{...packet,raw:'{}'},check));
  await applyCommit(ready,packet,check);
  const committed=await workspace();
  assert.equal(committed.data.tasks[0].title,'PC');
  assert.equal(committed.journal().receipt,packet.tx);
  await assert.rejects(applyCommit(committed,packet,check));
  await committed.write({...committed.data,tasks:[{...updated.tasks[0],title:'later'}]});
  await assert.rejects(acknowledge(committed,'wrong'));
  await acknowledge(committed,packet.tx);
  const final=await workspace();
  assert.equal(final.journal().pending.filter(x=>x.key===key).length,1);
  assert.equal(final.data.tasks[0].title,'later');
  assert.equal(final.journal().receipt,undefined);
});

test('claimed transfer IDs survive restores and stay out of portable backups',async()=>{
  const store=await workspace();
  await store.write({...store.data,lanClaims:['already-claimed']});
  const claimed=await workspace();
  assert.ok(!(await backup(claimed.data)).includes('already-claimed'));
  await claimed.write(empty(),true);
  assert.deepEqual((await workspace()).data.lanClaims,['already-claimed']);
});

test('restore invalidates pending stages and receipts from the previous history',async()=>{
  const phone=await workspace();
  const {rev,pc,peer}=phone.journal();
  await phone.transition(rev,j=>{
    j.stage={tx:'prepared',pc,peer,raw:'{}',rev,selected:[],choices:{},planId:'old-plan'};
  });
  await phone.write(phone.data,true);
  let reopened=await workspace();
  assert.equal(reopened.journal().stage,undefined);
  const current=reopened.journal().rev;
  await reopened.transition(current,j=>{
    j.baseline=j.receipt='pending-ack';
    j.receiptRev=current;
    j.applied=['tasks/old'];
  });
  await reopened.write(reopened.data,true);
  reopened=await workspace();
  const state=reopened.journal();
  assert.equal(state.pc,pc);
  assert.equal(state.peer,peer);
  for(const key of ['baseline','receipt','receiptRev','applied'])assert.equal(state[key],undefined);
  assert.deepEqual(deletions(state),[]);
});

test('reviewing a phone file uses persisted field order and byte equality',async()=>{
  const store=await workspace();
  const file=new Blob(['same bytes'],{type:'text/plain'});
  const draft={id:'n',title:'Note',subject:'',body:'',folder:'',assets:[{id:'f',file,name:'text.txt',ink:[]}],ink:[]};
  const source={...store.data,notes:[draft]};
  await store.write(source);
  const {rev,pc}=store.journal();
  const previous=globalThis.FileReader;
  globalThis.FileReader=class {
    async readAsDataURL(blob){
      this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  };
  try{
    const raw=await encodePhone((await workspace()).data);
    const key='notes/n';
    const plan={id:'note-plan',pcRev:4,phoneRev:rev,rows:[{id:key,key,options:['phone']}]};
    await prepare(store,source,{raw,pc,phoneRev:rev,pcRev:4,reviewed:true,tx:'note-tx',
      choices:{[key]:'phone'},planId:plan.id},false,()=>{},plan);
    assert.equal((await workspace()).journal().stage.tx,'note-tx');
  }finally{globalThis.FileReader=previous}
});
