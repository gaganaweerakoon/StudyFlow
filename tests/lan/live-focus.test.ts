import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseFocus, desktopFocus, focusMessage, onDesktop, onPhone, phoneFocus, type Command } from '../../src/companion/liveFocus';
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
