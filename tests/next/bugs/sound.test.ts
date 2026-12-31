import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSoundPreferences, focusCue, playSessionStartChime, soundAllowed, stopMutedAudio } from '../../../src/utils/soundAlert';
import type { FocusTimerState } from '../../../src/domain/workspaceTypes';

test('Overnight quiet hours use the calendar zone, including exact boundaries',()=>{
  const settings = {calendarZone:'Asia/Colombo',quietHours:{enabled:true,start:'22:00',end:'07:00'}};
  for (const [at,allowed] of [['16:29',true],['16:30',false],['01:29',false],['01:30',true]] as const)
    assert.equal(soundAllowed(settings,Date.parse('2027-01-01T'+at+'Z')),allowed);
  assert.equal(soundAllowed({soundAlerts:false}),false);
});

test('Automatic rounds alert once and distinguish break expiry from skipping',()=>{
  const study = {mode:'Pomodoro',running:true,phase:'focus',totalSeconds:300,elapsedSeconds:299,secondsLeft:1} as FocusTimerState;
  const done = {...study,running:false,completionModalOpen:true,elapsedSeconds:300,secondsLeft:0};
  const rest = {...study,phase:'break' as const,phaseStartedAtMs:1000,phaseBaseSecondsLeft:60};
  const idle = {...study,running:false,elapsedSeconds:0,secondsLeft:300};
  assert.equal(focusCue(study,done,1000),'study');
  assert.equal(focusCue(done,rest,1000),undefined);
  assert.equal(focusCue(done,idle,1000),undefined);
  assert.equal(focusCue(rest,idle,2000),'notify');
  assert.equal(focusCue(rest,idle,61000),'break');
  assert.equal(focusCue(idle,{...idle},61000),undefined);
});

test('Disabled, ended, rejected, timed out and unmounted audio releases sources',async t=>{
  const players: Player[] = [];
  let mute = true, blocked = false;
  let timeout: () => void;
  class Player {
    onended?: () => void;
    released = false;
    constructor(readonly src:string) { players.push(this); }
    play(){return blocked ? Promise.reject(new Error('Blocked')) : Promise.resolve();}
    pause(){}
    removeAttribute(key:string){ assert.equal(key,'src'); }
    load(){ this.released = true; }
  }
  Object.assign(globalThis,{Audio:Player, window:{
    setTimeout:(cb:()=>void)=>{timeout=cb;return 1;}, clearTimeout:()=>{},
  }});
  const cleanup = bindSoundPreferences(()=>({soundAlerts:!mute}));
  t.after(()=>{cleanup();Reflect.deleteProperty(globalThis,'Audio');Reflect.deleteProperty(globalThis,'window');});
  playSessionStartChime('study');
  assert.equal(players.length,0);
  mute=false;
  playSessionStartChime('study');
  playSessionStartChime();
  playSessionStartChime('study');
  assert.equal(players.length,1);
  players[0].onended!();
  assert.ok(players[0].released);
  blocked=true;
  playSessionStartChime('break');
  await Promise.resolve();
  assert.ok(players[1].released);
  blocked=false;
  playSessionStartChime();
  timeout!();
  assert.ok(players[2].released);
  playSessionStartChime('study');
  mute=true;
  stopMutedAudio();
  assert.ok(players[3].released);
  mute=false;
  playSessionStartChime('break');
  cleanup();
  assert.ok(players[4].released);
});
