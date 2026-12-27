import assert from 'node:assert/strict';
import test from 'node:test';
import { FocusClock, chooseFocus, desktopFocus, focusMessage, onDesktop, onPhone, phoneFocus, type Command } from '../../src/companion/liveFocus';
import { change, elapsed, empty, finish, schema } from '../../src/mobile/standalone/model';
import type { FocusTimerState } from '../../src/domain/workspaceTypes';

const start: Command = {
  id: 'shared-test', title: 'Study', subject: '', task: '', mode: 'focus',
  version: 0, start: 1000, since: 1000, target: 1500000, spent: 0,
};
const idle = {} as FocusTimerState;

test('A delayed heartbeat uses the start anchor and does not add network latency on replay', () => {
  const pc = onDesktop(idle, start, 7000);
  assert.equal(pc.elapsedSeconds, 6);
  assert.deepEqual(desktopFocus(pc), start);
  const paused = focusMessage.parse(phoneFocus({...empty(), timer:change(start,'paused',8000)})).active!;
  const updated = onDesktop(pc, paused, 20000);
  assert.equal(updated.elapsedSeconds, 7);
  assert.equal(updated.running, false);
  assert.deepEqual(desktopFocus(updated), paused);
  const resumed = change(paused, 'focus', 24000);
  assert.equal(elapsed(resumed, 29000), 12000);
  assert.equal(onDesktop(updated, {...resumed,version:2}, 29000).elapsedSeconds, 12);
});

test('Later controls override stale versions and terminal IDs suppress both stale copies', () => {
  const paused:Command = {...start,mode:'paused',version:1,since:2000,spent:1000};
  const resumed:Command = {...paused,mode:'focus',version:2,since:4000};
  assert.equal(chooseFocus(resumed,paused,new Set()),resumed);
  assert.equal(chooseFocus(paused,resumed,new Set()),resumed);
  assert.equal(chooseFocus(resumed,paused,new Set([start.id])),null);
  const t={...empty(),timer:resumed};
  assert.equal(onPhone(t,{active:null,closed:['other']}),resumed);
  assert.equal(onPhone(t,{active:null,closed:[start.id]}),null);
  const saved=schema.parse({...t,...finish(t,start.id,7000,false)});
  assert.equal(saved.logs[0].ms,4000);
  assert.deepEqual(finish(saved,start.id,8000,false),{});
  assert.equal(onPhone(saved,{active:resumed,closed:[]}),null);
  assert.ok(phoneFocus(saved).closed.includes(start.id));
});

test('Simultaneous edits resolve consistently, and unrelated clocks are never added', () => {
  const other = {...start, id:'run-second',start:1100,since:1100};
  assert.equal(chooseFocus(start,other,new Set()),other);
  assert.equal(chooseFocus(start,other,new Set([other.id])),start);
  assert.equal(chooseFocus(start,{...start,mode:'paused'},new Set()),start);
  const later={...start,since:2000};
  assert.equal(chooseFocus(start,later,new Set()),later);
});

test('Stopwatch, break and paused sessions survive phone storage without accruing paused time', () => {
  const timer = {...start,target:0};
  const pc=onDesktop(idle,timer,5000);
  assert.equal(pc.mode,'Stopwatch');
  assert.deepEqual(desktopFocus(pc),timer);
  const rest=change(timer,'break',6000);
  const saved=schema.parse({...empty(),timer:rest});
  const reply=desktopFocus(onDesktop(pc,phoneFocus(saved).active,9000));
  assert.equal(onPhone(saved,{active:reply,closed:[]}),saved.timer);
  assert.equal(elapsed(saved.timer!,12000),5000);
});

test('Reject impossible timestamps and malformed remote commands before timer mutation', () => {
  for(const invalid of [{since:0},{version:-1},{target:-1},{id:''},{mode:'finish'},{spent:Infinity}]){
    assert.equal(focusMessage.safeParse({active:{...start,...invalid},closed:[]}).success,false);
  }
});

