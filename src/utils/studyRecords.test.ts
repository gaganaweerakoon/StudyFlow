import {test} from 'node:test';
import assert from 'node:assert/strict';
import {studyRecord, possibleOverlap,freezeCheckpoint,recordedInterval} from './studyRecords';
import {stampRunningWallClock,reconcileFocusTimer,recordFocusCompletionOnce} from './focusTimerLogic';
import {focusCredits} from './focusCredits';
import {dailyHistory} from '../study/history';
import type {FocusTimerState} from '../context/AppContext';
import type {TaskItem} from '../types/studyflow';

const zone='Asia/Colombo', start=Date.parse('2026-11-30T23:30:00+05:30');
const run=stampRunningWallClock({mode:'Stopwatch',subjectId:'chem',taskTitle:'Kinetics',taskId:'day1',phase:'focus',running:true,elapsedSeconds:0,secondsLeft:0,totalSeconds:3600} as FocusTimerState,start);
test('Colombo month boundary, uninterrupted and interrupted, one logical session',()=>{
  const full=reconcileFocusTimer(run,start+3600000);
  const make=(timer:FocusTimerState)=>({id:timer.runId!,taskTitle:timer.taskTitle,subjectId:'chem',mode:timer.mode,completedAt:'2026-12-01',durationMinutes:timer.elapsedSeconds/60,qualityRating:5,interval:recordedInterval(timer,timer.elapsedSeconds),startedAtMs:start,endedAtMs:start+3600000});
  const row=make(full);
  const expected=[1800,1800];
  assert.deepEqual(focusCredits(row,zone).map(p=>p.seconds),expected);
  assert.deepEqual(focusCredits({...row,interval:undefined},zone).map(p=>p.seconds),expected);
  const checkpoint=freezeCheckpoint(JSON.parse(JSON.stringify(reconcileFocusTimer(run,start+1200000))));
  assert.equal(reconcileFocusTimer(checkpoint,start+2400000).elapsedSeconds,1200);
  const resumed=stampRunningWallClock({...checkpoint,running:true},start+2400000);
  const paused=make(reconcileFocusTimer(resumed,start+3600000));
  assert.equal(paused.id,row.id);
  assert.equal(paused.interval?.breaks.length,1);
  assert.deepEqual(focusCredits(paused,zone).map(p=>p.seconds),[1200,1200]);
  assert.deepEqual([...dailyHistory([paused,paused],zone).keys()],['2026-11-30','2026-12-01']);
  assert.deepEqual(focusCredits({...paused,interval:undefined},zone),[{day:'2026-12-01',seconds:2400}]);
  assert.equal(recordFocusCompletionOnce([paused],resumed,paused).recorded,false);
});
test('manual Chemistry record stays pending, editable in place and rejects bad time',()=>{
  const task={title:'Chemical Kinetics – Day 01',id:'day1',subjectId:'chem',status:'todo'} as TaskItem;
  const input={date:'2026-11-30',time:'08:15',seconds:9000,task,subjectId:'chem'};
  const original=studyRecord('one',input,undefined,start);
  assert.equal(original.durationMinutes*60,9000);
  const edited=studyRecord('one',{...input,seconds:9900},original,start);
  assert.equal(edited.durationMinutes*60,9900);
  assert.equal(edited.taskId,task.id);
  assert.equal(task.status,'todo');
  assert.equal(possibleOverlap(edited,[original]),false);
  assert.equal(possibleOverlap({...edited,id:'two'},[original]),true);
  for(const patch of [{seconds:0},{seconds:86401},{time:'25:03'},{date:'2026-02-30'},{date:'2031-11-30'},{subjectId:'maths'}])
    assert.throws(()=>studyRecord('bad',{...input,...patch},undefined,start));
});
