import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceSnapshot } from './context/AppContext';
import { INITIAL_SUBJECTS } from './data/mockData';
import {
  LOCAL_RECOVERY_FOCUS, LOCAL_RECOVERY_LEGACY_UNSUPPORTED, LOCAL_RECOVERY_MAX_BYTES,
  applyLocalRecoverySlot, localRecoveryHasEngagedFocus, localRecoverySummary, makeLocalRecoverySlot,
  readLocalRecoverySlot,
} from './localRecovery';

function fixture(title = 'A'): WorkspaceSnapshot {
  return {
    theme:'light', accentColor:'#000000', density:'compact', dashboardWidgets:[],
    subjects:[{...INITIAL_SUBJECTS[0],id:'physics',units:[],chapters:[]}],
    tasks:[{id:'task', title, subjectId:'physics',status:'todo',priority:'high',dueDate:'2028-02-29',
      dueLabel:'2028-02-29',description:'',subtasks:[],estimatedMinutes:3}],
    sessions:[{id:'session', title, subjectId:'physics',date:'2028-02-29',dayIndex:1,startHour:12,
      durationHours:1,status:'upcoming'}],
    goals:[{id:'goal', title, category:'tasks',current:0,target:1,unit:'tasks',deadline:'',
      milestones:[{id:'milestone',label:title,date:'',taskId:'task',done:false}]}],
    notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],challenges:[],
    notifications:[],xpPoints:0,
    preferences:{
      name:title,email:'synthetic@example.invalid',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
      autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
      weeklyDigest:false,reducedMotion:false,highContrastText:false,showFocusStreak:false,
      localBackupAuto:false,pipMemory:{general:title},googleAccount:{id:'account',name:title,email:'fixture@example.invalid'},
    },
  };
}

test('the local sidecar moves study links together and never replaces current account preferences or other backups', () => {
  const earlier = fixture('Old study records');
  const current = fixture('Current study records');
  current.previousWorkspace = fixture('Existing portable export only');
  current.pipWriteReceipts = {receipt:{summary:'Current receipt'}};
  const checkpoint = makeLocalRecoverySlot(earlier,'test-slot',100,'checkpoint');
  assert.deepEqual(localRecoverySummary(checkpoint),{
    id:'test-slot',capturedAt:100,kind:'checkpoint',subjects:1,tasks:1,sessions:1,goals:1,notes:0,
  });
  assert.doesNotMatch(checkpoint.payloadJson,/preferences|focusClock|example[.]invalid|previousWorkspace|pipWriteReceipts/u);
  const next = applyLocalRecoverySlot(checkpoint,current);
  assert.equal(next.tasks[0].title,earlier.tasks[0].title);
  assert.equal(next.goals[0].milestones[0].taskId,next.tasks[0].id);
  assert.equal(next.sessions[0].id,'session');
  assert.equal(next.preferences,current.preferences);
  assert.equal(next.previousWorkspace,current.previousWorkspace);
  assert.equal(next.pipWriteReceipts,current.pipWriteReceipts);
});

test('legacy, unsupported envelopes, detached graph references and oversized snapshots fail closed', () => {
  const current = fixture();
  const slot = makeLocalRecoverySlot(current,'test-slot',100,'checkpoint');
  assert.equal(readLocalRecoverySlot(undefined),null);
  assert.throws(()=>readLocalRecoverySlot({...slot,version:2}),/invalid study records/u);
  assert.throws(()=>readLocalRecoverySlot({...slot,preferences:{}}),/invalid study records/u);
  assert.throws(()=>applyLocalRecoverySlot({...slot,payloadJson:slot.payloadJson.replace('"taskId":"task"','"taskId":"absent"')},current),
    /invalid study records/u);
  assert.throws(()=>applyLocalRecoverySlot({...slot,payloadJson:slot.payloadJson.replace('2028-02-29','2028-02-30')
    .replace('"date":"2028-02-29"','"date":"2028-02-30"')},current),/invalid study records/u);
  assert.throws(()=>applyLocalRecoverySlot({...slot,payloadJson:'x'.repeat(LOCAL_RECOVERY_MAX_BYTES+1)},current),/25 MB/u);
  assert.throws(()=>makeLocalRecoverySlot({...current,legacyArchive:{}},'x',100,'checkpoint'),
    new RegExp(LOCAL_RECOVERY_LEGACY_UNSUPPORTED));
});

test('local recovery treats a paused break, running focus, and zero-elapsed paused focus as engaged', () => {
  const current = fixture();
  const timer = {
    mode:'Pomodoro' as const, phase:'focus' as const, secondsLeft:1500,totalSeconds:1500,
    elapsedSeconds:0,running:false,subjectId:'physics',taskTitle:'Synthetic',cycleCount:0,
    miniVisible:false,completionModalOpen:false,lastCompletedMinutes:0,
  };
  const state = (patch: Partial<typeof timer> & {startedAtMs?:number}) => ({
    ...current,focusClock:{at:100,timer:{...timer,...patch}},
  });
  assert.equal(localRecoveryHasEngagedFocus(state({})),false);
  assert.equal(localRecoveryHasEngagedFocus(state({running:true})),true,LOCAL_RECOVERY_FOCUS);
  assert.equal(localRecoveryHasEngagedFocus(state({startedAtMs:123})),true);
  assert.equal(localRecoveryHasEngagedFocus({
    ...current,focusClock:{at:100,timer:{...timer,phase:'break'}},
  }),true);
});
