import test from 'node:test';
import assert from 'node:assert/strict';
import { empty, freshTask, schema, type Timer } from './model';
import { notificationsAllowed, phoneAlerts } from './reminders';

test('reminders use committed focus and break deadlines, not private names or exact alarms', () => {
  const timer: Timer = {
    id: 'run', title: 'Private study title', task: '', subject: '', start: 1,
    mode: 'focus', since: 10_000, target: 300_000, spent: 20_000,
  };
  const source = { ...empty(), timer };
  assert.deepEqual(phoneAlerts(source, 20_000), [
    { id: 'standalone-focus-run', time: 290_000, title: 'Focus target reached', exact: false },
  ]);
  assert.deepEqual(phoneAlerts({ ...source, timer: { ...timer, mode: 'paused' } }, 20_000), []);
  assert.deepEqual(phoneAlerts(source, 290_000), []);
  assert.deepEqual(phoneAlerts({ ...source, timer: { ...timer, mode: 'break' }, breakMinutes: 1 }, 20_000), [
    { id: 'standalone-break-run', time: 70_000, title: 'Your break has ended', exact: false },
  ]);
});

test('only the nearest open timed sessions generate reminders', () => {
  const first = { ...freshTask('First private item', '2026-12-23'), time: '09:00' };
  const later = { ...freshTask('Later private item', '2026-12-24'), time: '09:00' };
  const done = { ...later, id: 'done', done: true };
  const floating = { ...first, id: 'floating', time: '' };
  const future = Array.from({ length: 34 }, (_, i) => ({ ...later, id: 'later-' + i }));
  const alerts = phoneAlerts({ ...empty(), tasks: [...future, first, later, done, floating] },
    new Date('2026-12-23T08:00:00').getTime());
  assert.equal(alerts.length, 32);
  assert.equal(alerts[0].id, 'standalone-task-' + first.id);
  assert.ok(alerts.every((alert) => alert.title === 'A study session is scheduled' && !alert.exact));
});

test('older phone workspaces and missing platform permission default to reminders off', () => {
  const { notifications: _, ...previous } = empty();
  assert.equal(schema.parse(previous).notifications, false);
  assert.equal(notificationsAllowed(), false);
  const bridge = { replace: () => 0, enableNotifications: () => {} };
  assert.equal(notificationsAllowed({ ...bridge, status: () => 'denied' }), false);
  assert.equal(notificationsAllowed({ ...bridge, status: () => '{"notifications":true}' }), true);
});

test('exam alerts and weekly reminders are optional and omit private details', async () => {
  const {extraAlerts}=await import('./reminders');
  const {defaults}=await import('./model');
  const exams=[{id:'exam',title:'Private',room:'A',subject:'',grade:'',date:'2026-12-22',time:'09:00'}];
  const now=new Date('2026-12-13T20:00').getTime();
  assert.deepEqual(extraAlerts(exams,undefined,now),[]);
  const entries=extraAlerts(exams,{...defaults,exams:true,weekly:true},now);
  assert.equal(entries.length,5);
  assert.equal(entries[0].time,new Date('2026-12-15T09:00').getTime());
  assert.equal(entries[1].time,new Date('2026-12-20T19:00').getTime());
  assert.ok(!JSON.stringify(entries).includes('Private'));
});

import {defaults,clock} from './model';
import {buildNotices,liveTimer,nextWake,quiet} from './mobileAlerts';

