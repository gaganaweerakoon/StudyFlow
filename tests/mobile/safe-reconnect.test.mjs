// Independent phone transaction guard on a disposable synthetic journal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {empty} from '../../src/mobile/standalone/model.ts';
import {freshTask} from '../../src/mobile/standalone/model.ts';
import {encodePhone} from '../../src/mobile/standalone/projection.ts';
import {prepare} from '../../src/mobile/standalone/transactions.ts';

test('phone rejects overwriting pending local rows on reconnect even if the PC calls it safe', async () => {
  const x = freshTask('Phone offline edit');
  const y = freshTask('Other acknowledged row');
  const source = {...empty(), tasks:[x,y]};
  const rev = 3;
  const state = {phone:'phone',peer:'pair',pc:'windows',baseline:'shared',rev,
    pending:[{id:'change',key:'tasks/'+x.id,rev,deleted:false}]};
  const store = {journal:()=>structuredClone(state), async transition(expected, apply) {
    assert.equal(expected,state.rev);
    const next = structuredClone(state);
    await apply(next);
    Object.assign(state,next);
  }};
  const changed = {...source, tasks:[{...x,title:'Windows edit'},{...y,title:'Windows only edit'}]};
  const reply = {action:'prepare',tx:'new',pc:'windows',phoneRev:rev,baseline:'shared',
    reviewed:false,reconnectSafe:true,choices:{['tasks/'+x.id]:'pc',['tasks/'+y.id]:'pc'},planId:'fresh'};
  await assert.rejects(prepare(store,source,{...reply,raw:await encodePhone(changed)},false,()=>{}),
    /Review required after reconnect/);
  assert.equal(state.stage,undefined);
  assert.equal(source.tasks[0].title,'Phone offline edit');
  const safe = {...source,tasks:[source.tasks[0],changed.tasks[1]]};
  await assert.rejects(prepare(store,source,{...reply,baseline:'expired',raw:await encodePhone(safe)},false,()=>{}),
    /Review required after reconnect/);
  await prepare(store,source,{...reply,choices:{['tasks/'+y.id]:'pc'},raw:await encodePhone(safe)},false,()=>{});
  assert.deepEqual(state.stage.selected,['tasks/'+y.id]);
  assert.equal(source.tasks[0].title,'Phone offline edit');
});
