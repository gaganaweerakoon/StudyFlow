import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileDesktopFocus, correctFocusEnd, needsFocusReview, parseEnd, resumeForReview } from '../../../src/utils/focusRecovery';
import { reconcileFocusTimer, stampRunningWallClock } from '../../../src/utils/focusTimerLogic';
import { buildFocusInterval } from '../../../src/domain/focusLifecycle';
import { dailyHistory } from '../../../src/study/history';
import { evaluateFocus } from '../../../src/achievements/deepFocus';
import { focusCredits } from '../../../src/utils/focusCredits';
import type { FocusTimerState } from '../../../src/domain/workspaceTypes';

const minute = 60000;
const start = Date.parse('2027-02-28T23:30Z');
const initial = stampRunningWallClock({
  mode:'Custom', running:true, elapsedSeconds:0, phase:'focus', totalSeconds:1800,
  secondsLeft:1800, subjectId:'math', taskTitle:'Study',
} as FocusTimerState,start);
const paused = stampRunningWallClock({...reconcileFocusTimer(initial,start+20*minute),running:false},start+20*minute);
const resumed = stampRunningWallClock({...paused,running:true}, start+40*minute);
const now = start+3000*minute;
const running = reconcileFocusTimer(resumed,now);

test('Review only long running local focus, with one acknowledgement per run',()=>{
  assert.ok(resumeForReview({timer:resumed,at:start+40*minute},now));
  assert.ok(needsFocusReview(running,now));
  assert.equal(needsFocusReview({...running, reviewedFocusRun:running.runId},now),false);
  for (const timer of [initial,paused,{...running,mode:'Pomodoro' as const},{...running,phase:'break' as const},
      {...running,mobileRunId:'other'},{...running,completionModalOpen:true}]) {
    assert.equal(needsFocusReview(timer,timer===initial ? start+minute : now),false);
  }
  const watch = reconcileDesktopFocus({...initial,mode:'Stopwatch'},now);
  assert.ok(needsFocusReview(watch,now));
  assert.equal(watch.elapsedSeconds,3000*60);
});

test('A replayed legacy checkpoint keeps its identity and short restarts still freeze',()=>{
  const clock = {at:start, timer:{...initial,runId:undefined}};
  assert.equal(resumeForReview(clock,start+minute),undefined);
  const restored = resumeForReview(clock,now)!;
  assert.ok(restored.runId);
  assert.equal(restored.runId,resumeForReview(structuredClone(clock),now+minute)?.runId);
  const continued = {...restored,reviewedFocusRun:restored.runId};
  assert.equal(needsFocusReview(resumeForReview({timer:continued,at:now},now+minute)!,now+minute),false);
});

test('Corrections before, during and after a pause use measured spans only',()=>{
  for(const [minutes,seconds] of [[10,600],[25,1200],[40,1200],[60,2400],[3000,2980*60]]){
    const result = correctFocusEnd(running,start+minutes*minute,now)!;
    assert.equal(result.elapsedSeconds,seconds);
    assert.equal(result.runId,running.runId);
    assert.ok(result.activeSpans!.every(span=>span.end<=start+minutes*minute));
  }
  for(const end of [NaN,start,start+500,now+1,parseEnd('2027-02-29T02:01'),parseEnd('')])
    assert.equal(correctFocusEnd(running,end,now),undefined);
  assert.equal(running.elapsedSeconds,2980*60);
});

test('One history ID splits correctly across midnight and multiple days',()=>{
  const corrected = correctFocusEnd(running,start+60*minute,now)!;
  const log = {id:running.runId!, subjectId:'math',taskTitle:'Study',mode:running.mode,source:'pc' as const,
    startedAtMs:start, endedAtMs:start+60*minute, qualityRating:0, durationMinutes:40,
    completedAt:'2027-03-01', interval:buildFocusInterval(corrected,2400,{zone:'UTC'})};
  assert.deepEqual(focusCredits(log).map(c=>c.seconds),[1200,1200]);
  const awards = evaluateFocus([log, structuredClone(log)], "UTC", now);
  assert.equal(awards.blocks.length,1);
  assert.equal(awards.blocks[0].seconds,2400);
  const long = {...log,interval:undefined,endedAtMs:now,durationMinutes:2980,measuredFocusSpans:running.activeSpans};
  // A long recovery can contribute to daily totals, never multiple medals.
  const replay = evaluateFocus([long, structuredClone(long)], 'UTC', now);
  assert.equal(replay.blocks.length, 0);
  assert.equal(replay.unsupported, 2);
  const days = dailyHistory([long,structuredClone(long)],'UTC');
  assert.deepEqual([...days.values()].map(day=>day.get(log.id)?.durationMinutes),[20,1430,1440,90]);
  assert.equal(focusCredits({...long,durationMinutes:1},'UTC').length,1);
});
