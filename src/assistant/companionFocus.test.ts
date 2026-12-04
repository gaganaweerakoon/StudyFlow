import assert from 'node:assert/strict';
import test from 'node:test';
import type { CompanionMessage, CompanionSuggestion } from './companion';
import { resolveCompanionFocus } from './companionFocus';

const row = { id:'task-a', subjectId:'physics', title:'Exact task', status:'todo' as const };
const click: CompanionSuggestion = {
  id:'sug-task-task-a', kind:'focus', label:'Start 10 min', taskTitle:row.title,
  taskId:row.id, subjectId:row.subjectId, minutes:10,
};
const message = (suggestion: CompanionSuggestion): CompanionMessage => ({
  id:'one', role:'assistant', text:'Exact fixture', createdAt:0, timeLabel:'12:00',
  date:'2028-03-01', kind:'outreach_suggestion', read:true, state:'complete', suggestion,
});
const workspace = { tasks:[row, { ...row, id:'wrong', subjectId:'maths' }], subjects:[{id:'maths'}, {id:'physics'}] };

test('only the exact pending card and exact current task/subject can start Focus', () => {
  const initial = message(click);
  assert.deepEqual(resolveCompanionFocus([initial],workspace,'one',click),
    { mode:'Custom', minutes:10, subjectId:'physics', taskTitle:'Exact task' });
  assert.equal(resolveCompanionFocus([initial,initial],workspace,'one',click),undefined);
  assert.equal(resolveCompanionFocus([initial],workspace,'wrong',click),undefined);
  assert.equal(resolveCompanionFocus([initial],workspace,'one',{ ...click }),undefined);
  for (const invalid of [{ ...row,status:'done' as const }, { ...row,subjectId:'maths' }, { ...row,title:'Renamed task' }]) {
    assert.equal(resolveCompanionFocus([initial],{ ...workspace,tasks:[invalid] },'one',click),undefined);
  }
  for (const tasks of [[],[row,row]]) {
    assert.equal(resolveCompanionFocus([initial],{ ...workspace,tasks },'one',click),undefined);
  }
  for (const subjects of [[],[{id:'physics',archived:true}],[{id:'physics'},{id:'physics'}]]) {
    assert.equal(resolveCompanionFocus([initial],{ ...workspace,subjects },'one',click),undefined);
  }
});

test('a lost task marker, stale card, and malformed identity cannot become generic timer authority', () => {
  for (const suggestion of [
    { ...click, accepted:true }, { ...click, dismissed:true }, { ...click, taskId:undefined },
    { ...click, id:'', taskId:undefined }, { ...click, minutes:NaN },
  ]) assert.equal(resolveCompanionFocus([message(suggestion)],workspace,'one',suggestion),undefined);
  const suggestion = { id:'legacy', kind:'focus' as const, label:'Start' };
  assert.equal(resolveCompanionFocus([{ ...message(suggestion),triggerKey:'suggest/task/task-a' }],workspace,'one',suggestion),undefined);
});

test('generic warmups stay unscoped by default and keep only a valid explicitly recorded subject', () => {
  const generic = { id:'warmup',kind:'focus' as const,label:'Warm up', minutes:3 };
  assert.deepEqual(resolveCompanionFocus([message(generic)],workspace,'one',generic),
    { mode:'Custom',minutes:5,subjectId:'',taskTitle:'Warm up' });
  const scoped = { ...generic,subjectId:'physics',minutes:100 };
  assert.deepEqual(resolveCompanionFocus([message(scoped)],workspace,'one',scoped),
    { mode:'Custom',minutes:90,subjectId:'physics',taskTitle:'Warm up' });
});
