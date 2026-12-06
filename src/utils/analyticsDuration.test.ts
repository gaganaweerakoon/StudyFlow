import test from 'node:test';
import assert from 'node:assert/strict';
import { durationDisplayMs, formatAnalyticsDuration, formatCompletionPercent } from './analyticsDuration';

function logged(...seconds: number[]) {
  return formatAnalyticsDuration(seconds.reduce((sum, seconds) => sum + durationDisplayMs(seconds / 60), 0));
}

test('rounds once across sessions, even at a binary floating-point tie', () => {
  assert.equal(logged(3689), '1h 1m');
  assert.equal(logged(3690), '1h 2m');
  assert.equal(logged(3691), '1h 2m');
  assert.equal(logged(246, 973, 2471), '1h 2m');
  assert.equal(logged(2471, 973, 246), '1h 2m');
  assert.equal(logged(15, 15), '1m');
  assert.equal(logged(300, 3900), '1h 10m');
});

test('formats short, empty and carried totals without decimal hours', () => {
  assert.equal(logged(), '0m');
  assert.equal(logged(29), '<1m');
  assert.equal(logged(45), '1m');
  assert.equal(logged(300), '5m');
  assert.equal(logged(3900), '1h 5m');
  assert.equal(logged(119 * 60 + 31), '2h');
  assert.equal(logged(3 * 3600 + 60), '3h 1m');
  for (const invalid of [undefined, null, '5', -1, NaN, Infinity]) {
    assert.equal(durationDisplayMs(invalid), 0);
  }
});

test('completion precision is bounded without capping over-plan time', () => {
  assert.equal(formatCompletionPercent(2, 3), '66.7%');
  assert.equal(formatCompletionPercent(5, 4), '125.0%');
  assert.equal(formatCompletionPercent(0, 5), '0.0%');
  assert.equal(formatCompletionPercent(1, 0), '—');
  assert.equal(formatCompletionPercent(NaN, 1), '—');
});
