import assert from 'node:assert/strict';
import test from 'node:test';
import type { Subject, TaskItem } from '../types/studyflow';
import type { Workspace } from './workspaceEdit';
import {
  couldBeTaskDateRequest, hasTaskDateField, makeTaskDateEdit, matchesTaskDateAction, resolveTaskDateRequest,
  taskDateMatches, TASK_DATE_GUIDANCE,
} from './taskDateProposal';

const subjects = [
  {id:'physics',name:'භෞතික විද්‍යාව',code:'PHY'},
  {id:'maths',name:'Maths',code:'MTH'},
  {id:'ghost',name:'Old subject',code:'GHO',archived:true},
] as Subject[];
const past='2026-12-03', future='2028-02-29';
const task = (id:string, subjectId:string, title:string, dueDate:string) =>
  ({id,subjectId,title,dueDate,dueLabel:dueDate,status:'todo'} as TaskItem);
const baseTasks = [task('math','maths','Same worksheet',past),
  task('phys','physics','Same worksheet',past),task('single','physics','Only Physics',past),
  task('ghost-task','ghost','Other',past)];
const workspace={tasks:baseTasks,subjects};
const request = (title:string,subject='@Physics',date=future) => `Move the ${subject} task "${title}" to ${date}.`;

test('binds exact selected subject/name/id and dates; collision requires review and no fallback',()=>{
  for(const reference of ['@Physics','Physics','@{physics}','@"භෞතික විද්‍යාව"','PHY']){
    const result=resolveTaskDateRequest(request('Same worksheet',reference),workspace);
    assert.equal(result?.kind,'bound');
    assert.deepEqual(result?.kind==='bound'&&result.binding,{
      taskId:'phys',subjectId:'physics',subjectName:subjects[0].name,title:'Same worksheet',
      previousDate:past,requestedDate:future,requiresReview:true,
    });
  }
  let result=resolveTaskDateRequest(request('Only Physics'),workspace);
  assert.equal(result?.kind==='bound'&&result.binding.requiresReview,false);
  result=resolveTaskDateRequest(`Move the task "Only Physics" to ${future}.`,workspace,{rememberedSubjectId:'physics'});
  assert.equal(result?.kind==='bound'&&result.binding.requiresReview,true);
  const duplicateAliasWorkspace={...workspace,subjects:[...subjects,{...subjects[0],id:'physics-second'}]};
  assert.equal(resolveTaskDateRequest(request('Same worksheet'),duplicateAliasWorkspace)?.kind,'refused');
  result=resolveTaskDateRequest(request('Only Physics'),duplicateAliasWorkspace,{
    explicitMention:{token:'@Physics',subjectId:'physics'},
  });
  assert.equal(result?.kind==='bound'&&result.binding.taskId,'single');
  assert.equal(result?.kind==='bound'&&result.binding.requiresReview,true);
  result=resolveTaskDateRequest(request('Only Physics','Physics'),workspace,{hasRememberedChildScope:true});
  assert.equal(result?.kind==='bound'&&result.binding.requiresReview,false);
  result=resolveTaskDateRequest(`Move the task "Only Physics" to ${future}.`,workspace,{
    rememberedSubjectId:'physics',hasRememberedChildScope:true,
  });
  assert.equal(result?.kind,'refused');
  assert.deepEqual(resolveTaskDateRequest(request('Only Physics','@Maths'),workspace),{
    kind:'refused',notice:'No task with that exact title was found in the chosen subject.',
  });
});