test('Use the quickest authenticated clock sample and ignore stalls and invalid samples', () => {
  const clock = new FocusClock();
  clock.observe(10000, 10020, 20, undefined);
  clock.observe(10000, 10020, 20, NaN);
  clock.observe(10000, 12020, 20, 12510);
  clock.observe(10000, 11500, 1500, 13250);
  clock.observe(10000, 10010, 10, 9999999);
  assert.equal(clock.offset, 0);
  clock.observe(10000, 10200, 200, 12590);
  clock.observe(20000, 20020, 20, 22510);
  clock.observe(30000, 30700, 700, 32200);
  assert.equal(clock.offset, 2500);
});

for (const skew of [-3000, 2500]) {
  test('Two-way timer controls and offline completion with phone clock skew ' + skew, () => {
    const pcStart = 100000;
    const cmd = { ...start, start: pcStart, since: pcStart };
    const local = { ...cmd, start: pcStart + skew, since: pcStart + skew };
    const incoming = phoneFocus({ ...empty(), timer: local }, [], -skew);
    assert.deepEqual(incoming.active, cmd);
    assert.equal(onDesktop(idle, incoming.active, pcStart + 10000).elapsedSeconds, 10);
    const mobile = onPhone(empty(), {active: cmd, closed: []}, -skew)!;
    assert.equal(elapsed(mobile, pcStart + 10000 + skew), 10000);
    const reopened = schema.parse({ ...empty(), timer: mobile });
    assert.deepEqual(phoneFocus(reopened, [], -skew + 20).active, cmd);
    assert.equal(onPhone(reopened, incoming, -skew + 20), reopened.timer);
    const paused = change(mobile, 'paused', pcStart + skew + 4200);
    const pause = phoneFocus({...empty(),timer:paused}, [], -skew).active!;
    assert.equal(pause.since, pcStart + 4200);
    assert.equal(pause.spent, 4200);
    const resumed = {...pause, mode:'focus' as const, since:pcStart+6500, version:2};
    const timer = onPhone({...empty(),timer:paused}, {active:resumed,closed:[]}, -skew)!;
    const log = finish({...empty(),timer}, cmd.id, pcStart+skew+10000, false).logs![0];
    assert.equal(log.ms,7700);
    assert.equal(log.sync?.startedAtMs,pcStart);
    assert.equal(log.sync?.endedAtMs,pcStart+10000);
  });
}

test('An Android resume keeps fractional progress through Windows whole-second storage', () => {
  const timer = {...start, since:11000, spent:2750, version:2};
  const wire = phoneFocus({...empty(),timer}).active!;
  const desktop = onDesktop(idle,wire,11300);
  assert.equal(desktop.elapsedSeconds,3);
  assert.equal(elapsed(timer,11300),3050);
  assert.deepEqual(desktopFocus(desktop),wire);
  assert.equal(elapsed(wire,11300),3050);
});

test('Break durations, alarm deadlines and frozen focus survive pause, resume, reload and expiry',async()=>{
  const {phoneAlerts}=await import('../../src/mobile/standalone/reminders');
  const {breakLeft}=await import('../../src/mobile/standalone/model');
  const data={...empty(),breakMinutes:5};
  const rest=change(start,'break',11000,7);
  const pc=onDesktop(idle,phoneFocus({...data,timer:rest}).active,13600);
  assert.equal(pc.phase,'break');
  assert.equal(pc.secondsLeft,418);
  assert.deepEqual(pc.pausedFocus,{mode:'Countdown',totalSeconds:1500,secondsLeft:1490,elapsedSeconds:10});
  const phone=onPhone(data,{active:desktopFocus(pc),closed:[]},-2500)!;
  assert.equal(breakLeft(phone,5,16100),417400);
  assert.equal(phoneAlerts({...data,timer:phone},16100)[0].time,433500);
  const paused=change(phone,'break',18500);
  const saved=schema.parse({...data,timer:paused});
  assert.equal(breakLeft(saved.timer!,5,70000),415000);
  assert.deepEqual(phoneAlerts(saved,70000),[]);
  const frozen=onDesktop(pc,phoneFocus(saved).active,70000);
  assert.equal(frozen.running,false);
  assert.equal(frozen.secondsLeft,415);
  const resumed=change(paused,'break',72500);
  const command=phoneFocus({...data,timer:resumed}).active!;
  assert.equal(onDesktop(frozen,command,75000).secondsLeft,410);
  const expired=onDesktop(frozen,command,490000);
  assert.equal(expired.phase,'focus');
  assert.equal(expired.running,false);
  assert.equal(expired.elapsedSeconds,10);
  assert.equal(expired.totalSeconds,1500);
  assert.equal(chooseFocus(desktopFocus(expired),command,new Set())?.mode,'paused');
  assert.equal(focusMessage.safeParse({active:{...rest,rest:{total:60,remaining:61,paused:false}},closed:[]}).success,false);
});

