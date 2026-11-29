import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeLegacyFontRun } from './decode';

test('decodes embedded legacy fonts without changing text in other fonts or native Unicode', () => {
  assert.equal(decodeLegacyFontRun('mrudKql jHqyh', 'FPAYYJ+FMAbhaya x'), 'පරමාණුක ව්‍යුහය');
  assert.equal(decodeLegacyFontRun('ridhk úoHdj', 'FPAKYD+FMSamantha x'), 'රසායන විද්‍යාව');
  assert.equal(decodeLegacyFontRun('1\'0 tallh', 'FMAbabld Bold'), '1.0 ඒකකය');
  assert.equal(decodeLegacyFontRun('ridhksl .Kkh', 'FMEmanee x'), 'රසායනික ගණනය');
  assert.equal(decodeLegacyFontRun('mV and pH', 'Times New Roman'), 'mV and pH');
  assert.equal(decodeLegacyFontRun('රසායන විද්‍යාව', 'FMAbhaya'), 'රසායන විද්‍යාව');
});
