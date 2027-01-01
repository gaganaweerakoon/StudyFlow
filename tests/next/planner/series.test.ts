import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeSeries, seriesSnapshot} from '../../../src/study/seriesChange';
import {legacyOccurrences} from '../../../src/desktop/legacy';
import {matchingBlocks, parsePlannerPrompt} from '../../../src/assistant/plannerPrompt';
import type {Subject} from '../../../src/types/studyflow';
import {buildPipFocusStart} from '../../../src/assistant/pipFocusStart';
import type {FocusTimerState} from '../../../src/domain/workspaceTypes';

const rule = {id:5, title:'Physics class', valid_from:'2027-01-04', weekdays:'0',
  start_time:'10:00', end_time:'11:00', blockType:'class', studyflowSubjectId:'phy'};
const archive = { recurring_events:[rule,{...rule,id:51}], recurrence_exceptions:[{series_id:5,date:'2027-04-05'}],
  recurrence_overrides:[{series_id:5, occurrence_date:'2027-02-01',scheduled_date:'2027-02-02',start_time:'11:00',end_time:'12:00'}] };
const key='legacy-series-5-2027-01-11';
const hidden=['legacy-series-5-2027-01-18','legacy-series-51-2027-01-18'];
const saved=legacyOccurrences(archive,['2027-01-25']);
const subjects=[{name:'Physics',code:'PHY',id:'phy'}] as Subject[];

test('ending repeats keeps past dates and a similarly named, different series',()=>{
  const next=changeSeries(archive,saved,hidden,key,true)!;
  assert.equal(next.archive.recurring_events[0].valid_until,'2027-01-10');
  const rows=legacyOccurrences(next.archive,['2027-01-04','2027-01-11','2027-02-02','2028-01-03']);
  assert.deepEqual(rows.filter(r=>r.id.startsWith('legacy-series-5-')).map(r=>r.date),['2027-01-04']);
  assert.equal(next.saved.length,1);
  assert.equal(next.saved[0].id,'legacy-series-51-2027-01-25');
  assert.deepEqual(next.hidden,hidden.slice(1));
  assert.equal(next.archive.recurrence_overrides.length,0);
  assert.equal(next.archive.recurrence_exceptions.length,0);
});
test('entire deletion includes overrides and distant exceptions, preserves unrelated identities',()=>{
  const next=changeSeries(archive,saved,hidden,key,false)!;
  assert.deepEqual(next.archive.recurring_events.map(row=>row.id),[51]);
  assert.deepEqual(next.archive.recurrence_exceptions,[]);
  assert.deepEqual(next.hidden,hidden.slice(1));
  assert.equal(archive.recurring_events.length,2);
  assert.equal(changeSeries(archive,saved,hidden,'bad',true),undefined);
});
test('future edits split and migrate exceptions including a moved date beyond the current week',()=>{
  const next=changeSeries(archive,saved,hidden,key,true,{title:'Mechanics'})!;
  const id=next.archive.recurring_events[1].id;
  assert.notEqual(id,5);
  assert.equal(next.archive.recurrence_overrides[0].series_id,id);
  assert.equal(next.archive.recurrence_exceptions[0].series_id,id);
  assert.equal(next.hidden[0],'legacy-series-'+id+'-2027-01-18');
  assert.equal(next.saved[0].id,'legacy-series-'+id+'-2027-01-25');
  const rows=legacyOccurrences(next.archive,['2027-01-04','2027-01-11','2027-02-02','2027-04-05']);
  assert.deepEqual(rows.filter(r=>r.title==='Mechanics').map(r=>r.date),['2027-01-11','2027-02-02']);
  assert.ok(rows.every(r=>r.blockType==='class' && r.subjectId==='phy'));
  assert.notEqual(seriesSnapshot(archive,saved,hidden,key),seriesSnapshot(archive,saved,[],key));
});
test('the screenshot is a complete 240 minute countdown with the Physics topic',()=>{
  const draft=parsePlannerPrompt('tart a 4-hour Countdown focus timer Physics · Impulse & momentum',subjects)!;
  assert.equal(draft.needsReview,false);
  assert.equal(draft.minutes,240);
  assert.equal(draft.subjectId,'phy');
  assert.equal(draft.title,'Impulse & momentum');
  const idle={mode:'Custom',running:false,phase:'focus',elapsedSeconds:0,secondsLeft:1500,totalSeconds:1500} as FocusTimerState;
  const timer=buildPipFocusStart(idle,{...draft,taskTitle:draft.title},25,100);
  assert.equal(timer?.secondsLeft,14400);
  assert.equal(timer?.mode,'Countdown');
});
test('incomplete requests keep specifics and complete ones skip the follow-up',()=>{
  const draft=parsePlannerPrompt('Add a weekly Physics class at 6pm',subjects)!;
  assert.ok(draft.needsReview);
  assert.deepEqual([draft.time,draft.repeat,draft.subjectId,draft.blockType],['18:00','weekly','phy','class']);
  const full=parsePlannerPrompt('Schedule Physics class every Monday from 5 pm to 7 pm',subjects,'2027-01-01')!;
  assert.deepEqual([full.date,full.time,full.days,full.minutes,full.needsReview],['2027-01-04','17:00',[0],120,false]);
  assert.equal(parsePlannerPrompt('Start a countdown for Physics',subjects)?.needsReview,true);
  assert.equal(parsePlannerPrompt('How do I start a timer?',subjects),undefined);
  assert.equal(parsePlannerPrompt('Delete the task to attend class',subjects),undefined);
});
test('Pip finds a single series among same-subject study blocks and proposes future scope',()=>{
  const d=parsePlannerPrompt('Delete all future Physics classes',subjects)!;
  const events=legacyOccurrences(archive,['2027-01-04','2027-01-11']);
  const study={...events[0],id:'study',blockType:'study' as const,title:'Vectors',recurring:false};
  assert.equal(d.scope,'future');
  assert.deepEqual(matchingBlocks(d,[study,...events],'2027-01-10').map(row=>row.id),[key,'legacy-series-51-2027-01-11']);
});

