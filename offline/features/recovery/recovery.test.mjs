import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, undo } from '../../../src/assistant/recovery/changes.ts';
import { preview, blocked, clock } from '../../../src/assistant/recovery/plan.ts';
import { evidence } from '../../../src/assistant/recovery/lessons.ts';

const now = Date.parse('2032-01-01T23:31Z'); // 05:01 on the 2nd in Colombo.
const yesterday = '2032-01-01', today = '2032-01-02', tomorrow = '2032-01-03';
const lesson = {id:'src',subjectId:'A',title:'Recording',date:yesterday,dayIndex:3,
  status:'missed',startHour:9,durationHours:1};
const request = { id:'src',type:'recording',minutes:60,available:true };
const block = (id,startHour,durationHours,patch={}) => ({
  ...lesson,id,title:'Study',subjectId:'B',date:today,status:'upcoming',startHour,durationHours,...patch,
});
const flush = fn => fn();
function fixture(...rows) {
  const app = {
    savedSessions: [structuredClone(lesson),...rows], subjects:[{id:'A',chapters:[]}],
    get sessions() {return this.savedSessions;},
    tasks:[], goals:[], preferences:{}, focusTimer:{},
    getTaskWorkspaceEpoch:()=>1,hasPendingCalendarWrites:()=>false,recoveryPending:()=>false,
    readAgendaDateSessions:date=>app.savedSessions.filter(s=>s.date===date),
    readPlanCalendarOccupancy:date=>app.readAgendaDateSessions(date),
    updateSession(id,patch) { app.savedSessions=app.savedSessions.map(s=>s.id===id?{...s,...patch}:s); },
    deleteSession(id) { app.savedSessions=app.savedSessions.filter(s=>s.id!==id); },
    addSession(s) { app.savedSessions.push({...s,id:'new'}); return 'new'; },
    beginPlannerTaskPlacement(t) { return t; },
    addPlannerTaskSession(task,fields) {return app.addSession({...fields,subjectId:task.subjectId,linkedTaskId:task.id});},
  };
  return app;
}
function link(app,dueDate=tomorrow) {
  app.savedSessions[0].linkedTaskId='task';
  app.tasks=[{id:'task',subjectId:'A',title:'Study',status:'todo',dueDate}];
  app.goals=[{milestones:[{taskId:'task',date:dueDate,done:false}]}];
}
const plan = (app,extra={},at=now) => preview(app,{...request,...extra},at);

test('Colombo fallback, timezone override, quarter boundaries, rounded duration and alternative',()=>{
  const app=fixture();
  assert.deepEqual(plan(app,{minutes:61}).slots,[
    {date:today,start:315,end:390},{date:tomorrow,start:300,end:375}]);
  app.preferences.calendarZone='UTC';
  assert.equal(clock(app,now).date,yesterday);
  assert.equal(plan(app).slots[0].start,300);
  assert.match(plan(app).rejected[0],/free time/);
  delete app.preferences.calendarZone;
  assert.equal(plan(app,{},now+14*60000).slots[0].start,315);
  assert.equal(plan(app,{},now+14*60000+1).slots[0].start,330);
});

test('one overnight sleep row and both wrap-up edges are preserved without filler',()=>{
  const app=fixture(block('sleep',23,7,{date:yesterday,blockType:'sleep'}),
    block('prior',6,1,{title:'Replay'}),block('fixed',8.75,1));
  const before=structuredClone(app.savedSessions);
  const p=plan(app);
  assert.equal(p.slots[0].start,585);
  assert.deepEqual(app.savedSessions,before);
  const receipt=apply(()=>app,flush,p,0,now);
  assert.equal(app.savedSessions.length,3+1);
  assert.deepEqual(app.savedSessions.slice(1),before.slice(1));
  assert.equal(receipt.after.status,'upcoming');
  undo(()=>app,flush,receipt);
  assert.deepEqual(app.savedSessions,before);
});

test('fixed live ending 21:30 remains untouched, missed live does not consume the cap',()=>{
  const app=fixture(block('class',20,1.5,{title:'LIVE'}),block('a',8,1,{title:'Recording'}));
  assert.match(plan(app).rejected[0],/Live/);
  assert.equal(plan(app).slots[0].date,tomorrow);
  app.savedSessions[1].status='missed';
  assert.equal(plan(app).slots[0].date,today);
  app.savedSessions.push(block('b',12,1,{title:'Recording'}));
  assert.match(plan(app).rejected[0],/Two recordings/);
  assert.equal(app.savedSessions[1].startHour,20);
});

