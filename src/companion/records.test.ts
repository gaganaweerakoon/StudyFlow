import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,freshTask} from '../mobile/standalone/model';
import {marks,reconcile,pack,unpack} from './records';
test('independent updates, deletion, conflict approval and stable retry',async()=>{
  const task=freshTask('A'),other=freshTask('B');
  const source={...empty(),tasks:[task,other]};
  const m=await marks(source),base={pc:m,phone:m};
  const phone={...source,tasks:[{...task,title:'phone'}]};
  const pc={...source,tasks:[{...task,title:'pc'},other]};
  const {conflicts}=await reconcile(phone,pc,base);
  assert.equal(conflicts.length,1);
  const approved=await reconcile(phone,pc,base,{[conflicts[0].version]:'pc'});
  assert.deepEqual(approved.result.tasks,[pc.tasks[0]]);
  const again=await reconcile(approved.result,approved.result,base);
  assert.deepEqual(again.result,approved.result);
  assert.equal((await reconcile({...source,tasks:[]},pc,base)).conflicts.length,1);
  assert.equal(unpack(pack('සිංහල')),'සිංහල');
});

import {toPhone,fromPhone} from './desktopRecords';
import type {WorkspaceSnapshot} from '../domain/workspaceTypes';
test('desktop mapping retains unsupported fields, transfers records and handles retries',async()=>{
 const state={tasks:[],sessions:[],subjects:[],goals:[],notes:[],folders:[],exams:[],quizzes:[],flashcards:[],decks:[],focusHistory:[]} as unknown as WorkspaceSnapshot;
 const seed=empty();
 seed.tasks.push({...freshTask('Math'),subject:'s'});
 seed.subjects.push({id:'s',title:'Math',topics:[{id:'p',title:'Limits',done:true,unit:'Calculus',chapter:'Basics',confidence:4}],color:'#abcdef'});
 seed.goals.push({id:'g',title:'Pass',subject:'s',deadline:'2027-01-01',milestones:[]});
 seed.logs.push({id:'l',title:'Study',subject:'s',ms:30000,date:'2026-12-22',task:'',rating:3});
 seed.notes.push({id:'n',title:'සිංහල',body:'text',folder:'Math',subject:'s',assets:[],ink:[]});
 seed.decks.push({id:'d',title:'Review',subject:'s'});
 seed.cards.push({id:'card',deckId:'d',front:'one',back:'two',dueToday:true,easeFactor:2,intervalDays:1,mastery:'new'});
 seed.exams.push({id:'e',title:'Exam',date:'2027-01-02',time:'12:00',room:'A',grade:'',subject:'s'});
 seed.quizzes.push({id:'q',title:'Practice',questions:[{prompt:'Q',answer:'A',choices:[],reason:''}],answers:[],subject:'s'});
 seed.attempts.push({...seed.quizzes[0],id:'a',quizId:'q',score:1,date:'2026-12-22'});
 const pc=await fromPhone(state,seed);
 assert.deepEqual(await marks(toPhone(pc)),await marks(seed));
 pc.tasks[0].subtasks=[{id:'child',title:'keep',completed:false}] as unknown as typeof pc.tasks[0]['subtasks'];
 const phone=toPhone(pc);
 phone.tasks[0].done=true;
 const next=await fromPhone(pc,phone);
 assert.equal(next.tasks[0].status,'done');
 assert.equal(next.tasks[0].subtasks[0].id,'child');
 assert.equal(next.focusHistory.length,1);
 assert.equal(next.focusHistory[0].durationMinutes,.5);
 assert.deepEqual((await fromPhone(next,toPhone(next))).focusHistory,next.focusHistory);
});

test('handoff retires the original run, transfers only remaining time and cannot be accepted twice',async()=>{
 const {finish,takeHandoff}=await import('../mobile/standalone/model');
 const data=empty();
 data.timer={id:'run',title:'Study',subject:'',task:'',mode:'focus',target:60000,start:1000,since:1000,spent:0};
 Object.assign(data,finish(data,'run',11000,false,true));
 assert.equal(data.timer,null);
 assert.equal(data.logs.length,1);
 assert.equal(data.logs[0].ms,10000);
 assert.equal(data.logs[0].handoff?.remainingMs,50000);
 assert.deepEqual(takeHandoff(data,'run',11001),{});
 data.logs[0].handoff!.to='android';
 const accepted=takeHandoff(data,'run',11002);
 assert.equal(accepted.timer?.spent,0);
 assert.equal(accepted.timer?.mode,'paused');
 assert.notEqual(accepted.timer?.id,'run');
 Object.assign(data,accepted,{timer:null});
 assert.deepEqual(takeHandoff(data,'run',11003),{});
});

import {durableRecords} from './desktopExchange';
test('durable reply tolerates a reward write but rejects a concurrent study edit',async()=>{
  let snapshot={subjects:[],tasks:[],goals:[],sessions:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[]} as unknown as WorkspaceSnapshot;
  let writes=0;
  const host=()=>({snapshot,apply(){assert.fail('no merge replay')},async save(){
    if(!writes++){
      snapshot={...snapshot,xpPoints:10};
      throw Error('Workspace changed or is still saving. Retry after it is saved.');
    }
  }});
  const {raw}=await durableRecords(host);
  assert.equal(writes,2);
  snapshot={...snapshot,tasks:[{id:'local',title:'independent edit',description:'',dueDate:'2026-12-22'} as WorkspaceSnapshot['tasks'][number]]};
  await assert.rejects(durableRecords(host,raw),/Windows save changed/);
});

test('phone-created topics stay sparse and PC chapter progress has one shared value',async()=>{
 const w={tasks:[],sessions:[],subjects:[],goals:[],notes:[],folders:[],exams:[],quizzes:[],flashcards:[],decks:[],focusHistory:[]} as unknown as WorkspaceSnapshot;
 const phone=empty();
 phone.subjects.push({id:'s',title:'Science',color:'#abcdef',topics:[{id:'t',title:'Light',done:false}]});
 const pc=await fromPhone(w,phone);
 assert.deepEqual(await marks(toPhone(pc)),await marks(phone));
 const {normalizeSyllabus}=await import('../utils/syllabusHierarchy');
 pc.subjects=pc.subjects.map(normalizeSyllabus);
 assert.deepEqual(await marks(toPhone(pc)),await marks(phone));
 const local=pc.subjects[0];
 const chapter=local.chapters[0];
 chapter.topics[0].confidence=5;
 chapter.title='Optics';
 Object.assign(local,{phoneStructure:false});
 const edited=toPhone(pc);
 const topic=edited.subjects[0].topics[0];
 assert.equal(topic.confidence,5);
 assert.equal(topic.chapter,'Optics');
 topic.done=true;
 const accepted=await fromPhone(pc,edited);
 assert.equal(accepted.subjects[0].chapters[0].id,chapter.id);
 assert.equal(accepted.subjects[0].chapters[0].topics[0].completed,true);
 assert.deepEqual(await marks(toPhone(accepted)),await marks(edited));
});
