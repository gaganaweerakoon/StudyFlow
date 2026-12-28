import type { QuizQuestion } from '../../../types/studyflow';
import { isExactObjectiveAnswer } from '../../../utils/objectiveQuiz';
import type { Selection } from '../contracts';
import { evaluate, solve, type Problem, type Quantity, type Rates } from './index';

export type RateSource = { ref: Selection['documents'][number]; text: string };
export type ReadRate = () => RateSource | undefined;
type Input = { submission?: Rates; key?: Rates; fresh?: boolean; assisted?: boolean };
const quantity = (value: string, unit: string): Quantity => ({ value, unit, confirmed: true });

// Only this exact lab template has a verified rubric. Reject a second problem,
// extra assumptions, missing glyphs or instructions instead of guessing a reading.
export function rateProblem(source: RateSource, fresh = false): Problem | undefined {
  const { ref, text } = source;
  if (ref.origin !== 'pin' || !ref.revision.trim() || !ref.extraction.trim() || text.length > 1000 ||
      ref.start < 0 || ref.end - ref.start !== new TextEncoder().encode(text).length) return;
  const match = /^(?:2A\s*→\s*3B at fixed volume|[Aa]t fixed volume, 2A\s*→\s*3B)[.,]\s*(?:[Cc]oncentration of A|\[A\]) falls from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) mol\/L in (\d+(?:\.\d+)?) s\.?$/.exec(text.trim());
  if (!match) return;
  const make = (start: string, end: string, seconds: string): Problem => ({
    equation: '2A → 3B', equationConfirmed: true, fixedVolume: true,
    initial: quantity(start, 'mol/L'), final: quantity(end, 'mol/L'), elapsed: quantity(seconds, 's'),
  });
  const original = make(match[1], match[2], match[3]);
  const result = solve(original);
  if (result.status !== 'checked' || result.value.disappearance.numerator === '0') return;
  if (!fresh) return original;
  // A generated exercise, never attributed to the source as a quotation.
  return result.value.disappearance.numerator === '1' && result.value.disappearance.denominator === '10'
    ? make('0.80', '0.20', '4') : make('0.90', '0.30', '6');
}

// Long division avoids changing exact answers into floating-point approximations.
function display(rate: { numerator: string; denominator: string }) {
  const n = BigInt(rate.numerator), d = BigInt(rate.denominator);
  let remainder = n % d;
  let decimal = '';
  while (remainder && decimal.length < 12) {
    remainder *= 10n;
    decimal += String(remainder / d);
    remainder %= d;
  }
  if (remainder) return String(n) + '/' + String(d);
  return String(n / d) + (decimal ? '.' + decimal : '');
}

// A supplied normalized key must never make the learner's first answer a key.
export function rateKey(problem: Problem, value: string, confirmed: boolean): Rates | undefined {
  const reference = solve(problem);
  if (reference.status !== 'checked') return;
  return {
    disappearance: quantity(display(reference.value.disappearance), 'mol/L/s'),
    normalized: { value, unit: 'mol/L/s', confirmed },
  };
}

export function teachRate(read: ReadRate, mode: 'hint' | 'worked' | 'check', input: Input = {}) {
  const source = read();
  const problem = source && rateProblem(source, input.fresh);
  const hold = (text: string) => ({ kind: 'hold', cause: 'unavailable', recordable: false, text, score: null } as const);
  if (!source || !problem) return hold('Pin one readable fixed-volume 2A → 3B problem and confirm the quantities.');
  const ref = source.ref;
  if (mode === 'hint') return { kind: 'hint', ref, recordable: false, assisted: true,
    text: 'What does the coefficient of A tell you about the relationship between its disappearance rate and the reaction rate?' } as const;
  if (mode === 'worked') {
    const solved = solve(problem);
    if (solved.status !== 'checked') return hold('Confirm the reaction and measurements.');
    const loss = display(solved.value.disappearance);
    const normalized = display(solved.value.normalized);
    return { kind: 'worked', ref, recordable: false, assisted: true,
      text: 'A disappearance rate = (' + problem.initial.value + ' − ' + problem.final.value + ') / ' +
        problem.elapsed.value + ' = ' + loss + ' mol/L/s. The reaction rate = (' + loss + ') / 2 = ' +
        normalized + ' mol/L/s.' } as const;
  }
  if (mode !== 'check' || !input.submission) return hold('Submit both rates with confirmed units.');
  // A key conflict must not mask an invalid or unconfirmed learner token.
  const checked = evaluate(problem, input.submission);
  const result = checked.status === 'checked' && input.key
    ? evaluate(problem, input.submission, input.key) : checked;
  if (!('disappearance' in result) || !result.disappearance || !result.normalized)
    return hold('Check the measurements before submitting.');
  const { submission, disappearance, normalized, score } = result;
  const details = { ref, submission, disappearance, normalized, score, assisted: !!input.assisted };
  if (disappearance.status === 'hold' || normalized.status === 'hold') {
    const held = disappearance.status === 'hold' ? disappearance : normalized;
    const conflict = held.status === 'hold' && held.reason === 'key-conflict';
    const recordable = checked.status === 'checked' && disappearance.status === 'checked' &&
      normalized.status === 'hold' && normalized.reason === 'key-conflict';
    return { ...details, kind: 'hold', cause: 'criterion', recordable, score: null, text: conflict
      ? 'The key conflicts with the checked rate. Disappearance measures A lost per second. Reaction rate also accounts for the coefficient. Review the key.'
      : 'Confirm the sign, exponent, value and a rate unit for the held step.' } as const;
  }
  const first = !disappearance.value ? 'disappearance' : !normalized.value ? 'normalized' : null;
  const text = first === 'disappearance' ? 'Check the first step. Subtract the final concentration from the initial one, then divide by elapsed time.'
    : first === 'normalized' ? 'Your disappearance rate is correct. Recheck how the coefficient of A affects the reaction rate.'
    : 'Both rates are correct.';
  return { ...details, kind: 'checked', recordable: true, first, text } as const;
}

// The exact-v1 comparator returns false for unsupported questions as well as
// misses. Establish that both the key and the response are valid options first.
export function checkObjective(question: QuizQuestion, submission: string, disputed = false) {
  const hold = { kind: 'hold', submission, text: 'Ungraded. Review the question and key.' } as const;
  if (disputed || !['mcq', 'multi'].includes(question.type) || !Array.isArray(question.options) ||
      typeof question.correctAnswer !== 'string' || typeof submission !== 'string' ||
      !isExactObjectiveAnswer(question, question.correctAnswer) ||
      !isExactObjectiveAnswer({ ...question, correctAnswer: submission }, submission)) return hold;
  return { kind: 'checked', submission, correct: isExactObjectiveAnswer(question, submission) } as const;
}
