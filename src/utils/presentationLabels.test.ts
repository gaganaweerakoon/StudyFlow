import test from 'node:test';
import assert from 'node:assert/strict';
import type { FocusTimerState } from '../context/AppContext';
import { examWeekdays, focusAction } from './presentationLabels';
import { describeTimezone } from './timezones';
import { layoutCalendarDay } from './calendarLayout';
import type { StudySession } from '../types/studyflow';

test('Colombo label leaves 15:15 calendar geometry and identity intact', () => {
  const date = '2026-12-17';
  const block = Object.freeze({id:'block-1',date,startHour:15.25,durationHours:1.5}) as StudySession;
  const before = layoutCalendarDay([block], date);
  const now = new Date('2026-12-17T05:18Z');
  assert.equal(describeTimezone('Asia/Colombo', now).offsetLabel, 'UTC+05:30');
  assert.equal(describeTimezone('America/New_York', now).offsetLabel, 'UTC-05:00');
  assert.deepEqual(layoutCalendarDay([block], date), before);
  assert.deepEqual([before[0].session.id,before[0].session.date,before[0].from,before[0].to],['block-1',date,15.25,16.75]);
});

test('all seven rolling exam starts match all four rows across year end', () => {
  for (let i=0;i<7;i++) {
    const start = new Date(2026,11,26+i);
    const headings = examWeekdays(start,'en-US');
    for (let j=0;j<28;j++) {
      const day = new Date(2026,11,26+i+j);
      assert.equal(headings[j%7].short,['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][day.getDay()]);
    }
  }
});

test('labels distinguish idle, zero-second pause, running, break and review', () => {
  const t = {phase:'focus',mode:'Stopwatch',running:false,elapsedSeconds:0} as FocusTimerState;
  assert.equal(focusAction(t).palette,'Start Stopwatch Focus');
  assert.equal(focusAction({...t,startedAtMs:1}).quick,'Resume quick focus timer');
  assert.equal(focusAction({...t,running:true}).palette,'Open active Stopwatch Focus');
  assert.equal(focusAction({...t,phase:'break',startedAtMs:1}).palette,'Resume Break');
  assert.equal(focusAction({...t,completionModalOpen:true}).palette,'Review Focus Session');
});