import {plannedStudyHours} from '../../../src/utils/workspaceMetrics';
test('Class time counts in the subject dashboard, with exclusions respected',()=>{
  const [lesson]=legacyOccurrences(archive,['2027-01-04']);
  const date=new Date('2027-01-04T12:00:00');
  assert.equal(plannedStudyHours([lesson],'daily',date,'phy'),1);
  assert.equal(plannedStudyHours([{...lesson,countsTowardStudy:false}],'daily',date,'phy'),0);
});

import {readSeriesEnd,validSeriesEnd} from '../../../src/study/seriesEnd';
import {parseWorkspaceEdit} from '../../../src/assistant/workspaceEdit';
import type {Workspace} from '../../../src/assistant/editTypes';

test('inclusive limits, no empty schedules, and clearing the limit',()=>{
  assert.equal(validSeriesEnd('2027-01-04',[0],'2027-01-04'),true);
  assert.equal(validSeriesEnd('2027-01-04',[1,2],'2027-01-04'),false);
  assert.equal(validSeriesEnd('2027-01-04',[1,2],'2027-01-05'),true);
  assert.equal(validSeriesEnd('2027-01-04',[0],'2027-01-03'),false);
  const limited=changeSeries(archive,[],[],key,false,{valid_until:'2027-01-11'})!;
  const dates=['2027-01-04','2027-01-11','2027-01-18'];
  const rows=(a:typeof limited.archive)=>legacyOccurrences(a,dates).filter(s=>s.id.startsWith('legacy-series-5-')).map(s=>s.date);
  assert.deepEqual(rows(limited.archive),dates.slice(0,2));
  assert.deepEqual(rows(changeSeries(limited.archive,[],[],key,false,{valid_until:undefined})!.archive),dates);
});

test('Pip distinguishes time ranges from the final calendar day and asks about invalid dates',()=>{
  const prompt=(s:string)=>parsePlannerPrompt(s,subjects,'2027-01-01')!;
  const full=prompt('Schedule Physics class every Monday from 4pm until 6pm through June 30, 2027');
  assert.deepEqual([full.date,full.minutes,full.endDate,full.needsReview],['2027-01-04',120,'2027-06-30',false]);
  assert.equal(prompt('Add a class every Monday at 3pm for 1 hour until February 30').invalidEnd,true);
  assert.equal(prompt('Add a class every Monday at 3pm for 1 hour until 2027-01-02').needsReview,true);
  assert.equal(prompt('Schedule Physics class every Monday from 4pm until 6pm').endDate,'');
  assert.equal(readSeriesEnd('end date 31 March','2027-12-01').end,'2028-03-31');
  const edit=prompt('Set the end date for Physics class to June 30, 2027');
  assert.deepEqual([edit.kind,edit.endDate,edit.subjectId],['end','2027-06-30','phy']);
  assert.equal(prompt('Remove the end date for Physics class').clearEnd,true);
});

test('Pip provider edits preserve the reviewed date and reject changed series',()=>{
  let applied:unknown[]=[];
  const w={recurringSeries:[rule],updateRecurringSeries:(...args:unknown[])=>{applied=args}} as unknown as Workspace;
  const edit=(endDate:string)=>parseWorkspaceEdit(JSON.stringify({action:'update_event',scope:'series',id:key,endDate}),w);
  assert.equal(edit('2027-01-01'),undefined);
  const change=edit('2027-06-30')!;
  assert.equal(change.apply({...w,recurringSeries:[{...rule,title:'Other'}]}),false);
  assert.equal(change.apply(w),true);
  assert.equal(applied[9],'2027-06-30');
  assert.equal(edit('')!.apply(w),true);
  assert.equal(applied[9],'');
});

test('one-off named events with calendar dates and written durations need no clarification',()=>{
  const d=parsePlannerPrompt('Schedule a Physics event named Sample lesson on January 10 2027 at 09:00 for one hour.',subjects,'2027-01-01')!;
  assert.deepEqual([d.title,d.date,d.minutes,d.time,d.repeat,d.needsReview],['Sample lesson','2027-01-10',60,'09:00','once',false]);
});