test('third subject rejected and generated recurrence respected outside visible planner',()=>{
  const app=fixture(block('B',7,1),block('C',11,1,{subjectId:'C'}));
  const original=app.readAgendaDateSessions;
  app.readAgendaDateSessions=d=>d===tomorrow?[block('series',5,3,{date:d,recurring:true})]:original(d);
  const p=plan(app);
  assert.match(p.rejected[0],/subjects/);
  assert.deepEqual(p.slots[0],{date:tomorrow,start:480,end:540});
});

test('free time and sleep protected even if no explicit busy blocks',()=>{
  const app=fixture();
  const late=Date.parse(today+'T14:30Z');
  assert.equal(plan(app,{},late).slots[0].end,1260);
  assert.equal(plan(app,{},late+1).slots[0].date,tomorrow);
  assert.equal(plan(app,{minutes:961}).slots.length,0);
});

test('unknown access or duration, unverified duration and deferred practicals',()=>{
  const app=fixture();
  for (const extra of [{available:false},{minutes:0},{minutes:NaN},{type:'live'}])
    assert.equal(plan(app,extra).slots.length,0);
  const s=app.savedSessions[0];
  s.notes='Recording duration: Unknown';
  assert.equal(evidence(s).minutes,undefined);
  s.notes='Recording duration: 1:00:01';
  assert.equal(evidence(s).minutes,61);
  assert.equal(plan(app).slots.length,0);
  s.notes='Practical deferred';
  assert.match(plan(app).reasons[0],/deferred/);
});

test('verified expiry constrains end, two starts on last day and malformed deadlines fail closed',()=>{
  const app=fixture();
  app.savedSessions[0].notes='Verified expiry: '+today+' 06:30';
  assert.deepEqual(plan(app).slots.map(s=>s.end),[375,390]);
  assert.equal(plan(app,{expiry:today+'T06:14'}).slots.length,0);
  assert.match(plan(app,{expiry:yesterday}).reasons[0],/passed/);
  app.savedSessions[0].notes='Recording expiry: bad';
  assert.match(plan(app).reasons[0],/deadline/);
});

test('lesson chronology and explicit chapter prerequisites block or narrow slots',()=>{
  const app=fixture(block('first',8,1,{subjectId:'A',notes:'Original lesson: U01'}),
    block('last',11,1,{subjectId:'A',title:'Live class',notes:'Original lesson: U03'}));
  app.savedSessions[0].notes='Original lesson: U02\nPrerequisites: chapter';
  assert.match(plan(app).reasons[0],/prerequisite/);
  app.subjects[0].chapters.push({id:'chapter',topics:[{completed:true}]});
  assert.match(plan(app).rejected[0],/recording/);
  app.savedSessions[2].title='Study';
  app.savedSessions[2].notes='Chapter ID: next';
  app.subjects[0].chapters.push({id:'next',topics:[]});
  app.savedSessions[0].notes+='\nChapter ID: chapter';
  assert.deepEqual(plan(app).slots,[{date:today,start:570,end:630}]);
  app.savedSessions[1].status='missed';
  assert.match(plan(app).reasons[0],/earlier/);
});

test('exact linked IDs, due date and milestone stay intact through move and undo',()=>{
  const app=fixture();
  link(app);
  app.tasks.push({...app.tasks[0],id:'same-title',subjectId:'B'});
  const old=structuredClone([app.savedSessions,app.tasks,app.goals]);
  const p=plan(app);
  const receipt=apply(()=>app,flush,p,1,now);
  assert.equal(receipt.after.linkedTaskId,'task');
  assert.equal(receipt.after.date,tomorrow);
  assert.throws(()=>apply(()=>app,flush,p,1,now));
  undo(()=>app,flush,receipt);
  assert.deepEqual([app.savedSessions,app.tasks,app.goals],old);
  assert.throws(()=>undo(()=>app,flush,receipt));
  assert.throws(()=>apply(()=>app,flush,p,1,now));
});

test('non-atomic due date or milestone changes remain preview only',()=>{
  const app=fixture();
  link(app,yesterday);
  const p=plan(app);
  assert.match(blocked(app,p,p.slots[0]),/atomic/);
  assert.throws(()=>apply(()=>app,flush,p,0,now));
  app.tasks[0].dueDate=tomorrow;
  assert.throws(()=>apply(()=>app,flush,plan(app),0,now));
  app.goals[0].deadline=yesterday;
  assert.equal(plan(app).slots.length,0);
  assert.equal(app.savedSessions[0].status,'missed');
});

