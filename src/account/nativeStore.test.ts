import test from 'node:test';
import assert from 'node:assert/strict';
import {Sessions} from './session';
import {focusStore} from './nativeStore';
import {recordApprovedFocus, type FocusSnapshot} from '../assistant/focusRepository';
import type {PastFocus} from '../assistant/dispatcher';
import fixture from '../../docs/parallel/E/a10.json' with {type:'json'};

test('E A10 adapter keeps storage revision distinct, validates owner and blocks old callbacks', async()=>{
  const c=fixture.request as PastFocus;
  const {project,uid,workspace}=c;
  const sessions=new Sessions();
  const identity={project,uid,workspace,device:'pc',googleSub:'g'};
  const s=sessions.open(identity);
  const expires=fixture.now+100;
  let row:{data:FocusSnapshot;revision:number}={revision:10,data:{
    grants:[{...c,expires,revoked:false}],reviews:[{request:c,expires,state:'approved'}],
    effects:[],outbox:[],study:{project,ownerUid:uid,workspaceId:workspace,revision:4,
      subjects:[c.subjectId],tasks:[],blocks:[],goals:[],history:[],receipts:[]}
  }};
  const store=focusStore(sessions,s,'test',{
    async read(){return row;},
    async commit(h,expected,operation,data){
      assert.equal(h,'test');
      assert.equal(row.revision,expected);
      row={data,revision:expected+1};
      return {operation,entity:'focus',revision:row.revision};
    },
  });
  await recordApprovedFocus(sessions,s,store,c,'outbox',()=>fixture.now);
  await recordApprovedFocus(sessions,s,store,c,'outbox',()=>fixture.now);
  assert.equal(row.data.effects.length,1);
  assert.equal(row.data.outbox.length,1);
  await assert.rejects(store.update(s,x=>{x.study.ownerUid='B';}));
  assert.equal(row.data.study.ownerUid,uid);
  const noop=async()=>{};
  await sessions.leave(s,{stopJobs:noop,flush:noop,clearViews:noop,close:noop});
  await assert.rejects(store.read(sessions.open(identity)));
});