const nowLocal=(value:string)=>new Date('2026-12-20T'+value).getTime();
const baseTimer:Timer={id:'t',task:'',subject:'',title:'Test',mode:'focus',start:nowLocal('09:00'),since:nowLocal('09:00'),spent:0,target:5400000};
test('timer snapshot counts down, freezes, counts through overtime and switches to a timed break',()=>{
  assert.equal(clock(5400000),'01:30:00');
  assert.equal(liveTimer(baseTimer,5,nowLocal('09:30'))?.seconds,3600);
  assert.equal(liveTimer({...baseTimer,mode:'paused',spent:120000},5,nowLocal('10:00'))?.seconds,5280);
  assert.equal(liveTimer({...baseTimer,mode:'break'},5,nowLocal('09:01'))?.seconds,240);
  assert.equal(liveTimer(baseTimer,5,nowLocal('10:31'))?.seconds,-60);
  assert.equal(liveTimer({...baseTimer,target:0},5,nowLocal('10:31'))?.seconds,5460);
  assert.equal(liveTimer(null,5,0),null);
});
test('repeat days, skip one occurrence and overnight quiet hours use local time',()=>{
  const p={...defaults,wakeDays:1,quiet:true};
  assert.equal(nextWake(p,nowLocal('06:59')),nowLocal('07:00'));
  assert.equal(nextWake({...p,skipWake:nowLocal('07:00')},nowLocal('06:59')),new Date('2026-12-27T07:00').getTime());
  assert.ok(quiet(nowLocal('22:00'),p)&&quiet(nowLocal('06:59'),p));
  assert.equal(quiet(nowLocal('07:00'),p),false);
  assert.equal(quiet(nowLocal('15:00'),p),false);
});
test('target and continuous study deadlines reset on breaks and pauses',()=>{
  const data={...empty(),timer:baseTimer};
  const run=buildNotices(data,nowLocal('09:00'));
  assert.equal(run.find(n=>n.id.startsWith('stretch-'))?.at,nowLocal('13:00'));
  assert.equal(run.find(n=>n.id.startsWith('timer-'))?.at,nowLocal('10:30'));
  for(const mode of ['break','paused'] as const) {
    const notices=buildNotices({...data,timer:{...baseTimer,mode}},nowLocal('09:01'));
    assert.ok(!notices.some(n=>n.id.startsWith('stretch-')));
    assert.equal(notices.some(n=>n.id.startsWith('timer-')),mode==='break');
  }
  assert.equal(buildNotices({...data,timer:{...baseTimer,spent:14400000,since:nowLocal('14:00')}},nowLocal('14:01')).find(n=>n.id.startsWith('stretch-'))?.at,nowLocal('18:00'));
});
test('session, sleep, exam, deadlines, missed study and weekly alerts route to relevant pages',()=>{
  const block={...freshTask('Private topic','2026-12-20'),id:'event:a',time:'09:00',minutes:30};
  const sleep={...block,id:'event:b',title:'Sleep',time:'22:00'};
  const exams=[{id:'exam',title:'Private',room:'A',subject:'',grade:'',date:'2026-12-21',time:'09:00'}];
  const data={...empty(),tasks:[block,sleep,freshTask('Due','2026-12-20')],exams,preferences:{...defaults,weekly:true,examTomorrow:true}};
  const entries=buildNotices(data,nowLocal('08:00'),true,'2.2.7');
  const match=(key:string)=>entries.find(n=>n.id.startsWith(key+'-'));
  assert.equal(match('lead')?.at,nowLocal('08:50'));
  assert.equal(match('start')?.target,block.id);
  assert.equal(match('wind')?.at,nowLocal('21:30'));
  assert.equal(match('bed')?.target,sleep.id);
  assert.equal(match('exam')?.target,'exam');
  assert.equal(match('tasks')?.page,'Tasks');
  assert.equal(match('week')?.at,nowLocal('19:00'));
  assert.equal(match('backup')?.target,'backup');
  assert.equal(match('update')?.page,'Updates');
  assert.ok(!entries.some(n=>n.alert?.includes('Private')));
  assert.ok(buildNotices(data,nowLocal('09:31')).some(n=>n.id.startsWith('missed-')));
  assert.ok(!buildNotices({...data,timer:{...baseTimer,task:block.id}},nowLocal('08:59')).some(n=>n.target===block.id));
});
