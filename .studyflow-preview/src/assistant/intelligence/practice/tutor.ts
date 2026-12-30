import type { QuizQuestion } from '../../../types/studyflow';
import { isExactObjectiveAnswer } from '../../../utils/objectiveQuiz';
import type { Selection } from '../contracts';
import { evaluate, solve, type Problem, type Quantity, type Rates } from './index';

export type RateSource = { ref: Selection['documents'][number]; text: string };
export type ReadRate = () => RateSource | undefined;
type Input = { submission?: Rates; key?: Rates; fresh?: boolean; assisted?: boolean };
const quantity = (value: string, unit: string): Quantity => ({ value, unit, confirmed: true });

// Match complete textbook sentences. The numeric tokens are case-sensitive,
// including the species and unit symbols. Whitespace normalization is for
// parsing only. The citation always addresses the unmodified source bytes.
const disappearance = /^(?:[Tt]he )?(?:[Dd]isappearance rate of A|[Rr]ate of disappearance of A) is (?:the (?:decrease|fall) in (?:\[A\]|the concentration of A|its concentration)|its concentration decrease) (?:per unit time|divided by (?:the )?elapsed time)\.$/u;
const linkedReaction = /^[Tt]he reaction rate is half this disappearance rate\.$/u;
const reaction = /^(?:[Tt]he )?(?:resulting )?(?:[Nn]ormali[sz]ed )?[Rr]eaction rate is (?:(?:one )?half (?:the )?(?:disappearance rate of A|rate of disappearance of A)|the (?:disappearance rate of A|rate of disappearance of A) divided by (?:2|two|its stoichiometric coefficient))\.$/u;
const measurement = /^(?:[Tt]he )?(?:[Cc]oncentration of A|\[A\]) (?:falls|decreases) from (\d+(?:\.\d+)?)(?: mol\/L)? to (\d+(?:\.\d+)?) mol\/L in (\d+(?:\.\d+)?) s\.?$/u;

function measurements(text: string) {
  const passage = text.trim().replace(/\s+/gu, ' ');
  const equation = /^(?:(?:For )?2A *→ *3B at fixed volume|(?:[Aa]t fixed volume, (?:for )?|For a fixed volume and )2A *→ *3B)[.,] */u.exec(passage);
  if (!equation) return;
  let loss = false, rate = false, values: RegExpExecArray | null = null;
  for (const sentence of passage.slice(equation[0].length).split(/(?<=\.) /u)) {
    if (!loss && disappearance.test(sentence)) loss = true;
    // “This disappearance rate” needs the definition directly before it.
    else if (!rate && (reaction.test(sentence) || (loss && !values && linkedReaction.test(sentence)))) rate = true;
    else {
      if (values) return; // Reject a second problem or extra instructions.
      const example = loss && rate ? sentence.replace(/^In this example /u, '') : sentence;
      values = measurement.exec(example);
      if (!values) return;
    }
  }
  return values;
}

// Only this exact lab template has a verified rubric. Reject a second problem,
// extra assumptions, missing glyphs or instructions instead of guessing a reading.
export function rateProblem(source: RateSource, fresh = false): Problem | undefined {
  const { ref, text } = source;
  if (ref.origin !== 'pin' || !ref.revision.trim() || !ref.extraction.trim() || text.length > 1000 ||
      ref.start < 0 || ref.end - ref.start !== new TextEncoder().encode(text).length) return;
  const match = measurements(text);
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
