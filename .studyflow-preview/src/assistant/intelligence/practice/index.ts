// Offline practice only. Keep this rubric separate from stored objective quizzes.
// The trusted review UI confirms the entire token (sign, digits, exponent and unit).
export type Quantity = Readonly<{ value: string; unit: string; confirmed: boolean }>;
export type Problem = Readonly<{
  equation: '2A → 3B';
  equationConfirmed: boolean;
  fixedVolume: boolean;
  initial: Quantity;
  final: Quantity;
  elapsed: Quantity;
}>;
export type Rates = Readonly<{ disappearance: Quantity; normalized: Quantity }>;
type Fraction = readonly [bigint, bigint];
type Dimension = 'concentration' | 'time' | 'rate';

const scales: Record<Dimension, Map<string, Fraction>> = {
  concentration: new Map([['mol/L', [1n, 1n]], ['mmol/L', [1n, 1000n]], ['mol/m³', [1n, 1000n]]]),
  time: new Map([['s', [1n, 1n]], ['min', [60n, 1n]], ['ms', [1n, 1000n]]]),
  rate: new Map([['mol/L/s', [1n, 1n]], ['mmol/L/s', [1n, 1000n]], ['mol/L/min', [1n, 60n]]]),
};

class Hold extends Error {}

function read(q: Quantity, dimension: Dimension): Fraction {
  if (q?.confirmed !== true) throw new Hold('confirm-token');
  const scale = scales[dimension].get(q.unit);
  if (!scale) throw new Hold('check-' + dimension + '-unit');
  // Bound coefficient and exponent before constructing any integers.
  const match = typeof q.value === 'string' && q.value.length <= 48
    && /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,2}))?$/.exec(q.value);
  if (!match) throw new Hold('check-number');
  const [, sign, whole, decimal = '', exponent = '0'] = match;
  const power = BigInt(exponent) - BigInt(decimal.length);
  const digits = BigInt(sign + whole + decimal);
  return power >= 0n
    ? [digits * scale[0] * 10n ** power, scale[1]]
    : [digits * scale[0], scale[1] * 10n ** -power];
}

function rate(n: bigint, d: bigint) {
  let a = n, b = d;
  while (b) [a, b] = [b, a % b];
  return Object.freeze({ numerator: String(n / a), denominator: String(d / a), unit: 'mol/L/s' });
}

function attempt<T>(calculate: () => T) {
  try {
    return { status: 'checked', value: calculate() } as const;
  } catch (error) {
    if (!(error instanceof Hold)) throw error;
    return { status: 'hold', reason: error.message } as const;
  }
}

// No key or learner response enters the reference calculation.
export function solve(problem: Problem) {
  return attempt(() => {
    if (problem?.equation !== '2A → 3B' || problem.equationConfirmed !== true
      || problem.fixedVolume !== true) throw new Hold('confirm-reaction');
    const [start, sd] = read(problem.initial, 'concentration');
    const [end, ed] = read(problem.final, 'concentration');
    const [time, td] = read(problem.elapsed, 'time');
    if (time <= 0n) throw new Hold('positive-time-required');
    const loss = start * ed - end * sd;
    if (end < 0n || loss < 0n) throw new Hold('check-concentrations');
    const n = loss * td;
    const d = sd * ed * time;
    return { disappearance: rate(n, d), normalized: rate(n, 2n * d) };
  });
}

// Exact by default. An explicit precision rounds the reference half up in
// mol/L/s, once. Never round a submitted near miss into a correct answer.
function matches(input: Quantity, reference: ReturnType<typeof rate>, places?: number) {
  const [actual, divisor] = read(input, 'rate');
  const n = BigInt(reference.numerator), d = BigInt(reference.denominator);
  if (actual * d === n * divisor) return true;
  if (places === undefined) return false;
  const scale = 10n ** BigInt(places);
  const rounded = (2n * n * scale + d) / (2n * d);
  return actual * scale === rounded * divisor;
}

export function evaluate(problem: Problem, input: Rates, key?: Partial<Rates>, places?: number) {
  const rubric = 'reaction-rate-v1' as const;
  const submission = Object.freeze({
    disappearance: Object.freeze({ ...input?.disappearance }),
    normalized: Object.freeze({ ...input?.normalized }),
  });
  const reference = solve(problem);
  if (reference.status === 'hold') return { rubric, submission, ...reference };
  if (places !== undefined && (!Number.isInteger(places) || places < 0 || places > 12)) {
    return { rubric, submission, status: 'hold', reason: 'check-precision' } as const;
  }
  function criterion(name: keyof Rates, expected: ReturnType<typeof rate>) {
    return attempt(() => {
      if (key && Object.hasOwn(key, name) && !matches(key[name]!, expected, places)) {
        throw new Hold('key-conflict');
      }
      return matches(submission?.[name], expected, places) ? 1 : 0;
    });
  }
  const disappearance = criterion('disappearance', reference.value.disappearance);
  const normalized = criterion('normalized', reference.value.normalized);
  const score = disappearance.status === 'checked' && normalized.status === 'checked'
    ? disappearance.value + normalized.value : null;
  return { rubric, submission, places, reference: reference.value, disappearance, normalized,
    score, maximum: 2, status: score === null ? 'hold' : 'checked' } as const;
}
