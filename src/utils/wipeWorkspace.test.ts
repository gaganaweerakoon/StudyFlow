import assert from 'node:assert/strict';
import test from 'node:test';
import type { FocusTimerState, WorkspaceSnapshot } from '../context/AppContext';
import type { GoalItem, TaskItem } from '../types/studyflow';
import { assertWorkspaceResetKeepsFocus, StudyResetFocusError, wipeWorkspace } from '../desktop/wipeWorkspace';

const task: TaskItem = {id: 'task-1', title: 'Review', subjectId: '', dueDate: '', dueLabel: '', priority: 'medium', status: 'done', estimatedMinutes: 30, description: '', subtasks: []};
const goal: GoalItem = {id: 'goal-1', title: 'Review', category: 'tasks', current: 2, target: 3, unit: 'tasks', deadline: '', milestones: [{id:'m1',label:'Linked',date:'',taskId:task.id,done:true},{id:'m2',label:'Standalone',date:'',done:true},{id:'m3',label:'Orphan',date:'',taskId:'missing',done:false}]};
const fixture = () => ({tasks:[task], goals:[goal], legacyArchive:{tasks:[{id:1}]}} as unknown as WorkspaceSnapshot);

test('task reset removes all task-linked milestones, preserves standalone progress and does not mutate inputs', () => {
  const before = fixture();
  const after = wipeWorkspace(before,'tasks');
  assert.deepEqual(after.tasks, []);
  assert.deepEqual(after.legacyArchive?.tasks, []);
  assert.deepEqual(after.goals[0].milestones, [goal.milestones[1]]);
  assert.equal(after.goals[0].current, 1);
  assert.equal(before.tasks.length, 1);
  assert.equal(before.goals[0].milestones.length,3);
});
test('task reset also clears task links from the pre-import recovery snapshot', () => {
  const after = wipeWorkspace({...fixture(), previousWorkspace: fixture()}, 'tasks');
  assert.deepEqual(after.previousWorkspace?.tasks, []);
  assert.deepEqual(after.previousWorkspace?.goals[0].milestones,[goal.milestones[1]]);
});


const idle: FocusTimerState = {
  mode:'Custom', phase:'focus', running:false, secondsLeft:1500,totalSeconds:1500,elapsedSeconds:0,
  taskTitle:'Exact fixture clock',subjectId:'subject',calendarSessionId:'calendar',
  cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:25,
};
const withClock = (patch: Partial<FocusTimerState>) => ({ ...fixture(), focusClock:{at:2000,timer:{...idle,...patch}} });

for (const [label, patch] of [
  ['running', { running:true, elapsedSeconds:30 }],
  ['paused before first tick', { startedAtMs:1000 }],
  ['Focus suspended within a paused break', { phase:'break', pausedFocus:{mode:'Custom',secondsLeft:1400,totalSeconds:1500,elapsedSeconds:100} }],
  ['completion waiting for rating', { completionModalOpen:true }],
] satisfies [string,Partial<FocusTimerState>][]) {
  test(`Study Data reset blocks unfinished Focus: ${label}`, () => {
    const latest = withClock(patch);
    assert.throws(() => assertWorkspaceResetKeepsFocus(latest, ['tasks','study']), StudyResetFocusError);
    assert.doesNotThrow(() => assertWorkspaceResetKeepsFocus(latest, ['tasks']));
    assert.deepEqual(wipeWorkspace(latest,'tasks').focusClock,latest.focusClock);
  });
}

test('only live unfinished Focus blocks Study Data, not an idle clock or archived clock', () => {
  const current={...withClock({}),subjects:[]};
  const latest = { ...current, previousWorkspace:{...current,focusClock:withClock({running:true}).focusClock} };
  assert.doesNotThrow(() => assertWorkspaceResetKeepsFocus(latest, ['study']));
  assert.doesNotThrow(() => assertWorkspaceResetKeepsFocus(fixture(), ['study']));
  assert.equal(wipeWorkspace(latest,'study').focusClock,undefined);
  assert.equal(wipeWorkspace(latest,'study').previousWorkspace?.focusClock,undefined);
});


test('a provably untouched break after rating is not unfinished Focus, but ambiguous or started breaks stay protected', () => {
  const prepared = { phase:'break', cycleCount:1, breakDurationMin:5, running:false, secondsLeft:300,totalSeconds:300 } as const;
  assert.doesNotThrow(() => assertWorkspaceResetKeepsFocus(withClock(prepared), ['study']));
  for (const patch of [
    {cycleCount:0}, {running:true}, {secondsLeft:299}, {completionModalOpen:true}, {startedAtMs:1000},
    {pausedFocus:{mode:'Custom',secondsLeft:1499,totalSeconds:1500,elapsedSeconds:1}},
  ] satisfies Partial<FocusTimerState>[]) {
    assert.throws(() => assertWorkspaceResetKeepsFocus(withClock({...prepared,...patch}), ['study']), StudyResetFocusError);
  }
});
