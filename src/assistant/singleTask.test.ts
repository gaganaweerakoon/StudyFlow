import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkspaceEdit, taskDestination, type Workspace } from './workspaceEdit';

test('single task review binds subject, identity and durable confirmation', async () => {
  const dueDate = '2027-01-10', title = 'Review notes';
  const app = {
    subjects: [{id:'p',code:'PHY',name:'Physics'},{id:'m',code:'M',name:'Maths'}],
    tasks:[{id:'one',subjectId:'p',title,dueDate,status:'todo'}],
    getTaskWorkspaceEpoch:()=>2,
    addTask(t: Workspace['tasks'][number]) { app.tasks.push({...t,id:'two'}); return 'two'; },
    verifySavedTaskDate:async () => false,
  } as unknown as Workspace;
  assert.equal(taskDestination('Add Review notes in Maths', undefined,'p',app),undefined);
  assert.deepEqual(taskDestination('Create a Maths task',undefined,undefined,app),{subjectId:'m'});
  const review = () => parseWorkspaceEdit(JSON.stringify({action:'create_task',title,date:dueDate,subjectId:'m'}),app)!;
  const edit = review();
  assert.equal(app.tasks.length,1);
  assert.ok(edit.apply(app));
  assert.equal(edit.linkSubjectId,'m');
  assert.equal(edit.itemId!(),'two');
  assert.ok(edit.verifyApplied!(app));
  assert.equal(await edit.verifyPersisted!(app),false);
  app.verifySavedTaskDate=async e=>e.taskId==='two' && e.subjectId==='m' && e.dueDate===dueDate;
  assert.ok(await edit.verifyPersisted!(app));
  assert.equal(review().apply(app),false);
  assert.equal(app.tasks.length,2);
  assert.equal(app.tasks[0].subjectId,'p');
});
