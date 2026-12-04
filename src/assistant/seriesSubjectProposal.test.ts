import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StudySession } from '../types/studyflow';
import { makeSeriesSubjectEdit, matchesSeriesSubjectAction, patchSeriesSubjectRow,
  resolveSeriesSubjectRequest, seriesSubjectBaselineMatches } from './seriesSubjectProposal';
import { parseWorkspaceEdit, type Workspace } from './workspaceEdit';
import { validToolArguments } from './toolArguments';

const day='2028-02-29';
const title='Weekly revision';
const prompt='Change the subject of the entire recurring Physics series "Weekly revision" to Maths.';
const oldId='legacy-subject-1', nextId='legacy-subject-2';
const options=()=>[
  {id:oldId,name:'Physics',code:'PHY',archived:false},
  {id:nextId,name:'Maths',code:'MAT',archived:false},
  {id:'qa-other',name:'Other',code:'OTH',archived:false},
];
const template={id:12,title,subject_id:1,start_time:'09:00',end_time:'10:00',weekdays:'1,4',details:'unchanged'};
const series={...template};
const decoy={...template,id:18,studyflowSubjectId:'qa-other'};
const occurrence:StudySession={id:'legacy-series-12-'+day,title,date:day,dayIndex:1,
  startHour:9,durationHours:1,status:'upcoming',blockType:'study',recurring:true,subjectId:oldId};
const space=()=>({subjects:options(),recurringSeries:[series,decoy],savedSessions:[] as StudySession[],sessions:[occurrence],
  legacyArchive:{recurring_events:[series,decoy],recurrence_exceptions:[],recurrence_overrides:[]}});
const req={id:occurrence.id,scope:'series',subjectId:nextId};

test('series subject selection is exact, distinguishes same titles across subjects and keeps non-subject fields',()=>{
  const w=space(), resolution=resolveSeriesSubjectRequest(prompt,w,day);
  assert.ok(resolution.ok);
  const binding=resolution.binding;
  assert.equal(binding.seriesId,12);
  assert.equal(binding.occurrenceId,occurrence.id);
  assert.equal(binding.fromSubjectId,oldId);
  assert.equal(binding.toSubjectId,nextId);
  assert.equal(seriesSubjectBaselineMatches(w,binding),true);
  assert.deepEqual(patchSeriesSubjectRow(binding),{...series,subject_id:2,studyflowSubjectId:nextId});
  assert.equal(w.recurringSeries[0].subject_id,1);
  for (const extra of [
    {id:'legacy-series-18-'+day},{subjectId:'qa-other'},{blockType:'free'},{durationHours:2},{scope:'occurrence'},{title:'renamed'},
  ]) assert.equal(matchesSeriesSubjectAction(binding,'update_event',{...req,...extra}),false);
  assert.ok(matchesSeriesSubjectAction(binding,'update_event',req));
  assert.equal(matchesSeriesSubjectAction(binding,'delete_event',req),false);
});

test('series subject review cannot be issued for an ambiguous, stale, archived or overridden target',()=>{
  const w=space(), resolution=resolveSeriesSubjectRequest(prompt,w,day);
  assert.ok(resolution.ok);
  const binding=resolution.binding;
  for(const invalid of [
    {...w,subjects:[...w.subjects,{...w.subjects[1],id:'second-maths'}]},
    {...w,subjects:w.subjects.map(s=>s.id===nextId?{...s,archived:true}:s)},
    {...w,recurringSeries:[...w.recurringSeries,{...series,id:14}]},
    {...w,recurringSeries:[...w.recurringSeries,{...decoy,id:series.id}]},
    {...w,recurringSeries:[{...series,blockType:'free'},decoy]},
    {...w,sessions:[...w.sessions,{...occurrence}]},
    {...w,savedSessions:[occurrence]},
    {...w,legacyArchive:{...w.legacyArchive,recurrence_overrides:[{series_id:12,occurrence_date:day}]}},
  ]) assert.equal(resolveSeriesSubjectRequest(prompt,invalid,day).ok,false);
  assert.equal(seriesSubjectBaselineMatches({...w,subjects:[...w.subjects,{...w.subjects[1],id:'second-maths'}]},binding),false);
  const sameValueNewTemplate={...w,recurringSeries:[{...series},decoy]};
  assert.equal(seriesSubjectBaselineMatches(sameValueNewTemplate,binding),false);
  assert.equal(seriesSubjectBaselineMatches({...w,sessions:[{...occurrence,startHour:10}]},binding),false);
  assert.equal(resolveSeriesSubjectRequest(prompt.replace('to Maths','to Physics'),w,day).ok,false);
  assert.equal(resolveSeriesSubjectRequest(prompt.replace('to Maths','to Maths and add Fridays'),w,day).ok,false);
});

test('unbound tool arguments and unsupported series metadata do not enter the old timing edit path',()=>{
  const fixtures={...space(),updateRecurringSeries:()=>assert.fail('never called')} as unknown as Workspace;
  for(const toReject of [req,{id:occurrence.id,scope:'series',blockType:'free'},{...req,startTime:'11:00'}]){
    assert.equal(validToolArguments('update_event',toReject),true);
    assert.equal(parseWorkspaceEdit(JSON.stringify({action:'update_event',...toReject}),fixtures),undefined);
  }
  assert.ok(parseWorkspaceEdit(JSON.stringify({action:'update_event',id:occurrence.id,scope:'series',startTime:'11:00'}),fixtures));
});

test('bound approval is one-shot and rejects stale authorization, retaining the durable result distinction',async()=>{
  const w=space(), resolution=resolveSeriesSubjectRequest(prompt,w,day);
  assert.ok(resolution.ok);
  let active=true,calls=0;
  const edit=makeSeriesSubjectEdit({...resolution.binding,epoch:0,stillAuthorized:()=>active});
  const app={...w,commitRecurringSubject:async()=>{calls++;return 'unverified';}} as unknown as Workspace;
  active=false;
  assert.equal(await edit.commitSeriesSubject?.(app),'unavailable');
  assert.equal(calls,0);
  active=true;
  assert.equal(edit.apply(app),false);
  assert.equal(await edit.commitSeriesSubject?.(app),'unverified');
  assert.equal(await edit.commitSeriesSubject?.(app),'unavailable');
  assert.equal(calls,1);
});
