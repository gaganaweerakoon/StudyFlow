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