test('live replay creation, immutable stable ID deduplication and undo with and without a task',()=>{
  for (const linked of [false,true]) {
    const app=fixture();
    app.savedSessions[0].title='Live class';
    if (linked) link(app);
    const original=structuredClone(app.savedSessions);
    const make=()=>plan(app,{type:'live'});
    const p=make();
    const receipt=apply(()=>app,flush,p,0,now);
    assert.deepEqual(app.savedSessions[0],original[0]);
    assert.equal(receipt.after.notes,'Replay of: src');
    assert.equal(receipt.after.linkedTaskId,original[0].linkedTaskId);
    assert.match(make().reasons[0],/Already/);
    assert.throws(()=>apply(()=>app,flush,p,0,now));
    undo(()=>app,flush,receipt);
    assert.deepEqual(app.savedSessions,original);
    app.savedSessions.push(block('different',8,1,{notes:'Source calendar event ID: src',title:'Renamed'}));
    assert.match(make().reasons[0],/Already/);
  }
});

test('stale previews, pending edits, active focus and elapsed slots cannot apply',()=>{
  for (const change of [
    a=>a.savedSessions.push(block('collision',5,3)), a=>a.getTaskWorkspaceEpoch=()=>2,
    a=>a.readAgendaDateSessions=d=>d===today?[block('new',5,2)]:[],
    a=>a.hasPendingCalendarWrites=()=>true, a=>a.recoveryPending=()=>true,
    a=>a.focusTimer={calendarSessionId:'src',startedAtMs:1}, a=>a.preferences.calendarZone='UTC',
    a=>a.savedSessions[0].notes='Expiry: '+yesterday,
  ]) {
    const app=fixture(),p=plan(app);
    change(app);
    assert.throws(()=>apply(()=>app,flush,p,0,now));
    assert.deepEqual(app.savedSessions[0].date,yesterday);
  }
  const app=fixture(),p=plan(app);
  assert.throws(()=>apply(()=>app,flush,p,1,now+600000));
  const p2=plan(app,{},now+13*60000);
  assert.throws(()=>apply(()=>app,flush,p2,0,now+15*60000));
});

test('undo refuses to overwrite a newer edit, even for a live replay',()=>{
  for (const type of ['live','recording']) {
    const app=fixture();
    app.savedSessions[0].title=type;
    const receipt=apply(()=>app,flush,plan(app,{type}),0,now);
    app.savedSessions.at(-1).title='Newer edit';
    assert.throws(()=>undo(()=>app,flush,receipt),/newer edits/);
    assert.equal(app.savedSessions.at(-1).title,'Newer edit');
  }
});

test('manually identified recording keeps its type for future limits and undo restores notes',()=>{
  const app=fixture();
  app.savedSessions[0].title='Lesson';
  app.savedSessions[0].notes='Original notes';
  app.savedSessions[0].status='upcoming';
  const receipt=apply(()=>app,flush,plan(app),0,now);
  assert.match(receipt.after.notes,/Lesson type: recording\nOriginal notes/);
  undo(()=>app,flush,receipt);
  assert.equal(app.savedSessions[0].notes,'Original notes');
});

test('imported source ID, explicit replay pointer and repeating lessons fail safely',()=>{
  const app=fixture();
  app.tasks=[{id:'a',title:'Related',subjectId:'A',description:'Source calendar event ID: src'}];
  assert.match(plan(app).reasons[0],/imported task/);
  assert.throws(()=>apply(()=>app,flush,plan(app),0,now));
  app.tasks=[];
  app.savedSessions[0].notes='Replay ID: reserved';
  assert.match(plan(app).reasons[0],/referenced replay/);
  app.savedSessions.push(block('reserved',12,1));
  assert.match(plan(app).reasons[0],/Already/);
  app.savedSessions[0].notes='';
  app.savedSessions[0].recurring=true;
  assert.match(plan(app).reasons[0],/repeating/);
  assert.throws(()=>apply(()=>app,flush,plan(app),0,now));
});

test('date order survives rescheduling and every explicit prerequisite must be resolved',()=>{
  const app=fixture(block('prior',10,1,{subjectId:'A',title:'Recording',notes:'Original class date: 2031-12-15'}));
  app.savedSessions[0].notes='Original class date: 2031-12-18';
  assert.equal(plan(app).slots[0].start,690);
  app.savedSessions[0].notes+='\nPrerequisite: prior\nPrerequisite chapter ID: missing';
  assert.match(plan(app).reasons[0],/missing/);
});

test('verified expiry survives a second missed replay and undo preserves earlier notes',()=>{
  const app=fixture();
  app.savedSessions[0].notes='Course notes';
  const expiry=today+'T12:00';
  const p=plan(app,{expiry});
  const receipt=apply(()=>app,flush,p,0,now);
  assert.equal(receipt.after.notes,'Course notes\nVerified expiry: '+expiry);
  assert.match(plan(app,{},now+86400000).reasons[0],/passed/);
  undo(()=>app,flush,receipt);
  assert.equal(app.savedSessions[0].notes,'Course notes');
});