test('Windows paused at 04:55 stays frozen on Android, then resumes and ends on the same study run', async () => {
  const { takeFocusBreakState, reconcileFocusTimer, stampRunningWallClock, endFocusBreakState } =
    await import('../../.studyflow-preview/src/utils/focusTimerLogic');
  const { breakLeft } = await import('../../src/mobile/standalone/model');
  const pc = { ...onDesktop(idle, start, 11000), mode: 'Custom' as const };
  const rest = { ...takeFocusBreakState(pc, 5, 11000), liveVersion: 1 };
  const started = onPhone(empty(), { active: desktopFocus(rest), closed: [] }, -2500)!;
  assert.equal(breakLeft(started, 15, 18500), 295000);
  const paused = stampRunningWallClock({ ...reconcileFocusTimer(rest, 16000), running: false, liveVersion: 2 }, 16000);
  const frozen = onPhone({ ...empty(), timer: started }, { active: desktopFocus(paused), closed: [] }, -2500)!;
  assert.deepEqual(frozen.rest, { total: 300, remaining: 295, paused: true });
  assert.equal(breakLeft(frozen, 15, 500000), 295000);
  assert.equal(elapsed(frozen, 500000), 10000);
  const reopened = schema.parse(JSON.parse(JSON.stringify({ ...empty(), timer: frozen })));
  assert.deepEqual(phoneFocus(reopened).active, desktopFocus(paused));
  const resumed = change(frozen, 'break', 502500, 15);
  const resumedPc = onDesktop(paused, phoneFocus({ ...reopened, timer: resumed }).active, 502000);
  assert.equal(resumedPc.secondsLeft, 293);
  assert.equal(resumedPc.pausedFocus?.mode, 'Custom');
  const ended = { ...endFocusBreakState(resumedPc), liveVersion: 4 };
  const done = onPhone({ ...reopened, timer: resumed }, { active: desktopFocus(ended), closed: [] }, -2500)!;
  assert.equal(done.mode, 'paused');
  assert.equal(done.rest, undefined);
  assert.equal(done.id, start.id);
  assert.equal(done.target, start.target);
  assert.equal(elapsed(done, 900000), 10000);
});

test('a legacy Windows echo cannot cancel or restart a phone break, but a newer control still wins', () => {
  const rest = change(start, 'break', 11000, 7);
  const paused = change(rest, 'break', 16000);
  for (const timer of [rest, paused]) {
    const data = { ...empty(), timer };
    const { rest: omitted, ...echo } = phoneFocus(data).active!;
    assert.equal(onPhone(data, { active: echo, closed: [] }), timer);
    const oldPc = { ...echo, mode: 'paused' as const };
    assert.equal(onPhone(data, { active: oldPc, closed: [] }), timer);
    const ended = { ...oldPc, version: oldPc.version + 1 };
    assert.equal(onPhone(data, { active: ended, closed: [] })?.mode, 'paused');
  }
});

test('a pause at the deadline ends the break and invalid snapshots cannot freeze focus', () => {
  const ended = change(change(start, 'break', 11000, 1), 'break', 71000);
  assert.equal(ended.mode, 'paused');
  assert.equal(ended.rest, undefined);
  assert.equal(ended.spent, 10000);
  for (const timer of [
    { ...start, rest: { total: 60, remaining: 60, paused: true } },
    { ...start, mode: 'break', rest: { total: 60, remaining: 0, paused: true } },
  ]) {
    assert.equal(schema.safeParse({ ...empty(), timer }).success, false);
    assert.equal(focusMessage.safeParse({ active: timer, closed: [] }).success, false);
  }
});
