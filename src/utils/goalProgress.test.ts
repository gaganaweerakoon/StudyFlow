import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { GoalItem } from '../types/studyflow';
import {
  applyMilestoneAdd,
  applyMilestoneRemove,
  applyMilestoneToggle,
  computeInitialGoalProgress,
  milestoneProgressStep,
  syncGoalsForTaskStatusChange,
  rebaseGoalProgressForTargetIncrease,
  reviewGoalTargetRebase,
} from './goalProgress.ts';

function makeGoal(overrides: Partial<GoalItem> = {}): GoalItem {
  return {
    id: 'g-test',
    title: 'Test Goal',
    category: 'tasks',
    current: 0,
    target: 4,
    unit: 'tasks',
    deadline: 'Dec 1, 2026',
    milestones: [],
    ...overrides,
  };
}

describe('goalProgress', () => {
  it('counts standalone milestone completion toward progress for discrete and continuous goals', () => {
    const topicGoal = makeGoal({
      category: 'syllabus',
      current: 5,
      target: 8,
      unit: 'topics',
      milestones: [
        { id: 'm1', label: 'Flow theorems', done: true, date: 'Nov 1' },
        { id: 'm2', label: 'Karp reductions', done: false, date: 'Nov 5' },
        { id: 'm3', label: 'Approximations', done: false, date: 'Nov 9' },
      ],
    });

    const afterComplete = applyMilestoneToggle(topicGoal, 'm2', true, '2026-11-24T12:00:00Z');
    assert.equal(afterComplete.current, 6);
    assert.equal(afterComplete.milestones[1].done, true);

    const afterUndo = applyMilestoneToggle(afterComplete, 'm2', false, '2026-11-24T12:05:00Z');
    assert.equal(afterUndo.current, 5);
    assert.equal(afterUndo.milestones[1].done, false);

    const hoursGoal = makeGoal({
      category: 'daily',
      current: 3.4,
      target: 4.5,
      unit: 'hrs',
      milestones: [
        { id: 'm1', label: 'Morning', done: true, date: '09:00 AM' },
        { id: 'm2', label: 'Midday', done: true, date: '11:30 AM' },
        { id: 'm3', label: 'Afternoon', done: false, date: '02:00 PM' },
      ],
    });

    assert.equal(milestoneProgressStep(hoursGoal), 1.5);
    const completedHoursGoal = applyMilestoneToggle(hoursGoal, 'm3', true, '2026-11-24T15:00:00Z');
    assert.equal(completedHoursGoal.current, 4.5);
    assert.equal(completedHoursGoal.completedAt, '2026-11-24T15:00:00Z');

    const uncheckedHoursGoal = applyMilestoneToggle(completedHoursGoal, 'm3', false, '2026-11-24T15:05:00Z');
    assert.equal(uncheckedHoursGoal.current, 3);
    assert.equal(uncheckedHoursGoal.completedAt, undefined);
  });

  it('syncs goal progress and milestones when a linked task is completed or reopened anywhere in the app', () => {
    const goals: GoalItem[] = [
      makeGoal({
        id: 'g-tasks',
        category: 'tasks',
        current: 1,
        target: 3,
        unit: 'tasks',
        milestones: [
          { id: 'm1', label: 'PSet 1', done: true, date: 'Nov 20', taskId: 'tsk-1' },
          { id: 'm2', label: 'PSet 2', done: false, date: 'Nov 24', taskId: 'tsk-2' },
          { id: 'm3', label: 'PSet 3', done: false, date: 'Nov 26', taskId: 'tsk-3' },
        ],
      }),
      makeGoal({
        id: 'g-hours',
        category: 'weekly',
        current: 2,
        target: 4,
        unit: 'hrs',
        milestones: [
          { id: 'm4', label: 'PSet 2', done: false, date: 'Nov 24', taskId: 'tsk-2' },
          { id: 'm5', label: 'Exam prep', done: true, date: 'Nov 25' },
        ],
      }),
    ];

    const afterDone = syncGoalsForTaskStatusChange(goals, 'tsk-2', true, '2026-11-24T14:00:00Z');
    assert.equal(afterDone[0].current, 2);
    assert.equal(afterDone[0].milestones[1].done, true);
    assert.equal(afterDone[1].current, 4);
    assert.equal(afterDone[1].milestones[0].done, true);
    assert.equal(afterDone[1].completedAt, '2026-11-24T14:00:00Z');

    // Re-applying the same status must be a no-op (prevents double-counting)
    const afterDuplicate = syncGoalsForTaskStatusChange(afterDone, 'tsk-2', true, '2026-11-24T14:01:00Z');
    assert.equal(afterDuplicate, afterDone);
    assert.equal(afterDuplicate[0].current, 2);

    // Reopening the task deducts progress and clears completedAt
    const afterReopen = syncGoalsForTaskStatusChange(afterDone, 'tsk-2', false, '2026-11-24T14:02:00Z');
    assert.equal(afterReopen[0].current, 1);
    assert.equal(afterReopen[0].milestones[1].done, false);
    assert.equal(afterReopen[1].current, 2);
    assert.equal(afterReopen[1].completedAt, undefined);
  });

  it('credits progress when linking an already-completed task and deducts when removing a completed milestone', () => {
    const goal = makeGoal({
      category: 'tasks',
      current: 0,
      target: 2,
      unit: 'tasks',
      milestones: [],
    });

    const withDoneLinked = applyMilestoneAdd(
      goal,
      { id: 'm1', label: 'Finished lab', done: true, date: 'Nov 24', taskId: 'tsk-done' },
      '2026-11-24T16:00:00Z',
    );
    assert.equal(withDoneLinked.current, 1);

    const afterRemove = applyMilestoneRemove(withDoneLinked, 'm1', '2026-11-24T16:05:00Z');
    assert.equal(afterRemove.current, 0);
    assert.equal(afterRemove.milestones.length, 0);
  });

  it('reopens proportional completion when adding an unfinished milestone, retaining fixed task credit', () => {
    const completedAt = '2026-11-24T16:00:00Z';
    const reopenedAt = '2026-11-24T16:10:00Z';
    const done = [
      { id: 'm1', label: 'First task', done: true, date: 'Nov 24', taskId: '1' },
      { id: 'm2', label: 'Second task', done: true, date: 'Nov 24', taskId: '2' },
    ];
    const added = { id: 'm3', label: 'Extra step', done: false, date: 'Nov 25', taskId: '3' };
    for (const [unit, target, remainingCredit] of [['%', 100, 67], ['hrs', 6, 4]] as const) {
      const goal = makeGoal({ category: 'weekly', current: target, target, unit, milestones: done, completedAt });
      const reopened = applyMilestoneAdd(goal, added);
      assert.equal(reopened.current, remainingCredit);
      assert.equal(reopened.completedAt, undefined);
      const result = syncGoalsForTaskStatusChange([reopened], '3', true, reopenedAt)[0];
      assert.equal(result.current, target);
      assert.equal(result.completedAt, reopenedAt);
    }
    const fixed = makeGoal({ current: 2, target: 2, milestones: done, completedAt });
    const extra = applyMilestoneAdd(fixed, added);
    assert.equal(extra.current, fixed.current);
    assert.equal(extra.target, fixed.target);
    assert.equal(extra.completedAt, fixed.completedAt);
    assert.equal(extra.milestones[2].done, false);
  });

  it('computes initial goal progress when created with already-completed linked tasks', () => {
    const initial = computeInitialGoalProgress(3, 'tasks', 'tasks', [
      { id: 'm1', label: 'Done task', done: true, date: 'Nov 23', taskId: 'tsk-1' },
      { id: 'm2', label: 'Open task', done: false, date: 'Nov 25', taskId: 'tsk-2' },
    ]);
    assert.equal(initial, 1);
  });
});



