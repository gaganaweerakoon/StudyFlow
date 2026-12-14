import assert from 'node:assert/strict';
import test from 'node:test';
import {Sessions} from '../account/session';
import {bindFocusInbox, type InboxGateway} from './focusInbox';
import type {FocusSnapshot} from '../assistant/focusRepository';
import type {FocusPort} from '../account/nativeStore';
import type {PastFocus} from '../assistant/dispatcher';
import fixture from '../../docs/parallel/E/a10.json' with {type:'json'};
import {applyStudy} from '../study/operations';
import {projectHistory} from '../utils/focusCredits';

function setup(){
  const sessions=new Sessions();
  const c=fixture.request as PastFocus;
  const {project,uid,workspace}=c;
  const s=sessions.open({project,uid,workspace,googleSub:'sub-a',device:'pc'},true);
  const owner={project,ownerUid:uid,workspaceId:workspace};
  const state={online:true,time:fixture.now};
  const db:{revision:number;data:FocusSnapshot}={revision:1,data:{
    study:{...owner,subjects:[c.subjectId],tasks:[],history:[],receipts:[],goals:[],blocks:[],revision:2},
    effects:[],reviews:[],outbox:[],grants:[]
  }};
  const port:FocusPort={async read(){return structuredClone(db)},async commit(h,v,operation,data){
    assert.equal(h,'handle');assert.equal(v,db.revision);db.data=structuredClone(data);
    return {entity:'focus',operation,revision:++db.revision};
  }};
  const gateway:InboxGateway={async authorize(){return state.online ?
    {status:'verified',permission:{...c,expires:fixture.now+100,revoked:false}} : {status:'denied'}}};
  assert.equal(bindFocusInbox(sessions,s,'handle',port),undefined);
  const open=()=>bindFocusInbox(sessions,s,'handle',port,gateway,()=>state.time)!;
  return {c,inbox:open(),open,db,state,owner};
}
test('A10 B session/store and D reducer with fresh gateway checks, correction and cancellation',async()=>{
  const {c,inbox,open,db,state,owner}=setup();
  await inbox.propose(c);
  await assert.rejects(inbox.review({...c,endMs:c.endMs-1},'approved'));
  await inbox.review(c,'approved');
  state.online=false;
  await assert.rejects(inbox.apply(c,'outbox'));
  assert.equal(db.data.study.history.length,0);
  state.online=true;
  assert.deepEqual(await open().apply(c,'outbox'),fixture.receipt);
  assert.equal(projectHistory(db.data.study.history[0],'Focus')?.durationMinutes,30);
  const past=db.data.study.history[0].versions[0]!;
  for(const action of [{kind:'correct',id:c.entityId,past:{...past,end:new Date(c.endMs-60000).toISOString()}},
    {kind:'cancel',id:c.entityId}] as const){
    const result=applyStudy(db.data.study,{...owner,baseRevision:db.data.study.revision,
      operationId:action.kind,action},fixture.now);
    assert.equal(result.status,'prepared');
    db.data.study=result.next;
    assert.deepEqual(await open().apply(c,'outbox'),fixture.receipt);
  }
  assert.equal(db.data.study.history.length,1);
  assert.equal(projectHistory(db.data.study.history[0],'Focus'),undefined);
  assert.equal(db.data.outbox.length,1);
  assert.deepEqual(db.data.grants,[]);
  db.data.study.history[0].versions[0]!.subjectId='other';
  await assert.rejects(inbox.read());
});
test('A10 decline, cancel, lease expiry and stale targets survive reopening',async()=>{
  for(const decision of ['declined','cancelled','expired','stale']){
    const {c,inbox,open,db,state}=setup();
    await inbox.propose(c);
    await inbox.review(c,decision==='declined'?'declined':'approved');
    if(decision==='cancelled') await inbox.review(c,'cancelled');
    if(decision==='expired') state.time+=100;
    if(decision==='stale') db.data.study.history.push({id:c.entityId,versions:[null]});
    await assert.rejects(open().apply(c,'independent'));
    assert.equal(db.data.effects.length,0);
    if(decision==='stale') assert.equal(db.data.outcomes?.[0].state,'conflicted');
  }
});
test('duplicate requests leave the store revision alone, revoked local permissions override leases',async()=>{
  const {inbox,db,c}=setup();
  inbox.subscribe(()=>{throw Error('observer')});
  await inbox.propose(c);
  const proposed=db.revision;
  await inbox.propose(c);
  assert.equal(db.revision,proposed);
  db.data.grants.push({...c,expires:fixture.now+50,revoked:true});
  await assert.rejects(inbox.review(c,'approved'),/Revoked/);
  db.data.grants=[];
  await inbox.review(c,'approved');
  await inbox.apply(c,'independent');
  const saved=db.revision;
  await inbox.apply(c,'independent');
  assert.equal(db.revision,saved);
  assert.equal(db.data.outbox.length,0);
});
