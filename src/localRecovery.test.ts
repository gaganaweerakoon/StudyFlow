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
  assert.throws(()=>readLocalRecoverySlot({...slot,version:3}),/invalid study records/u);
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

const recurringId = 'legacy-series-1-2028-02-29';
const weekly = {
  recurring_events: [{id:1, title:'Weekly physics', weekdays:'1', valid_from:'2028-02-29',
    start_time:'10:00', end_time:'11:00', subject_id:null, studyflowSubjectId:'physics', blockType:'study'}],
  recurrence_exceptions:[], recurrence_overrides:[], tasks:[],
};

test('v2 round trips recurring rules, moved occurrences and removed occurrences; v1 clears and undo reinstates all three', () => {
  const start = fixture();
  const current = {
    ...start, legacyArchive:weekly, removedOccurrences:['legacy-series-1-2028-03-07'],
    sessions:[...start.sessions,{...start.sessions[0],id:recurringId,startHour:13,recurring:true}],
  };
  const before = makeLocalRecoverySlot(start,'plain',100,'checkpoint');
  const undo = makeLocalRecoverySlot(current,'weekly',200,'before-restore');
  assert.equal(before.version,1);
  assert.equal(undo.version,2);
  assert.equal(localRecoverySummary(undo).recurringSeries,1);
  const restored = applyLocalRecoverySlot(before,current);
  assert.equal(restored.legacyArchive,undefined);
  assert.equal(restored.sessions.some(row=>row.id===recurringId),false);
  assert.deepEqual(restored.removedOccurrences,[]);
  const undone = applyLocalRecoverySlot(undo,restored);
  assert.deepEqual(undone.legacyArchive,weekly);
  assert.deepEqual(undone.sessions,current.sessions);
  assert.deepEqual(undone.removedOccurrences,current.removedOccurrences);
  assert.equal(undone.preferences,current.preferences);
});

test('v2 refuses legacy or malformed mixed archives without coercing recurring data', () => {
  const current = fixture();
  for (const archive of [
    {...weekly, subjects:[]},
    {...weekly, recurrence_overrides:[{id:1}]},
    {...weekly, recurring_events:[{...weekly.recurring_events[0], studyflowSubjectId:'gone'}]},
    {...weekly, recurring_events:[{...weekly.recurring_events[0], weekdays:'1,1'}]},
  ]) {
    assert.throws(()=>makeLocalRecoverySlot({...current,legacyArchive:archive},'bad',100,'checkpoint'),
      /imported legacy schedules/u);
  }
  for (const occurrence of ['legacy-series-2-2028-02-29','legacy-series-1-2028-02-30']) {
    assert.throws(()=>makeLocalRecoverySlot({...current,legacyArchive:weekly,removedOccurrences:[occurrence]},'bad',100,'checkpoint'),
      /invalid study records/u);
    assert.throws(()=>makeLocalRecoverySlot({...current,legacyArchive:weekly,sessions:[{...current.sessions[0],id:occurrence}]},'bad',100,'checkpoint'),
      /invalid study records/u);
  }
  const weeklySlot = makeLocalRecoverySlot({...current,legacyArchive:weekly},'weekly',100,'checkpoint');
  const json = JSON.parse(weeklySlot.payloadJson);
  json.legacyArchive.recurring_events[0].valid_from = '2028-02-30';
  assert.throws(()=>applyLocalRecoverySlot({...weeklySlot,payloadJson:JSON.stringify(json)},current),
    /invalid study records/u);
});

test('restoring a missing or newly ineligible recurring occurrence clears the idle selection, but keeps the clock', () => {
  const plain = fixture();
  const timer = {
    mode:'Pomodoro' as const, phase:'focus' as const, secondsLeft:1200,totalSeconds:1200,
    elapsedSeconds:0,running:false,subjectId:'physics',taskTitle:'Weekly physics',calendarSessionId:recurringId,
    cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:0,
  };
  const current = {...plain,legacyArchive:weekly,focusClock:{at:100,timer}};
  const snapshot = (value: WorkspaceSnapshot) => makeLocalRecoverySlot(value,'focus',100,'checkpoint');
  assert.equal(applyLocalRecoverySlot(snapshot(current),current).focusClock,current.focusClock);
  for (const patch of [
    {status:'completed' as const}, {status:'missed' as const},
    {blockType:'free' as const}, {blockType:'sleep' as const}, {countsTowardStudy:false},
  ]) {
    const changed = {...plain,legacyArchive:weekly,sessions:[...plain.sessions,{
      ...plain.sessions[0], id:recurringId, title:'Weekly physics',startHour:10, ...patch,
    }]};
    const restored = applyLocalRecoverySlot(snapshot(changed),current);
    assert.equal(restored.focusClock?.timer.calendarSessionId,null);
    assert.equal(restored.focusClock?.timer.taskTitle,'');
    assert.equal(restored.focusClock?.timer.secondsLeft,1200);
    assert.equal(restored.focusClock?.timer.subjectId,'physics');
  }
  assert.equal(applyLocalRecoverySlot(snapshot(plain),current).focusClock?.timer.calendarSessionId,null);
});