describe('rebaseGoalProgressForTargetIncrease', () => {
  const reference='2028-02-29';
  const partial=makeGoal({
    category:'weekly',target:4,current:2,unit:'hrs',deadline:'2028-03-26',milestones:[
      {id:'a',label:'A',date:'2028-03-24',taskId:'task-A',done:true},
      {id:'b',label:'B',date:'2028-03-25',taskId:'task-B',done:false},
    ],
  });
  const rebase=(goal:GoalItem,patch:Partial<GoalItem>)=>rebaseGoalProgressForTargetIncrease(goal,patch,reference);
  it('uses the same canonical credit with the larger target, leaving linked bits and original row unchanged',()=>{
    assert.equal(rebase(partial,{title:'Updated goal',target:8,unit:' Hrs ',category:'weekly'}),4);
    const thirds={...partial,current:1.3,milestones:[...partial.milestones,{id:'c',label:'C',date:'2028-03-26',done:false}]};
    assert.equal(rebase(thirds,{target:8}),2.7);
    assert.deepEqual(partial.milestones.map(m=>[m.taskId,m.done]),[['task-A',true],['task-B',false]]);
    assert.equal(partial.current,2);
  });
  it('accepts only floating point noise, not independent or nearly matching progress',()=>{
    assert.equal(rebase({...partial,current:2+1e-10},{target:8}),4);
    assert.equal(rebase({...partial,current:2+1e-8},{target:8}),undefined);
    assert.equal(rebase({...partial,current:3},{target:8}),undefined);
    assert.equal(rebase({...partial,current:0},{target:8}),undefined);
    assert.equal(rebase({...partial,current:4},{target:8}),undefined);
    assert.equal(rebase({...partial,completedAt:'2028-02-20T00:00:00.000Z'},{target:8}),undefined);
  });
  it('preserves overdue, discrete, completed, cross-unit/category and target-down edits',()=>{
    assert.equal(rebase({...partial,deadline:'2028-02-28'},{target:8,deadline:'2028-03-25'}),undefined);
    assert.equal(rebase({...partial,current:1,unit:'tasks'},{target:8}),undefined);
    assert.equal(rebase({...partial,unit:'cards'},{target:8,unit:'hrs'}),undefined);
    assert.equal(rebase(partial,{target:8,category:'daily'}),undefined);
    assert.equal(rebase(partial,{target:3}),undefined);
    assert.equal(rebase(partial,{target:4}),undefined);
    assert.equal(rebase(partial,{target:Number.POSITIVE_INFINITY}),undefined);
  });
  it('binds consent to the exact credit, target, and milestone identity',()=>{
    const original=reviewGoalTargetRebase(partial,{target:8},reference)!;
    assert.equal(original.current,4);
    assert.deepEqual(reviewGoalTargetRebase(partial,{target:8},reference),original);
    assert.notEqual(reviewGoalTargetRebase(partial,{target:10},reference)?.key,original.key);
    const retarget={...partial,milestones:partial.milestones.map(row=>row.id==='a'?{...row,taskId:'replacement'}:row)};
    assert.equal(reviewGoalTargetRebase(retarget,{target:8},reference)?.current,4);
    assert.notEqual(reviewGoalTargetRebase(retarget,{target:8},reference)?.key,original.key);
  });
  it('defers to explicit progress and milestone edits rather than combining policies',()=>{
    assert.equal(rebase(partial,{target:8,current:2}),undefined);
    assert.equal(rebase(partial,{target:8,current:0}),undefined);
    assert.equal(rebase(partial,{target:8,milestones:partial.milestones}),undefined);
    assert.equal(rebase({...partial,milestones:[]},{target:8}),undefined);
    assert.equal(rebase({...partial,milestones:partial.milestones.map(item=>({...item,done:true}))},{target:8}),undefined);
  });
});
