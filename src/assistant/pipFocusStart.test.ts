import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FocusTimerState } from '../context/AppContext';
import { advanceFocusTimerState } from '../utils/focusTimerLogic';
import { buildPipFocusStart, isIdleForPipFocus, matchesPipFocusStart, parsePipFocusSubjectTail, readPipFocusIntent,
  validatePipFocusAction, type PipFocusBinding, type PipFocusStart } from './pipFocusStart';

const idle:FocusTimerState = {
  mode:'Pomodoro',phase:'focus',secondsLeft:1500,totalSeconds:1500,elapsedSeconds:0,running:false,
  subjectId:'',taskTitle:'',cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:0,
};
const start:PipFocusStart={mode:'Countdown',minutes:25,subjectId:'physics',taskTitle:'Physics review'};
const subjects = [
  {id:'physics',name:'Physics',code:'PHY'},
  {id:'maths',name:'Maths',code:'MAT'},
];
function binding(intent = {mode:'Countdown' as const, minutes:25, titleText:'Physics review'}): PipFocusBinding {
  return {intent,baseline:idle,workspaceEpoch:0,timerEpoch:0,pomodoroMinutes:32,stillAuthorized:()=>true};
}

test('Focus authorization is an explicit current imperative rather than question, configuration, or quoted/history text', () => {
  for (const text of ['How do I start a timer?', 'Configure a Stopwatch but do not start it', '“Start a Stopwatch”',
    'I started a Stopwatch', 'Do not start a Stopwatch', 'Start a Stopwatch tomorrow', 'Start the focus session',
    'Start a Stopwatch?', 'Start a Countdown for one hour', 'Start a Countdown for twenty minutes',
    'Start a Stopwatch for half an hour', 'Start a Stopwatch for Physics tomorrow',
    'Start a Countdown for Physics at 6 pm', 'Start a Countdown for Physics at 10 pm', 'Start a Stopwatch for Physics at noon',
    'Start a Stopwatch for Physics next week', 'Start a Stopwatch for Physics Monday', 'Start a Stopwatch for Physics on Monday',
    'Start a Countdown for Physics before dinner', 'Start a Stopwatch for Physics 2028-01-04', 'Start a Countdown for 1 hour', 'Start a Countdown for 1.5 minutes',
    'Start a Stopwatch for 3 minutes','Start a 0-minute Countdown', 'Start a 999-minute Countdown',
    'Start a 25-minute Countdown for 30 minutes', 'Start a Countdown or Stopwatch',
    'Start a Countdown for Physics and reset', 'Start a Stopwatch for Physics in 10m',
    'Start a Stopwatch for Physics in an hour, please', 'Start a Stopwatch for Physics in the morning',
    'Start a Stopwatch for Physics — no', 'Start a Stopwatch for Physics review',
    'Start a Stopwatch for "Physics" tomorrow', 'Start a Stopwatch for "Physics" — no', 'Start a Stopwatch for Physics if I say go']) {
    assert.equal(readPipFocusIntent(text), undefined, text);
  }
  assert.deepEqual(readPipFocusIntent('Start a 25-minute Countdown focus timer for "Physics review".'),binding().intent);
  assert.deepEqual(readPipFocusIntent('Please start a Custom focus session for 35 minutes.'),{mode:'Custom',minutes:35});
  assert.deepEqual(readPipFocusIntent('Start a Stopwatch.'),{mode:'Stopwatch'});
  assert.deepEqual(readPipFocusIntent('Start a Stopwatch for “Physics tomorrow”'),{mode:'Stopwatch',titleText:'Physics tomorrow'});
  assert.deepEqual(readPipFocusIntent('Start a Countdown for 25 minutes'),{mode:'Countdown',minutes:25});
  assert.deepEqual(readPipFocusIntent('Start a 20-minute focus session'),{mode:'Custom',minutes:20});
  const declared=parsePipFocusSubjectTail('Start a Stopwatch for "Mechanics at noon" @Physics.','@Physics');
  assert.deepEqual(declared,{text:'Start a Stopwatch for "Mechanics at noon"',subjectDeclared:true});
  assert.deepEqual(readPipFocusIntent(declared.text),{mode:'Stopwatch',titleText:'Mechanics at noon'});
  assert.equal(parsePipFocusSubjectTail('Start a Stopwatch for "Use @Physics"','@Physics').subjectDeclared,false);
});

