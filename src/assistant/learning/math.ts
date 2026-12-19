import { evaluateSafeExpression } from '../safeMath';

export function value(expression: string, scope: Record<string, number> = {}) {
  const n = evaluateSafeExpression(expression, scope, true);
  return typeof n === 'number' && Number.isFinite(n) ? n : NaN;
}
export function run(code: string) {
  const vars: Record<string, number> = Object.create(null);
  const lines = code
    .trim()
    .split(/\n/)
    .filter((l) => l.trim());
  if (lines.length > 40) throw Error('Use up to 40 lines.');
  return lines
    .map((line, i) => {
      const m = line.match(/^\s*([a-zA-Z]\w*)\s*=(?!=)(.+)$/);
      const result = value(m ? m[2] : line, vars);
      if (!Number.isFinite(result)) throw Error('Check variables, operators or domain on line ' + (i + 1));
      if (m) vars[m[1]] = result;
      return (m ? m[1] + ' = ' : '') + fmt(result);
    })
    .join('\n');
}
export const fmt = (n: number) => (Number.isFinite(n) ? String(+n.toPrecision(6)) : 'undefined');
export type Fn = (x: number) => number;
// Refine crossings and local minima of |f|. A residual check rejects poles.
export function roots(f: Fn, min: number, max: number) {
  const found: number[] = [];
  const dx = (max - min) / 500;
  const add = (x: number) => {
    if (Math.abs(f(x)) <= 1e-7 && !found.some((n) => Math.abs(n - x) < dx / 10)) found.push(x);
  };
  let a = NaN,
    b = f(min);
  let nonzero = false;
  for (let i = 1; i <= 500 && found.length < 40; i++) {
    const x = min + i * dx,
      c = f(x);
    if (Number.isFinite(c) && c !== 0) nonzero = true;
    if (b === 0) add(x - dx);
    else if (Number.isFinite(c) && Number.isFinite(b) && b * c < 0) {
      let lo = x - dx,
        hi = x;
      for (let j = 0; j < 48; j++) {
        const mid = (lo + hi) / 2;
        if (f(mid) * b > 0) lo = mid;
        else hi = mid;
      }
      add(hi);
    } else if (Math.abs(b) < Math.abs(a) && Math.abs(b) < Math.abs(c)) {
      let lo = x - 2 * dx,
        hi = x;
      for (let j = 0; j < 42; j++) {
        const u = (2 * lo + hi) / 3,
          v = (lo + 2 * hi) / 3;
        if (Math.abs(f(u)) < Math.abs(f(v))) hi = v;
        else lo = u;
      }
      add((lo + hi) / 2);
    }
    a = b;
    b = c;
  }
  if (b === 0) add(max);
  return nonzero ? found : [];
}
export function analyze(raw: string) {
  const rows = raw.trim().split(/\r?\n/);
  if (rows.length < 2 || rows.length > 2000) throw Error('Use 2–2,000 numeric rows.');
  const pairs = rows.map((l) =>
    l
      .trim()
      .split(/\s*[,;\t]\s*| +/)
      .map((n) => (n ? Number(n) : NaN)),
  );
  if (pairs.some((r) => r.length !== pairs[0].length || r.length > 2 || r.some((n) => !Number.isFinite(n))))
    throw Error('Use one value or an x,y pair on each line, without headers.');
  const points = pairs.map((r, i) => (r.length === 2 ? r : [i + 1, r[0]]));
  const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
  const x = mean(points.map((p) => p[0])),
    y = mean(points.map((p) => p[1]));
  const xx = mean(points.map((p) => (p[0] - x) ** 2)),
    yy = mean(points.map((p) => (p[1] - y) ** 2));
  const xy = mean(points.map((p) => (p[0] - x) * (p[1] - y)));
  const slope = xy / xx;
  return {
    points,
    average: y,
    sd: Math.sqrt(yy),
    slope,
    intercept: y - slope * x,
    r2: (xy * xy) / (xx * yy),
  };
}

// Reject discontinuities and corners when the two one-sided slopes disagree.
export function derivative(f: Fn, x: number, span: number) {
  const h = Math.min(span * 1e-5, 0.001);
  const left = (f(x) - f(x - h)) / h,
    right = (f(x + h) - f(x)) / h;
  return Math.abs(left - right) < 0.005 * Math.max(1, Math.abs(left), Math.abs(right))
    ? (left + right) / 2
    : NaN;
}
