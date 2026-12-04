import assert from 'node:assert/strict';
import test from 'node:test';
import type { LegacyArchive } from '../desktop/legacy';
import type { StudySession } from '../types/studyflow';
import { agendaSessionsOnDate } from './agendaDate';

const date='2028-03-12'; // The US spring clock-change civil day.
const next='2028-03-13';
const id=(series:number)=>'legacy-series-'+series+'-'+date;
const saved=(series:number,day=date):StudySession=>({id:id(series),date:day,title:'Exact persisted '+series,dayIndex:6,
  subjectId:'Chemistry',startHour:12,durationHours:1,status:'upcoming'});
const series=(number:number)=>({id:number,title:'March session '+number,weekdays:'6',start_time:'09:00',end_time:'10:00',
  valid_from:'2028-03-01',valid_until:'2028-03-31',studyflowSubjectId:'Chemistry'});

test('exact date projects display-zone civil times and suppresses saved moves, tombstones, cancellations and duplicates',()=>{
  const archive:LegacyArchive={
    recurring_events:[1,2,3,4,5,6,7,8,8].map(series),
    recurrence_exceptions:[{series_id:4,date}],
    recurrence_overrides:[
      {series_id:6,occurrence_date:date,scheduled_date:date,start_time:'11:00',end_time:'11:30'},
      {series_id:7,occurrence_date:date,scheduled_date:next,start_time:'10:00',end_time:'11:00'},
    ],
  };
  const source={sessions:[saved(1),saved(2,next)],legacyArchive:archive,removedOccurrences:[id(3),id(3)]};
  const before=structuredClone(source);
  assert.deepEqual(agendaSessionsOnDate(source,date).map(row=>[row.id,row.title,row.startHour,row.dayIndex]),[
    [id(1),'Exact persisted 1',12,6],
    [id(5),'March session 5',9,6],
    [id(6),'March session 6',11,6],
  ]);
  assert.deepEqual(agendaSessionsOnDate(source,next).map(row=>[row.id,row.date,row.startHour]),[
    [id(2),next,12],
    [id(7),next,10],
  ]);
  assert.deepEqual(agendaSessionsOnDate(source,'2028-02-31'),[]);
  assert.deepEqual(source,before,'one-day projection leaves all workspace data intact');
});

test('duplicate persisted identities and a conflicting tombstone never generate an exact result',()=>{
  const source={sessions:[saved(1),saved(1,next),saved(2)],removedOccurrences:[id(2)],
    legacyArchive:{recurring_events:[series(1),series(2)],recurrence_exceptions:[],recurrence_overrides:[]}};
  assert.deepEqual(agendaSessionsOnDate(source,date),[]);
});
