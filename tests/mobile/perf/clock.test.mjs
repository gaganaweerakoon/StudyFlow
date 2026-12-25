import test from 'node:test';
import assert from 'node:assert/strict';
import { watchClock } from '../../../src/mobile/standalone/clock.ts';

test('UI clock stops on hide, catches up once, and aligns paused ticks with minutes', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 120000 });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const values = [];
  const active = watchClock(true, now => values.push(now));
  t.mock.timers.tick(1000);
  assert.deepEqual(values, [120000, 121000]);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(90000);
  assert.equal(values.length, 2);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(values.at(-1), 211000);
  window.dispatchEvent(new Event('pagehide'));
  t.mock.timers.tick(10000);
  assert.equal(values.length, 3);
  window.dispatchEvent(new Event('pageshow'));
  active();
  const paused = watchClock(false, now => values.push(now));
  const count = values.length;
  for (let i = 0; i < 60; i++) t.mock.timers.tick(1000);
  assert.deepEqual(values.slice(count), [240000]);
  paused();
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(60000);
  assert.equal(values.length, count + 1);
});

test('late timer delivery still paints on the next elapsed-second boundary', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 102750 });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const values = [];
  const stop = watchClock(true, now => values.push(now), 100000);
  t.mock.timers.tick(250);
  t.mock.timers.tick(1000);
  assert.deepEqual(values,[102750,103000,104000]);
  stop();
});
