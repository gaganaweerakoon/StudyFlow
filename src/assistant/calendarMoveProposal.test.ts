import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {StudySession,Subject} from '../types/studyflow';
import {calendarMoveMatches,hasUnboundOneOffTiming,looksLikeCalendarMove,makeCalendarMoveEdit,resolveCalendarMove} from './calendarMoveProposal';
import type {Workspace} from './workspaceEdit';

const id='chem-id';
const token='@Chemistry';
const chem={id,name:'Chemistry'} as Subject;
const physics={id:'phys-id',name:'Physics'} as Subject;
const date='2028-02-29';
const before:StudySession={id:'chem-block',title:'Synthetic study',subjectId:id,date,dayIndex:1,startHour:9.5,durationHours:1,
  status:'upcoming',blockType:'study',countsTowardStudy:false,notes:'synthetic note',location:'Room 1'};
const twin={...before,id:'phys-block',subjectId:physics.id};
const input='@Chemistry Move the calendar event "Synthetic study" on 2028-02-29 at 09:30 to 15:45 on the same date.';
const ws={subjects:[chem,physics],sessions:[before,twin]};
const resolve=(text=input,next=ws,mention=token)=>resolveCalendarMove(text,mention,id,next);

test('binds explicit subject, quote, civil date and old time without a provider',()=>{
  assert.ok(looksLikeCalendarMove(input,token));
  const p=resolve()!;
  assert.equal(p.before.id,before.id);
  assert.deepEqual(p.after,{...before,startHour:15.75});
  assert.deepEqual(resolve(input.replace('to 15:45 on the same date.','to 2028-03-01 at 15:45.'))?.after,
    {...before,startHour:15.75,date:'2028-03-01',dayIndex:2});
  assert.equal(resolve(input.replace('@Chemistry Move the','Move the @Chemistry'))?.before.id,before.id);
  assert.equal(resolve(input.replace('@Chemistry','@{sub:chem-id}'),ws,'@{sub:chem-id}')?.before.id,before.id);
});
test('rejects missing explicit scope, ambiguous rows, archive, invalid dates/time and unsupported edits',()=>{
  for(const bad of [input.replace('@Chemistry ',''),input.replace('09:30','09:31'),input.replace('09:30','24:00'),
    input.replace('2028-02-29','2027-02-29'),input.replace('15:45','09:30'),
    input.replace('15:45 on the same date','2028-03-02 at 15:45 on 2028-03-03'),
    input.replace('15:45','15:45 for 2h'),input.replace('Synthetic study','chem-block')])
    assert.equal(resolve(bad),undefined,bad);
  for(const w of [{...ws,subjects:[{...chem,archived:true},physics]},
    {...ws,sessions:[...ws.sessions,{...before,id:'duplicate'}]},
    {...ws,sessions:[...ws.sessions,{...twin,id:before.id}]},
    {...ws,sessions:[{...before,recurring:true},twin]},
    {...ws,sessions:[{...before,id:'legacy-series-1-'+date},twin]}]) assert.equal(resolve(input,w),undefined);
});
test('before and after checks bind the exact row and other fields, and never replay',()=>{
 const result=resolve()!;
 const plan={...result,epoch:1,stillAuthorized:()=>true};
 assert.ok(calendarMoveMatches(ws,plan,false));
 for(const patch of [{title:'Renamed'},{date:'2028-03-01'},{notes:'updated'},{location:'Room 2'},{startHour:8}])
   assert.equal(calendarMoveMatches({...ws,sessions:[{...before,...patch},twin]},plan,false),false);
 assert.equal(calendarMoveMatches(ws,plan,true),false);
 assert.ok(calendarMoveMatches({...ws,sessions:[plan.after,twin]},plan,true));
 let called=0;
 const edit=makeCalendarMoveEdit(plan);
 const use={...ws,hasPendingCalendarWrites:()=>false,focusTimer:{},applyReviewedCalendarMove:()=>{called++;return true;}} as unknown as Workspace;
 assert.equal(edit.apply(use),true);
 assert.equal(edit.apply(use),false);
 assert.equal(called,1);
 assert.equal(makeCalendarMoveEdit(plan).apply({...use,focusTimer:{calendarSessionId:before.id,startedAtMs:1} as Workspace['focusTimer']}),false);
 assert.equal(makeCalendarMoveEdit({...plan,stillAuthorized:()=>false}).apply(use),false);
});
test('unbound date/time/length cannot rewrite a one-off, and recurrence is not generalized',()=>{
 for(const key of ['date','startHour','startTime','durationHours'])
  assert.equal(hasUnboundOneOffTiming('update_event',{id:before.id,[key]:'legacy',scope:'series'}),true);
 assert.equal(hasUnboundOneOffTiming('update_event',{id:'legacy-series-1-'+date,startTime:'10:00',scope:'occurrence'}),false);
 assert.equal(hasUnboundOneOffTiming('update_event',{id:before.id,notes:'new note'}),false);
 assert.equal(hasUnboundOneOffTiming('create_event',{startTime:'10:00'}),false);
});
