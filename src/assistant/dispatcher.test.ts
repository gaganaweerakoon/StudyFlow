import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from '../../docs/parallel/E/a10.json' with {type:'json'};
import {Sessions} from '../account/session.ts';
import {dispatchPastFocus, subjectTasks, type Applied, type FocusRecord, type FocusRepository,
  type PastFocus, type Permission, type Review} from './dispatcher.ts';

function setup() {
  const request = structuredClone(fixture.request) as PastFocus;
  const {project,uid,workspace} = request;
  const sessions = new Sessions();
  const session = sessions.open({project,uid,workspace,device:'windows',googleSub:'sub-a'});
  const expires = fixture.now + 100;
  const grant: Permission = {...request,expires,revoked:false};
  const review: Review = {request:structuredClone(request),expires,state:'approved'};
  const history: FocusRecord[] = [];
  let effect: Applied;
  const repo: FocusRepository = {
    async atomic(_,apply) {
      apply({grant:()=>grant,review:()=>review,applied:()=>effect,
        hasSubject:id=>id==='physics',revision:()=>history.length,
        createPast:c=>history.push({...c,revision:1}),save:e=>{effect=e}});
    },
    async committed(){return {effect,record:history[0]}}
  };
  const dispatch = (input=request)=>dispatchPastFocus(sessions,session,repo,input,()=>fixture.now);
  return {dispatch,request,history,grant,review,repo,session,sessions};
}

test('A10 local subject projection strips hidden fields and similar tasks',()=>{
  const {session,request}=setup();
  const task={...request,id:'task-1',title:'Review',body:'local'};
  assert.deepEqual(subjectTasks(session,'physics',[task,{...task,uid:'student-b'},{...task,subjectId:'math'}]),
    [{id:'task-1',title:'Review'}]);
});
test('A10 concurrent retry and later replay return one verified local result',async()=>{
  const {dispatch,history,request}=setup();
  for(const result of await Promise.all([dispatch(),dispatch()])) assert.deepEqual(result,fixture.receipt);
  assert.deepEqual(await dispatch(),fixture.receipt);
  await assert.rejects(dispatch({...request,startMs:request.startMs+1}),/mismatch/);
  assert.equal(history.length,1);
  assert.equal(history[0].endMs-history[0].startMs,1800000);
});
test('A10 fail closed before mutation',async()=>{
  for(const change of [{uid:'student-b'},{workspace:'other'},{principal:'other'},{subjectId:'math'},
    {endMs:fixture.now+1},{zone:'UTC'},{startMs:1},{entityId:'other'},{baseRevision:1},{extra:1},{scope:'delete'}]){
    const {dispatch,history,request}=setup();
    await assert.rejects(dispatch({...request,...change} as PastFocus));
    assert.equal(history.length,0);
  }
  for(const state of ['pending','cancelled','declined'] as const){
    const {dispatch,history,review}=setup();
    review.state=state;
    await assert.rejects(dispatch(),/Approval/);
    assert.equal(history.length,0);
  }
  for(const key of ['review','grant','revoked'] as const){
    const f=setup();
    if(key==='revoked') f.grant.revoked=true;
    else f[key].expires=fixture.now;
    await assert.rejects(f.dispatch());
    assert.equal(f.history.length,0);
  }
});
test('A10 stale approval and incorrect readback never report success',async()=>{
  const {dispatch,history,request}=setup();
  history.push({...request,revision:1});
  await assert.rejects(dispatch(),/Stale/);
  assert.equal(history.length,1);
  const f=setup();
  const read=f.repo.committed;
  f.repo.committed=async s=>{const r=await read(s,'op-1');return {...r,record:{...r.record,subjectId:'math'}}};
  await assert.rejects(f.dispatch(),/Unverified/);
  f.repo.committed=async s=>{const r=await read(s,'op-1');r.effect.receipt={...r.effect.receipt,link:'#wrong'};return r};
  await assert.rejects(f.dispatch(),/mismatch/);
  assert.equal(f.history.length,1);
});
test('A10 old callback after leave and reopen cannot write',async()=>{
  const {dispatch,sessions,session,repo,history}=setup();
  const atomic=repo.atomic;
  const noop=async()=>{};
  repo.atomic=async(s,apply)=>{
    await sessions.leave(s,{stopJobs:noop,clearViews:noop,flush:noop,close:noop});
    sessions.open(session);
    return atomic(s,apply);
  };
  await assert.rejects(dispatch(),/expired/);
  assert.equal(history.length,0);
});
