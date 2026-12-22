// Run in the disposable checkout with the PC v2 projection installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {toPhone,fromPhone} from '../../src/companion/desktopRecords.ts';
import {encodeRecords,decodeRecords} from '../../src/companion/records.ts';
import {encodePhone,decodePhone} from '../../src/mobile/standalone/projection.ts';
import {empty,put,schema} from '../../src/mobile/standalone/model.ts';
import {freshJournal,recordChanges,deletions} from '../../src/mobile/standalone/journal.ts';

test('desktop metadata survives mobile editing, restore and repeat sync',async()=>{
  const blank={tasks:[],sessions:[],subjects:[],goals:[],exams:[],decks:[],flashcards:[],quizzes:[],notes:[],folders:[],focusHistory:[]};
  const pc={...blank,removedOccurrences:['week'],cardReviews:{'2026-02-02':5},
    tasks:[{id:'a',title:'Same',status:'review',dueDate:'',subjectId:'',description:'',estimatedMinutes:750,
      subtasks:[{id:'child',title:'First',done:true}],priority:'high'}],
    sessions:[{id:'b',title:'Same',linkedTaskId:'a',date:'2026-02-02',subjectId:'',startHour:9,
      durationHours:1,status:'missed',recurring:true,seriesId:'weekly'}]};
  const phone=schema.parse({...empty(),...decodePhone(await encodeRecords(toPhone(pc)))});
  const task=phone.tasks.find(t=>t.id==='a');
  const {sync,...editable}=task;
  assert.ok(sync);
  const edited=schema.parse({...phone,tasks:put(phone.tasks,{...editable,title:'පාඩම'}),
    chats:[{id:'private',title:'not-on-wire',messages:[]}]});
  const raw=await encodePhone(edited);
  assert.ok(!raw.includes('not-on-wire'));
  const out=await fromPhone(blank,decodeRecords(raw));
  assert.equal(out.tasks[0].title,'පාඩම');
  assert.equal(out.tasks[0].dueDate,'');
  assert.equal(out.tasks[0].subtasks[0].done,true);
  assert.equal(out.sessions[0].linkedTaskId,'a');
  assert.deepEqual(out.cardReviews,pc.cardReviews);
  assert.deepEqual(out.removedOccurrences,pc.removedOccurrences);
  const again=decodePhone(await encodeRecords(toPhone(out)));
  assert.equal(again.tasks.length,2);
  const journal=await recordChanges({...freshJournal(),baseline:'b'},edited,{...edited,reviews:{},removedOccurrences:[]});
  assert.deepEqual(deletions(journal).sort(),['exceptions/week','reviews/2026-02-02']);
});
