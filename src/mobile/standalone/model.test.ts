import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, defaults, empty, freshTask, repeat, change, elapsed, finish, schema, initial, type Timer } from './model';
import { restore } from './storage';
test('Calendar recurrence follows local dates across month and year boundaries', () => {
  const items = repeat(freshTask('Read', '2026-12-26'), 3, 7);
  assert.deepEqual(
    items.map((t) => t.date),
    ['2026-12-26', '2027-01-02', '2027-01-09'],
  );
  assert.equal(new Set(items.map((t) => t.id)).size, 3);
  assert.equal(new Set(items.map((t) => t.series)).size, 1);
});
test('Wall clock recovery excludes pauses and breaks, commits completion once', () => {
  const task = freshTask('Study');
  const timer: Timer = {
    id: 'a',
    task: task.id,
    title: task.title,
    subject: '',
    start: 500,
    since: 500,
    spent: 0,
    target: 60000,
    mode: 'focus',
  };
  const paused = change(timer, 'paused', 2000);
  const rest = change(paused, 'break', 6000);
  assert.equal(elapsed(rest, 8000), 1500);
  const resumed = change(rest, 'focus', 9000);
  const cold = schema.parse(JSON.parse(JSON.stringify({ ...empty(), timer: resumed, tasks: [task] })));
  const saved = { ...cold, ...finish(cold, 'a', 79500, true) };
  assert.equal(saved.logs[0].ms, 72000);
  assert.equal(saved.tasks[0].done, true);
  assert.deepEqual(finish(saved, 'a', 80000, true), {});
  assert.equal(saved.timer, null);
  assert.throws(() => restore(JSON.stringify({ ...saved, timer: resumed })));
  assert.throws(() => restore(JSON.stringify({ ...saved, tasks: [task, task] })));
  assert.throws(() => restore(JSON.stringify({ ...saved, version: 42 })));
});
test('First open copies phone plan and standalone history, leaves other stores alone', () => {
  const read: string[] = [];
  const row = {
    id: 'prior',
    label: 'Essay',
    date: '2026-02-01',
    time: '12:30',
    minutes: 20,
    done: false,
  };
  const log = {
    id: 'phone-' + crypto.randomUUID(),
    title: 'Essay',
    subjectId: '',
    subjectName: '',
    state: 'completed',
    startedAt: 1000,
    endedAt: 61000,
    elapsedSeconds: 60,
    totalSeconds: 60,
    remainingSeconds: 0,
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => {
        read.push(key);
        if (key === 'studyflow.phone.plan.v1') return JSON.stringify([row]);
        if (key === 'studyflow.phone.unsyncedFocus:v2:standalone') return JSON.stringify([log]);
        return null;
      },
    },
  });
  try {
    const data = initial();
    assert.equal(data.tasks[0].title, 'Essay');
    assert.equal(data.logs[0].ms, 60000);
    assert.ok(
      read.every(
        (k) =>
          k.endsWith(':standalone') ||
          k === 'studyflow.phone.plan.v1' ||
          k === 'studyflow.phone.appearance',
      ),
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('a damaged optional legacy theme cannot block migration of the unchanged phone plan', () => {
  const old = { id: 'plan', label: 'Physics', date: '2026-12-21', time: '09:00', minutes: 30, done: false };
  const cache = new Map([
    ['studyflow.phone.appearance', '{'],
    ['studyflow.phone.plan.v1', JSON.stringify([old])],
  ]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => cache.get(key) ?? null },
  });
  try {
    const workspace = initial();
    assert.equal(workspace.theme, 'light');
    assert.equal(workspace.tasks[0].id, old.id);
    assert.equal(cache.get('studyflow.phone.appearance'), '{');
    assert.deepEqual(JSON.parse(cache.get('studyflow.phone.plan.v1')!), [old]);
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

import {resetCounts,resetSelected} from './reset';
test('selective reset keeps scheduled tasks separate from Planner events and leaves the source intact',()=>{
  const timed={...freshTask('Keep reading'),time:'09:00'};
  const calendar=repeat({...timed,id:'event:test'},2,7);
  const workspace={...empty(),tasks:[timed,...calendar],pinnedBadge:'first'};
  assert.deepEqual(resetCounts(workspace),{'Study data':0,Subjects:0,Tasks:1,Calendar:2});
  assert.deepEqual(resetSelected(workspace,['Calendar']).tasks,[timed]);
  assert.deepEqual(resetSelected(workspace,['Tasks']).tasks,calendar);
  assert.equal(resetSelected(workspace,['Study data']).pinnedBadge,'');
  assert.equal(workspace.pinnedBadge,'first');
  assert.equal(workspace.tasks.length,3);
});

test('focus display adds hours for sessions of at least one hour', () => {
  assert.equal(clock(0), '00:00');
  assert.equal(clock(3599999), '59:59');
  assert.equal(clock(3600000), '01:00:00');
  assert.equal(clock(5400000), '01:30:00');
  assert.equal(clock(-62000), '+01:02');
  assert.equal(clock(36000000), '10:00:00');
  assert.equal(defaults.focusSaver,true);
  assert.equal(schema.parse({...empty(),preferences:{focusSaver:false}}).preferences?.focusSaver,false);
});

test('Recovery notification and screensaver settings survive backup imports without adding legacy settings', () => {
  const preferences = {...defaults,focusSaver:false,quiet:true,quietStart:'21:15',wakeTime:'06:45',
    wakeDays:31,lead:20,stretch:true,timerAlerts:false,live:true,snooze:10,awards:false};
  const restored=restore(JSON.stringify({...empty(),preferences}));
  assert.deepEqual(restored.preferences,preferences);
  assert.deepEqual(schema.parse(JSON.parse(JSON.stringify(restored))).preferences, preferences);
  assert.equal(defaults.wake, undefined);
});
