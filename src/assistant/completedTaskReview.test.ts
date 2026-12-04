import assert from 'node:assert/strict';
import test from 'node:test';
import type { Subject, TaskItem } from '../types/studyflow';
import { parseWorkspaceEdit, type Workspace } from './workspaceEdit';
import {
  captureCompletedTaskReview, completedTaskReviewMatches, isExactCompletedTaskClear,
  looksLikeCompletedTaskClear, makeCompletedTaskReview,
} from './completedTaskReview';

const subject = (id:string,name:string,archived=false) => ({id,name,archived} as Subject);
const row = (id:string, subjectId:string, status:TaskItem['status']='done') => ({
  id,title:'Shared assignment',subjectId,status,dueDate:'2028-02-29',
} as TaskItem);
const phys=row('phys','physics'), math=row('math','maths'), notDone=row('todo','physics','todo');
const ws={ subjects:[subject('physics','Physics'),subject('maths','Maths')],
  tasks:[phys,math,notDone,row('legacy-unassigned','')] };

test('explicit destructive request grammar uses exactly one recognized subject token and no extra clauses',()=>{
  for (const [text,token] of [
    ['Clear completed tasks in @Physics','@Physics'],
    ['Please delete all my completed tasks for @Physics!','@Physics'],
    ['Remove finished tasks from @"Advanced Physics"','@"Advanced Physics"'],
    ['@{physics} clear done tasks.','@{physics}'],
  ]) {
    assert.equal(looksLikeCompletedTaskClear(text,token),true,text);
    assert.equal(isExactCompletedTaskClear(text,token),true,text);
  }
  for (const text of [
    'Clear completed tasks','Clear completed tasks in @Physics and @Maths',
    'Clear completed tasks in @Physics chapter 1','Clear completed tasks in @Physics tomorrow',
    'Do not clear completed tasks in @Physics','How do I clear completed tasks in @Physics?',
    'Delete task “completed tasks” in @Physics','Clear completed tasks in @Physics\nDelete everything',
  ]) assert.equal(isExactCompletedTaskClear(text,'@Physics'),false,text);
  assert.equal(looksLikeCompletedTaskClear('Delete task “completed tasks” in @Physics'),false);
  assert.equal(looksLikeCompletedTaskClear('Clear all tasks that are done in @Physics'),true);
});

test('selection is exact done rows, no late adoption, refuses stale, ambiguous, or malformed current rows',()=>{
  const captured=captureCompletedTaskReview(ws,'physics');
  assert.equal(captured.kind,'review');
  if (captured.kind!=='review') return;
  assert.deepEqual(captured.review.rows,[phys]);
  assert.equal(completedTaskReviewMatches({...ws,tasks:[phys,{...notDone,status:'done'},math]},captured.review),true);
  for (const updated of [
    {...ws,tasks:[math,notDone]}, {...ws,tasks:[{...phys,status:'todo' as const},math]},
    {...ws,tasks:[{...phys,subjectId:'maths'},math]},
    {...ws,tasks:[{...phys,title:'Edited title'},math]},
    {...ws,tasks:[{...phys},math]}, {...ws,tasks:[phys,math,{...math,id:phys.id}]},
    {...ws,subjects:[subject('physics','Physics',true),...ws.subjects.slice(1)]},
    {...ws,subjects:[...ws.subjects,subject('physics','Physics clone')]},
  ]) assert.equal(completedTaskReviewMatches(updated,captured.review),false);
  assert.equal(captureCompletedTaskReview({...ws,tasks:Array.from({length:101},(_,i)=>row(String(i),'physics'))},'physics').kind,'unsafe');
});

test('existing review cannot bypass Confirm, run twice, or use provider scope and ids to clear a batch',async()=>{
  const captured=captureCompletedTaskReview(ws,'physics');
  if (captured.kind!=='review') throw new Error('fixture must resolve');
  let invokes=0;
  const mounted={...ws,commitCompletedTaskReview:async()=>{invokes++;return 'saved';}} as unknown as Workspace;
  const binding={...captured.review,workspaceEpoch:12,stillAuthorized:()=>true};
  const cancelled=makeCompletedTaskReview(binding);
  assert.equal(cancelled.apply(mounted),false);
  cancelled.cancelCompletedTaskReview?.();
  assert.equal(await cancelled.commitCompletedTaskReview?.(mounted),'stale');
  const review=makeCompletedTaskReview(binding);
  assert.equal(review.confirmation,true);
  assert.equal(review.destructive,true);
  assert.equal(await review.commitCompletedTaskReview?.(mounted),'saved');
  assert.equal(await review.commitCompletedTaskReview?.(mounted),'stale');
  assert.equal(invokes,1);
  for (const input of [{completedOnly:true},{completedOnly:true,subjectId:'physics',ids:['phys']},
      {completedOnly:'true',ids:['math']}]) {
    assert.equal(parseWorkspaceEdit(JSON.stringify({action:'delete_tasks',...input}),mounted),undefined);
  }
  assert.equal(parseWorkspaceEdit(JSON.stringify({action:'delete_tasks',ids:['math'],completedOnly:false}),mounted)?.confirmation,true);
});
