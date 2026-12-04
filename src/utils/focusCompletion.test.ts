import test from 'node:test';
import assert from 'node:assert/strict';
import type { FocusTimerState } from '../context/AppContext';
import {
  advanceFocusTimerState, formatFocusElapsedSeconds, MAX_FOCUS_SECONDS,
  pendingFocusElapsedSeconds, prepareFocusCompletion, restoreFocusCompletion, settleFocusTimerDispatch, takeFocusBreakState,
} from './focusTimerLogic';

const timer = (patch: Partial<FocusTimerState> = {}): FocusTimerState => ({
  mode:'Pomodoro',phase:'focus',running:false,secondsLeft:1500,totalSeconds:1500,
  elapsedSeconds:0,subjectId:'subject-A',taskTitle:'Synthetic exact focus',calendarSessionId:'calendar-A',
  cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:25,
  startedAtMs:1771000000000,...patch,
});

test('all modes credit exact measured seconds and preserve identity, including short and overtime', () => {
  for (const mode of ['Pomodoro','Countdown','Stopwatch','Custom'] as const) {
    for (const seconds of [1,10,29,59,60,69,1500,1700]) {
      const state = timer({mode,running:true,elapsedSeconds:seconds,secondsLeft:0});
      const ready = prepareFocusCompletion(state);
      assert.notEqual(ready,state);
      assert.equal(pendingFocusElapsedSeconds(ready),seconds);
      assert.equal(ready.lastCompletedMinutes,seconds/60);
      assert.equal(ready.running,false);
      assert.equal(ready.subjectId,state.subjectId);
      assert.equal(ready.taskTitle,state.taskTitle);
      assert.equal(ready.calendarSessionId,state.calendarSessionId);
      assert.equal(ready.startedAtMs,state.startedAtMs);
      assert.equal(ready.mode,mode);
      assert.equal(prepareFocusCompletion(ready),ready);
    }
  }
});

test('zero and invalid elapsed seconds do not open rating even with nonzero planned or countdown differences', () => {
  for (const elapsedSeconds of [0,-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    for (const mode of ['Stopwatch','Countdown','Pomodoro'] as const) {
      const original = timer({mode,elapsedSeconds,secondsLeft:1000});
      assert.equal(prepareFocusCompletion(original),original);
      assert.equal(pendingFocusElapsedSeconds(original),undefined);
    }
  }
});

test('break completion reads only the suspended run and never a standalone break or paused wall time', () => {
  const original=timer({mode:'Custom',elapsedSeconds:16,secondsLeft:1484,running:true});
  const midBreak=advanceFocusTimerState(takeFocusBreakState(original),70);
  const interrupted=prepareFocusCompletion({...midBreak,elapsedSeconds:750});
  assert.equal(interrupted.elapsedSeconds,16);
  assert.equal(interrupted.totalSeconds,1500);
  assert.equal(interrupted.secondsLeft,1484);
  assert.equal(interrupted.mode,'Custom');
  assert.equal(interrupted.phase,'focus');
  assert.equal(interrupted.pausedFocus,undefined);
  assert.equal(pendingFocusElapsedSeconds(interrupted),16);
  const lonely=timer({phase:'break',elapsedSeconds:60,secondsLeft:10,totalSeconds:300});
  assert.equal(prepareFocusCompletion(lonely),lonely);
  const empty=takeFocusBreakState(timer({running:true,elapsedSeconds:0}));
  assert.equal(prepareFocusCompletion(empty),empty);
});

test('legacy pending display reads retained seconds, never phantom duration; Stopwatch cap also creates measured review', () => {
  const old=timer({completionModalOpen:true,elapsedSeconds:0,lastCompletedMinutes:25});
  const corrected=restoreFocusCompletion(old);
  assert.equal(corrected.completionModalOpen,false);
  assert.equal(corrected.lastCompletedMinutes,0);
  assert.equal(pendingFocusElapsedSeconds(corrected),undefined);
  const actual=restoreFocusCompletion({...old,elapsedSeconds:10});
  assert.equal(actual.lastCompletedMinutes,10/60);
  assert.equal(pendingFocusElapsedSeconds(actual),10);
  assert.equal(pendingFocusElapsedSeconds({...actual,phase:'break'}),undefined);
  assert.equal(pendingFocusElapsedSeconds({...actual,running:true}),undefined);
  const cap=advanceFocusTimerState(timer({mode:'Stopwatch',running:true,elapsedSeconds:MAX_FOCUS_SECONDS-1}),2);
  assert.equal(pendingFocusElapsedSeconds(cap),MAX_FOCUS_SECONDS);
  assert.equal(cap.running,false);
});

test('compact duration displays actual seconds and never rounds short sessions up to a minute', () => {
  assert.deepEqual([0,1,10,59,60,69,1500,3601,3660,3661].map(formatFocusElapsedSeconds),
    ['0s','1s','10s','59s','1m','1m 9s','25m','1h 1s','1h 1m','1h 1m 1s']);
});


test('timer dispatch frontier never acknowledges later urgent work over a pending earlier timer intent', () => {
  const initial = {through:0,ahead:[]};
  const gap = settleFocusTimerDispatch(initial,3);
  assert.deepEqual(gap,{through:0,ahead:[3]});
  assert.deepEqual(settleFocusTimerDispatch(gap,1),{through:1,ahead:[3]});
  const noEarlierGaps = settleFocusTimerDispatch(settleFocusTimerDispatch(gap,1),2);
  assert.deepEqual(noEarlierGaps,{through:3,ahead:[]});
  assert.equal(settleFocusTimerDispatch(noEarlierGaps,2),noEarlierGaps);
  assert.deepEqual(settleFocusTimerDispatch(noEarlierGaps,4),{through:4,ahead:[]});
});