test('ambiguity, unavailable scopes, unreviewed dates and no-ops fail without a binding',()=>{
  const refused = [
    resolveTaskDateRequest(request('Same worksheet'),{...workspace,tasks:[...baseTasks,task('duplicate','physics','Same worksheet',past)]}),
    resolveTaskDateRequest(request('Same worksheet'),{...workspace,tasks:[...baseTasks,task('phys','maths','Other duplicate ID',past)]}),
    resolveTaskDateRequest(request('Same worksheet','@ghost'),workspace),
    resolveTaskDateRequest(request('Only Physics','@Physics',past),workspace),
    resolveTaskDateRequest(request('Only Physics','@Physics','1900-02-29'),workspace),
    resolveTaskDateRequest(request('Only Physics','@Physics','2026-14-01'),workspace),
    resolveTaskDateRequest(request('Only Physics','@Physics','tomorrow'),workspace),
    resolveTaskDateRequest(request('Only Physics'),workspace,{hasExplicitChildScope:true}),
    resolveTaskDateRequest('Move the task "Only Physics" to 2026-12-04.',workspace),
  ];
  for(const result of refused) assert.equal(result?.kind,'refused');
  assert.deepEqual(resolveTaskDateRequest('Reschedule the task "Same worksheet" to 2026-12-04 and rename it.',workspace),{kind:'refused',notice:TASK_DATE_GUIDANCE});
  const priority = 'Change the Physics task "Only Physics" priority to low.';
  assert.equal(resolveTaskDateRequest(priority,workspace),undefined);
  assert.equal(couldBeTaskDateRequest(priority),false);
  assert.equal(couldBeTaskDateRequest(request('Only Physics')),true);
});

test('strict action rejects another task, another date, additional fields, or other tool',()=>{
  const resolution=resolveTaskDateRequest(request('Same worksheet'),workspace);
  assert.equal(resolution?.kind,'bound');
  if(resolution?.kind!=='bound') throw Error('No test binding');
  const {binding}=resolution;
  assert.equal(matchesTaskDateAction(binding,'update_task',{id:'phys',date:future}),true);
  for(const proposed of [{id:'math',date:future},{id:'phys',date:past},{id:'phys',date:future,status:'done'},
    {id:'phys',date:future,title:'rename'},{id:'phys'},{id:'phys ',date:future}])
    assert.equal(matchesTaskDateAction(binding,'update_task',proposed),false);
  assert.equal(matchesTaskDateAction(binding,'delete_tasks',{id:'phys',date:future}),false);
  assert.equal(hasTaskDateField('update_task',{id:'phys',date:''}),true);
  assert.equal(hasTaskDateField('update_task',{id:'phys',priority:'low'}),false);
});

test('review rechecks active workspace, identity, subject, title and previous date before a one-shot date-only edit',()=>{
  const resolution=resolveTaskDateRequest(request('Same worksheet'),workspace);
  if(resolution?.kind!=='bound') throw Error('No test binding');
  let tasks=baseTasks.map(row=>({...row}));
  let active=true;
  const updated:Array<[string,Partial<TaskItem>]>=[];
  const fake={get tasks(){return tasks;},subjects,updateTask(id:string,patch:Partial<TaskItem>){
    updated.push([id,patch]); tasks=tasks.map(row=>row.id===id?{...row,...patch}:row);
  }} as unknown as Workspace;
  const edit=makeTaskDateEdit(resolution.binding,()=>active);
  active=false;
  assert.equal(edit.apply(fake),false);
  active=true;
  tasks=tasks.map(row=>row.id==='phys'?{...row,dueDate:'2026-12-04'}:row);
  assert.equal(edit.apply(fake),false);
  tasks=tasks.map(row=>row.id==='phys'?{...row,dueDate:past,subjectId:'maths'}:row);
  assert.equal(edit.apply(fake),false);
  tasks=baseTasks.map(row=>({...row}));
  assert.equal(taskDateMatches(fake,resolution.binding,past),true);
  assert.equal(edit.apply(fake),true);
  assert.deepEqual(updated,[['phys',{dueDate:future,dueLabel:future}]]);
  assert.equal(edit.verifyApplied?.(fake),true);
  assert.deepEqual(tasks[0],baseTasks[0]);
  tasks=baseTasks.map(row=>({...row}));
  assert.equal(edit.apply(fake),false,'consumed review cannot be reused even if external edit restored old date');
  const renewed=makeTaskDateEdit(resolution.binding,()=>true);
  tasks=[...tasks,task('new-duplicate','physics','Same worksheet',past)];
  assert.equal(renewed.apply(fake),false);
});
