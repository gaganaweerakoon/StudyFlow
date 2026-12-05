import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FocusTimerState, WorkspaceSnapshot } from '../context/AppContext';
import { snapshotWriter, type StoredSnapshot } from '../desktop/storage';
import { commitCompanionSwitch } from './focusSwitchCommit';
import type { CompanionSwitchPlan, CompanionSwitchRequest } from './focusSwitch';

const start = Date.parse('2028-02-29T11:00:00Z');
const now = start + 600_000;
const timer: FocusTimerState = {
  startedAtMs:start, calendarSessionId:'synthetic-a', mode:'Stopwatch', phase:'focus', running:true,
  secondsLeft:0, totalSeconds:0, elapsedSeconds:600, subjectId:'physics', taskTitle:'Synthetic old',
  cycleCount:1, miniVisible:false, completionModalOpen:false, lastCompletedMinutes:0,
};
const request: CompanionSwitchRequest = {
  authority:'a9e4fbf9-272c-4b78-9273-dbf0cd17f693:0',
  id:'bd99c653-1e6e-4909-90ab-94a5616439c2',
  outgoing:{startedAtMs:start,calendarSessionId:'synthetic-a',phase:'focus',running:true},
  target:{id:'synthetic-b',startAtMs:now-30_000,durationMinutes:60,fingerprint:'a'.repeat(64)},
};
const baseline = {
  theme:'light',focusClock:{at:now,timer},focusHistory:[],xpPoints:100,
  tasks:[{id:'unrelated-task',title:'Preserve this task'}],
} as unknown as WorkspaceSnapshot;
const plan: CompanionSwitchPlan = {
  timer:{...timer, startedAtMs:now,calendarSessionId:'synthetic-b',elapsedSeconds:0, taskTitle:'Synthetic next',
    mode:'Custom',secondsLeft:3570,totalSeconds:3570},
  history:{id:'pc-switch-'+request.id,source:'pc',calendarSessionId:'synthetic-a',startedAtMs:start,
    endedAtMs:now,subjectId:'physics',taskTitle:'Synthetic old',mode:'Stopwatch',durationMinutes:10,
    completedAt:'2028-02-29',qualityRating:0},
  xpDelta:60,
};
type StoreMode = 'normal' | 'skip' | 'lost-ack' | 'foreign' | 'readback-throws' | 'unchanged-revision';
function fixture(mode: StoreMode) {
  let persisted:StoredSnapshot<WorkspaceSnapshot>={revision:8,data:structuredClone(baseline)};
  let saves=0;
  const writer = snapshotWriter<WorkspaceSnapshot>('workspace',8,{
    async load() {
      if (saves && mode==='readback-throws') throw Error('readback unavailable');
      return structuredClone(persisted);
    },
    async save(_doc, revision, data) {
      assert.equal(revision,persisted.revision);
      saves++;
      if (mode==='skip') throw Error('save failed before write');
      persisted={revision:mode==='unchanged-revision'?revision:revision+1,
        data:structuredClone(mode==='foreign'?{...data,xpPoints:0}:data)};
      if(mode==='lost-ack') throw Error('reply lost after commit');
      return persisted.revision;
    },
  });
  const run=(change:Partial<Parameters<typeof commitCompanionSwitch>[0]>={}) =>
    commitCompanionSwitch({writer,request,stillOwnsWorkspace:()=>true,prepare:()=>({plan,at:now}),...change});
  return {run,writer,count:()=>saves,read:()=>persisted};
}

test('Verified new timer, old history, XP and receipt are stored together; a retry writes nothing', async () => {
  const f=fixture('normal');
  const result=await f.run();
  assert.equal(result.status,'saved');
  const {data,revision}=f.read();
  assert.equal(revision,9);
  assert.equal(data.focusClock?.timer.calendarSessionId,'synthetic-b');
  assert.deepEqual(data.focusHistory,[plan.history]);
  assert.equal(data.xpPoints,160);
  assert.deepEqual(data.tasks,baseline.tasks);
  assert.equal(data.companionSwitchReceipts?.[0]?.id,request.id);
  assert.equal((await f.run()).status,'already-saved');
  assert.equal((await f.run({request:{...request,outgoing:{...request.outgoing,running:false}}})).status,'stale');
  assert.equal(f.count(),1);
});

test('Losing the bridge ACK does not duplicate a commit proven by exact storage readback', async () => {
  const f=fixture('lost-ack');
  assert.equal((await f.run()).status,'saved');
  assert.equal(f.writer.getRevision(),9);
  assert.equal((await f.run()).status,'already-saved');
  assert.equal(f.count(),1);
});

test('A failed write leaves both the original durable timer and history alone', async () => {
  const f=fixture('skip');
  assert.equal((await f.run()).status,'not-saved');
  assert.deepEqual(f.read(),{revision:8,data:baseline});
});

test('Foreign data, unavailable readback and a nonadvancing revision are never confirmation', async () => {
  for(const mode of ['foreign','readback-throws','unchanged-revision'] as const){
    const f=fixture(mode);
    assert.equal((await f.run()).status,'unverified');
    assert.equal(f.count(),1);
  }
});

test('If authorization changes before dispatch or admission rejected, nothing is written', async () => {
  const f=fixture('normal');
  let owns=true;
  const result=await f.run({stillOwnsWorkspace:()=>owns,prepare:()=>{owns=false;return {plan,at:now};}});
  assert.equal(result.status,'stale');
  assert.equal((await f.run({prepare:()=>undefined})).status,'stale');
  assert.equal((await f.run({authorizeDispatch:async()=>false})).status,'stale');
  assert.equal(f.count(),0);
});
