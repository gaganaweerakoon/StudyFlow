import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, solve } from './index.ts';
import { isExactObjectiveAnswer } from '../../../utils/objectiveQuiz.ts';

const q = (value, unit = 'mol/L/s', confirmed = true) => ({ value, unit, confirmed });
const problem = {
  equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
  initial: q('0.80', 'mol/L'), final: q('0.20', 'mol/L'), elapsed: q('4', 's'),
};
const pair = (a, b) => ({ disappearance: q(a), normalized: q(b) });
const correct = pair('0.15', '0.075');

test('reference is exact, serializable and independent of answers', () => {
  const reference = solve(problem);
  assert.deepEqual(reference.value, {
    disappearance: { numerator: '3', denominator: '20', unit: 'mol/L/s' },
    normalized: { numerator: '3', denominator: '40', unit: 'mol/L/s' },
  });
  for (const [answers, score] of [[correct, 2], [pair('0.15', '0.15'), 1],
    [pair('0', '0.075'), 1], [pair('0.095', '0.095'), 0]]) {
    const result = evaluate(problem, answers);
    assert.equal(result.rubric, 'reaction-rate-v1');
    assert.equal(result.score, score);
    assert.deepEqual(result.reference, reference.value);
    assert.deepEqual(JSON.parse(JSON.stringify(result)).submission, answers);
  }
});

test('convert all dimensions before comparing, including scientific notation', () => {
  const converted = { ...problem, initial: q('800', 'mmol/L'), final: q('2e2', 'mol/m³'),
    elapsed: q('4000', 'ms') };
  assert.deepEqual(solve(converted), solve(problem));
  assert.equal(evaluate(converted, { disappearance: q('9', 'mol/L/min'),
    normalized: q('75', 'mmol/L/s') }).score, 2);
  assert.equal(evaluate({ ...problem, elapsed: q('1', 'min') }, pair('1e-2', '5e-3')).score, 2);
});

test('ambiguous or invalid premises hold the whole exercise', () => {
  for (const patch of [
    { equationConfirmed: false }, { fixedVolume: false }, { equation: 'A → B' },
    { initial: q('8e-1', 'mol/L', false) }, { final: q('-1', 'mol/L') },
    { final: q('1', 'mol/L') }, { initial: q('0.8', 'mol/L/s') },
    ...['0', '-4', '4e?', 'NaN', '4e100', '9'.repeat(49)].map(value => ({ elapsed: q(value, 's') })),
    { elapsed: q('4', 'mol/L') },
  ]) {
    const result = evaluate({ ...problem, ...patch }, correct);
    assert.equal(result.status, 'hold');
    assert.equal(result.score, undefined);
  }
});

test('conflict holds only affected criterion and preserves submission through correction', () => {
  const answers = pair('0.15', '0.075');
  const result = evaluate(problem, answers, { normalized: q('0.095') });
  assert.equal(result.status, 'hold');
  assert.equal(result.score, null);
  assert.equal(result.disappearance.value, 1);
  assert.equal(result.normalized.reason, 'key-conflict');
  answers.normalized.value = '0.095';
  assert.deepEqual(result.submission, correct);
  assert.equal(evaluate(problem, result.submission, correct).score, 2);
  assert.equal(result.score, null);
});

test('unconfirmed exponent and wrong dimension do not silently lose credit', () => {
  for (const normalized of [q('75e-3', 'mol/L/s', false), q('0.075', 'mol/L'), q('7.5e?')]) {
    const result = evaluate(problem, { ...correct, normalized });
    assert.equal(result.disappearance.value, 1);
    assert.equal(result.normalized.status, 'hold');
    assert.equal(result.score, null);
  }
});

test('exact default, explicit half up, no tolerance or double rounding', () => {
  const rounded = pair('0.15', '0.08');
  assert.equal(evaluate(problem, rounded).score, 1);
  assert.equal(evaluate(problem, rounded, undefined, 2).score, 2);
  assert.equal(evaluate(problem, pair('0.150001', '0.079'), undefined, 2).score, 0);
  assert.equal(evaluate(problem, correct, undefined, -1).status, 'hold');
  const tiny = { ...problem, initial: q('0.800000000000000001', 'mol/L') };
  assert.equal(evaluate(tiny, correct).score, 0);
});

test('legacy exact-v1 selections remain distinct from numeric practice', () => {
  const question = Object.freeze({ type: 'mcq', options: ['0.150', '0.15'], correctAnswer: '0.15' });
  assert.equal(isExactObjectiveAnswer(question, '0.150'), false);
  assert.equal(evaluate(problem, pair('0.150', '0.075')).score, 2);
  assert.equal(isExactObjectiveAnswer(question, '0.15'), true);
});
