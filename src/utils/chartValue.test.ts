import test from 'node:test';
import assert from 'node:assert/strict';
import { formatChartValue } from './chartValue';

test('chart labels keep whole numbers short and round fractional study time once', () => {
  assert.equal(formatChartValue(1.4730555555555556), '1.47');
  assert.equal(formatChartValue(11), '11');
  assert.equal(formatChartValue(0.1 + 0.2), '0.3');
  assert.equal(formatChartValue(1 / 60), '0.02');
  assert.equal(formatChartValue(0), '0');
  assert.equal(formatChartValue([1.125, 4]), '1.13 – 4');
  assert.equal(formatChartValue(undefined), '—');
  assert.equal(formatChartValue(NaN), '—');
});
