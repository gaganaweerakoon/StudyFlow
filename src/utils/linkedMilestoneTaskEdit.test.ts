import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GoalItem, GoalMilestone, TaskItem } from '../types/studyflow';
import {
  applyLinkedMilestoneTaskPatch, linkedMilestoneDateInput, planLinkedMilestoneEdit,
  type LinkedMilestoneTaskAnchor,
} from './linkedMilestoneTaskEdit';

const task:TaskItem={id:'physics-task',title:'Shared title',subjectId:'physics',dueDate:'2028-02-28',dueLabel:'Today',
  status:'done',priority:'medium',estimatedMinutes:40,description:'fixture',subtasks:[]};
const decoy:TaskItem={...task,id:'maths-task',subjectId:'maths',dueDate:'2028-03-04',dueLabel:'Mar 4'};
const milestone:GoalMilestone={id:'m-1',taskId:task.id,label:task.title,date:'Today',done:true};
const goal:GoalItem={id:'g-1',title:'Goal',category:'weekly',current:100,target:100,unit:'%',
  deadline:'2028-03-05',completedAt:'2028-02-28T09:00:00.000Z',milestones:[milestone]};
const anchor:LinkedMilestoneTaskAnchor={goalId:goal.id,milestone,task,workspaceEpoch:5};
const data={goals:[goal],tasks:[decoy,task]};

test('title-only changes derive date input from the Task ISO and leave legacy due label and exact decoy unchanged',()=>{
  assert.equal(linkedMilestoneDateInput(task),'2028-02-28');
  const result=planLinkedMilestoneEdit(data,anchor,5,{title:'Renamed',date:'2028-02-28'});
  assert.deepEqual(result,{kind:'change',patch:{title:'Renamed'}});
  assert.equal(result.kind,'change');
  if(result.kind!=='change')throw new Error('planned rename');
  const output=applyLinkedMilestoneTaskPatch(data.tasks,anchor,{...task,...result.patch});
  assert.deepEqual(output,[decoy,{...task,title:'Renamed'}]);
  assert.strictEqual(output[0],decoy);
  assert.deepEqual(planLinkedMilestoneEdit(data,anchor,5,{title:task.title,date:task.dueDate}),{kind:'unchanged'});
});

test('changed date accepts Gregorian leap day, rejects impossible, relative, ambiguous, and clearing inputs',()=>{
  const patch=planLinkedMilestoneEdit(data,anchor,5,{title:task.title,date:'2028-02-29'});
  assert.deepEqual(patch,{kind:'change',patch:{dueDate:'2028-02-29',
    dueLabel:new Date('2028-02-29T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'})}});
  for(const date of ['2027-02-29','1900-02-29','2028-04-31','2028-13-01','2028-2-9','2028-02-29 later',
    '2028-02-29T00:00:00Z','0000-02-01','Today','29/02/28','', 'Feb 29']) {
    assert.deepEqual(planLinkedMilestoneEdit(data,anchor,5,{title:'Do not rename',date}),{kind:'invalid-date'},date);
  }
  for(const date of ['2000-02-29','2028-02-29','2032-02-29','0001-01-01']) {
    assert.equal(planLinkedMilestoneEdit(data,anchor,5,{title:task.title,date}).kind,'change',date);
  }
});

test('legacy invalid or undated raw dates stay intact on title-only edit without guessing from label',()=>{
  for(const dueDate of ['', '2028-02-31']){
    const row={...task,dueDate,dueLabel:'Tomorrow'};
    assert.equal(linkedMilestoneDateInput(row),'');
    const edit=planLinkedMilestoneEdit({...data,tasks:[row]}, {...anchor,task:row},5,{title:'Rename',date:''});
    assert.deepEqual(edit,{kind:'change',patch:{title:'Rename'}});
  }
});

test('linked edits fail closed for a different epoch, changed task or relationship, ambiguous ID, and a queued older Task updater',()=>{
  const draft={title:'Do not overwrite',date:task.dueDate};
  assert.deepEqual(planLinkedMilestoneEdit(data,anchor,6,draft),{kind:'stale'});
  const taskEditedElsewhere={...task,title:'Newer update'};
  for (const current of [
    {...data,tasks:[decoy,taskEditedElsewhere]},
    {...data,tasks:[task,{...decoy,id:task.id}]},
    {...data,tasks:[decoy]},
    {...data,goals:[{...goal,milestones:[{...milestone,taskId:decoy.id}]}]},
    {...data,goals:[{...goal,milestones:[milestone,{...milestone}]}]},
    {...data,goals:[]},
  ]) assert.deepEqual(planLinkedMilestoneEdit(current,anchor,5,draft),{kind:'stale'});
  const pendingPrevious=[decoy,taskEditedElsewhere];
  assert.strictEqual(applyLinkedMilestoneTaskPatch(pendingPrevious,anchor,{...task,title:draft.title}),pendingPrevious);
});