test('model proposals cannot change mode, requested duration, explicit subject or title or configure a stopped timer', () => {
  const valid = {action:'start_focus_session',taskTitle:'Physics review',subjectId:'PHY', mode:'Countdown',minutes:25};
  assert.deepEqual(validatePipFocusAction(valid,binding(),subjects),start);
  for (const values of [{subjectId:'MAT'}, {mode:'Custom'}, {minutes:24}, {minutes:undefined}, {minutes:25.5}, {taskTitle:'Other'},
    {autoStart:false}, {autoStart:'true'}, {unexpected:'ignore'}])
    assert.equal(validatePipFocusAction({...valid,...values},binding(),subjects),undefined,JSON.stringify(values));
  assert.equal(validatePipFocusAction({...valid,subjectId:'PHY'},
    {...binding(),explicitSubjectId:'maths'},subjects),undefined);
  assert.equal(validatePipFocusAction(valid,binding(),[{...subjects[0],archived:true},subjects[1]]),undefined);
  assert.equal(validatePipFocusAction(valid,binding(),[...subjects,{...subjects[0],id:'other-physics'}]),undefined);
});

test('Pomodoro uses configured minutes, Stopwatch counts up, timed starts count down without calendar changes', () => {
  const configured = {...binding(),intent:{mode:'Pomodoro' as const}};
  const request={action:'start_focus_session',taskTitle:'Focus',mode:'Pomodoro'};
  const pomodoro=validatePipFocusAction(request,configured,subjects);
  assert.equal(pomodoro?.minutes,32);
  assert.equal(validatePipFocusAction({...request,minutes:25},
    {...configured,intent:{mode:'Pomodoro',minutes:25}},subjects),undefined);
  assert.ok(pomodoro);
  const started=buildPipFocusStart(idle,pomodoro,32,123);
  assert.equal(started?.secondsLeft,1920);
  assert.equal(buildPipFocusStart(idle,pomodoro,25,123),undefined);
  const stopwatch={...start,mode:'Stopwatch' as const,minutes:undefined};
  const stopwatchStart=buildPipFocusStart(idle,stopwatch,32,123)!;
  assert.equal(stopwatchStart.secondsLeft,0);
  assert.equal(advanceFocusTimerState(stopwatchStart,4).elapsedSeconds,4);
  assert.equal(advanceFocusTimerState(stopwatchStart,4).secondsLeft,0);
  const timed = buildPipFocusStart({...idle,calendarSessionId:'idle-event'},start,32,123)!;
  assert.equal(timed.mode,'Countdown');
  assert.equal(timed.calendarSessionId,null);
  assert.equal(advanceFocusTimerState(timed,4).secondsLeft,1496);
  assert.ok(matchesPipFocusStart(advanceFocusTimerState(timed,4),start,123));
  assert.equal(matchesPipFocusStart(timed,start,124),false);
});

test('unstarted-only guard retains all engaged, exhausted, ticked, remote and unknown clocks', () => {
  for (const patch of [
    {running:true}, {startedAtMs:0,calendarSessionId:'event-zero-paused'}, {completionModalOpen:true},
    {phase:'break' as const}, {phase:'break' as const,pausedFocus:{mode:'Countdown' as const,elapsedSeconds:0,secondsLeft:1500,totalSeconds:1500}},
    {mobileRunId:'phone-timer'}, {elapsedSeconds:1}, {secondsLeft:1499}, {secondsLeft:0,totalSeconds:0},
    {secondsLeft:NaN,totalSeconds:NaN},
  ]) {
    const clock={...idle,...patch};
    assert.equal(isIdleForPipFocus(clock),false);
    assert.equal(buildPipFocusStart(clock,start,32,123),undefined);
  }
});
