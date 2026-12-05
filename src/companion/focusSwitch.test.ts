import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FocusTimerState } from '../context/AppContext';
import type { StudySession } from '../types/studyflow';
import { companionSwitchCalendarTime, companionSwitchCalendarFingerprint, planCompanionFocusSwitch, readCompanionSwitchRequest } from './focusSwitch';

const event: StudySession = {
  id:'math-20', title:'Synthetic maths', subjectId:'math', date:'2028-02-29',
  dayIndex:1, startHour:14, durationHours:1, status:'upcoming',
};
const when = companionSwitchCalendarTime(event)!;
const now = when.startAtMs + 180_000;
const oldStart = now - 900_000;
const current: FocusTimerState = {
  startedAtMs:oldStart, calendarSessionId:'physics-10', subjectId:'physics', taskTitle:'Synthetic physics',
  mode:'Stopwatch', phase:'focus', elapsedSeconds:632, secondsLeft:0, totalSeconds:0, running:true,
  completionModalOpen:false, cycleCount:1, miniVisible:false, lastCompletedMinutes:0,
};
const outgoing = { startedAtMs:oldStart, calendarSessionId:'physics-10', phase:'focus' as const, running:true };
const wire = { authority:'a9e4fbf9-272c-4b78-9273-dbf0cd17f693:0', id:'a9e4fbf9-272c-4b78-9273-dbf0cd17f693', outgoing, target:{id:event.id,...when,fingerprint:companionSwitchCalendarFingerprint(event)!} };
const request = readCompanionSwitchRequest(wire)!;
const inputs = {request, current, candidates:[event], activeSubjectIds:new Set(['math','physics']),
  now, localCompletedDay:'2028-02-29'};

test('A switch consumes a bound running PC timer and returns one complete proposed ledger change', () => {
  const proposed = planCompanionFocusSwitch(inputs);
  assert.ok(proposed);
  assert.equal(proposed.history?.durationMinutes,632/60);
  assert.equal(proposed.history?.calendarSessionId,'physics-10');
  assert.equal(proposed.history?.id,'pc-switch-'+wire.id);
  assert.equal(proposed.history?.qualityRating,0);
  assert.equal(proposed.xpDelta,60);
  assert.equal(proposed.timer.calendarSessionId,event.id);
  assert.equal(proposed.timer.secondsLeft,3420);
  assert.equal(proposed.timer.elapsedSeconds,0);
  assert.equal(proposed.timer.startedAtMs,now);
  assert.equal(planCompanionFocusSwitch({...inputs,current:proposed.timer,now:now+1}),undefined);
});

test('A bound paused timer is independent of phone estimates and preserves sub-minute time without XP', () => {
  const proposed = planCompanionFocusSwitch({...inputs,current:{...current,running:false,elapsedSeconds:39},
    request:{...request,outgoing:{...outgoing,running:false}}});
  assert.ok(proposed);
  assert.equal(proposed.history?.durationMinutes,39/60);
  assert.equal(proposed.xpDelta,0);
  assert.equal(proposed.timer.running,true);
});

test('Stale identity, ownership, phase, current event, completion dialog, and busy break reject', () => {
  for (const patch of [{startedAtMs:oldStart+1}, {calendarSessionId:'renamed'}, {mobileRunId:'phone-001'},
    {completionModalOpen:true},{running:false},{phase:'break' as const},{calendarSessionId:event.id}]) {
    assert.equal(planCompanionFocusSwitch({...inputs,current:{...current,...patch}}),undefined);
  }
  assert.equal(planCompanionFocusSwitch({...inputs,current:{...current,phase:'break'},
    request:{...request,outgoing:{...outgoing,phase:'break'}}}),undefined);
});

test('Move, resize, completion, duplicates, retired subjects and future/ended windows never switch', () => {
  for (const candidates of [[{...event,startHour:14.25}], [{...event,durationHours:0.5}],
    [{...event, title:'Renamed maths'}], [{...event, subjectId:'physics'}], [{...event, status:'completed' as const}], [{...event,blockType:'free' as const}], [{...event,countsTowardStudy:false}], [event,event], []]) {
    assert.equal(planCompanionFocusSwitch({...inputs,candidates}),undefined);
  }
  assert.equal(planCompanionFocusSwitch({...inputs,activeSubjectIds:new Set()}),undefined);
  assert.equal(planCompanionFocusSwitch({...inputs,now:when.startAtMs-1}),undefined);
  assert.equal(planCompanionFocusSwitch({...inputs,now:when.startAtMs+3600_000}),undefined);
});

test('The bridge payload has no caller-supplied elapsed duration and rejects malformed authority tokens', () => {
  assert.deepEqual(readCompanionSwitchRequest({...wire,currentElapsed:30_000}),request);
  for (const value of [null, {}, {...wire,id:'alias'}, {...wire,outgoing:{...wire.outgoing,startedAtMs:0}},
    {...wire,outgoing:{...wire.outgoing,calendarSessionId:'old\n'}},
    {...wire,target:{...wire.target,id:' A '}}, {...wire,target:{...wire.target,durationMinutes:0}},
    {...wire,target:{...wire.target,startAtMs:Infinity}}]) {
    assert.equal(readCompanionSwitchRequest(value),undefined);
  }
});
