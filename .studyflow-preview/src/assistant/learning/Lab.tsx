import Python from './PythonPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyze, fmt, roots, run, value, derivative, type Fn } from './math';
import { download, svgFile, table } from './download';

const presets = {
  Quadratic: {
    f: 'a*x^2 + b*x + c',
    a: 1,
    b: 0,
    c: -4,
    x: 0,
    y: -1,
    span: 18,
    labels: ['Curvature', 'Linear term', 'Offset'],
  },
  Wave: {
    f: 'a*sin(b*x + c)',
    a: 2,
    b: 1,
    c: 0,
    x: 0,
    y: 0,
    span: 16,
    labels: ['Amplitude', 'Frequency (rad/unit)', 'Phase'],
  },
  Projectile: {
    f: 'c + x*tan(rad(b)) - 9.81*x^2/(2*(a*cos(rad(b)))^2)',
    a: 20,
    b: 45,
    c: 1,
    x: 21,
    y: 7,
    span: 52,
    labels: ['Speed (m/s)', 'Angle (°)', 'Height (m)'],
  },
};
type Preset = keyof typeof presets;
const W = 720,
  H = 360;
function ticks(lo: number, hi: number, aim: number) {
  const unit = (hi - lo) / aim,
    scale = 10 ** Math.floor(Math.log10(unit));
  const step = scale * ([1, 2, 5, 10].find((k) => k * scale >= unit) ?? 10);
  const out: number[] = [];
  for (let i = 0; i <= aim + 1; i++) {
    const x = (Math.ceil(lo / step) + i) * step;
    if (x <= hi) out.push(x);
  }
  return out;
}
function curve(f: Fn, min: number, span: number, Y: Fn) {
  let path = '',
    last = NaN;
  for (let i = 0; i <= W; i++) {
    const y = Y(f(min + (span * i) / W));
    if (Math.abs(y) <= H * 3) path += (Math.abs(y - last) < H ? 'L' : 'M') + i + ' ' + y.toFixed(2);
    last = Math.abs(y) <= H * 3 ? y : NaN;
  }
  return path;
}
export default function Lab({
  active,
  formula,
  snippet,
}: {
  active: boolean;
  formula?: string;
  snippet?: string;
}) {
  const [preset, setPreset] = useState<Preset>('Quadratic');
  const [view, setView] = useState({ ...presets.Quadratic, f: formula || presets.Quadratic.f });
  const [tangent, setTangent] = useState(false);
  const [g, setG] = useState('');
  const [trace, setTrace] = useState(0.5);
  const [play, setPlay] = useState(false);
  const [code, setCode] = useState('radius = 4\narea = pi*radius^2\nsqrt(area/pi)');
  const [output, setOutput] = useState('');
  const [raw, setRaw] = useState('1,2\n2,3.5\n3,5\n4,8');
  const [data, setData] = useState<ReturnType<typeof analyze>>();
  const [problem, setProblem] = useState('');
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const { x, y, span, f, a, b, c } = view;
  const min = x - span / 2,
    max = x + span / 2;
  const X = (n: number) => (W * (n - min)) / span,
    Y = (n: number) => H / 2 - ((n - y) * W) / span;
  const projectile = preset === 'Projectile' && f === presets.Projectile.f;
  const plot = useMemo(() => {
    const fn = (x: number) => value(f, { x, a, b, c });
    const second = (x: number) => value(g, { x, a, b, c });
    const path = curve(fn, min, span, Y);
    const other = g.trim() ? curve(second, min, span, Y) : '';
    const hits = roots(g.trim() ? (x) => fn(x) - second(x) : fn, min, max).map((x) => ({ x, y: fn(x) }));
    return { path, other, hits, fn, second };
  }, [view, g]);
  useEffect(() => {
    if (!play || !active) return;
    const clock = setInterval(() => setTrace((t) => (t + 0.005) % 1), 32);
    return () => clearInterval(clock);
  }, [play, active]);
  const tx = min + trace * span,
    ty = plot.fn(tx);
  const slope = tangent ? derivative(plot.fn, tx, span) : NaN;
  const change = (p: Partial<typeof view>) => setView((v) => ({ ...v, ...p }));
  function reset(k: Preset) {
    setPreset(k);
    setView(presets[k]);
    setG('');
    setPlay(false);
    setData(undefined);
    setTrace(0.5);
  }
  function fit() {
    try {
      const result = analyze(raw);
      const xs = result.points.map((p) => p[0]),
        ys = result.points.map((p) => p[1]);
      const dx = Math.max(...xs) - Math.min(...xs),
        dy = Math.max(...ys) - Math.min(...ys);
      if ([...xs, ...ys].some((n) => Math.abs(n) > 1e8))
        throw Error('Rescale values to within ±100 million.');
      change({
        x: Math.min(...xs) + dx / 2,
        y: Math.min(...ys) + dy / 2,
        span: Math.max(0.1, dx, dy * 2) * 1.25,
        f: Number.isFinite(result.slope) ? '(' + result.slope + ')*x+(' + result.intercept + ')' : '',
      });
      setG('');
      setData(result);
      setProblem('');
    } catch (e) {
      setProblem(String(e));
    }
  }
  const gridX = ticks(min, max, 10),
    gridY = ticks(y - span / 4, y + span / 4, 6);
  return (
    <div className="st-stack">
      <div className="st-line">
        {(Object.keys(presets) as Preset[]).map((k) => (
          <button key={k} aria-pressed={preset === k && !data} onClick={() => reset(k)}>
            {k}
          </button>
        ))}
        <button onClick={() => change({ span: Math.max(0.001, span / 1.5) })}>Zoom in</button>
        <button onClick={() => change({ span: Math.min(1e9, span * 1.5) })}>Zoom out</button>
        <button onClick={() => svgFile('graph', ref.current)}>Export SVG</button>
      </div>
      <div className="st-grid">
        <label>
          f(x)
          <input maxLength={300} value={f} onChange={(e) => change({ f: e.target.value })} />
        </label>
        <label>
          g(x) · optional
          <input
            maxLength={300}
            value={g}
            placeholder="Second curve or target value"
            onChange={(e) => setG(e.target.value)}
          />
        </label>
      </div>
      <svg
        ref={ref}
        aria-label="Function plot. Drag to pan."
        viewBox="0 0 720 360"
        className="st-plot"
        style={{ touchAction: 'none', cursor: 'crosshair' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, cx: x, cy: y };
        }}
        onLostPointerCapture={() => (drag.current = null)}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect(),
            d = drag.current;
          if (d)
            change({
              x: d.cx - ((e.clientX - d.x) * span) / rect.width,
              y: d.cy + ((e.clientY - d.y) * span) / rect.width,
            });
          else if (!play) setTrace(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
        }}
      >
        <rect width={W} height={H} fill="#f8fbff" />
        {gridX.map((n) => (
          <g key={n}>
            <path d={'M' + X(n) + ' 0v360'} stroke={n ? '#dae4ef' : '#8094aa'} />
            <text x={X(n) + 4} y={Math.max(18, Math.min(H - 6, Y(0) + 16))} fontSize="14" fill="#476078">
              {fmt(n)}
            </text>
          </g>
        ))}
        {gridY.map((n) => (
          <g key={n}>
            <path d={'M0 ' + Y(n) + 'h720'} stroke={n ? '#dae4ef' : '#8094aa'} />
            {n !== 0 && (
              <text x={Math.max(4, Math.min(W - 60, X(0) + 5))} y={Y(n) - 4} fontSize="14" fill="#476078">
                {fmt(n)}
              </text>
            )}
          </g>
        ))}
        <path d={plot.path} fill="none" stroke="#3261cc" strokeWidth="3" />
        <path d={plot.other} fill="none" stroke="#bd4e18" strokeWidth="3" />
        {data?.points.map(([u, v], i) => (
          <circle key={i} cx={X(u)} cy={Y(v)} r="4" fill="#098471" />
        ))}
        {plot.hits.map((p) => (
          <circle key={p.x} cx={X(p.x)} cy={Y(p.y)} r="5" fill="#813cb7" stroke="white" />
        ))}
        {Number.isFinite(ty) && Math.abs(Y(ty)) < H * 3 && (
          <g>
            <path d={'M' + X(tx) + ' 0v360'} stroke="#19665b" strokeDasharray="4 5" />
            {Number.isFinite(slope) && (
              <path
                d={'M0 ' + Y(ty + slope * (min - tx)) + ' L720 ' + Y(ty + slope * (max - tx))}
                stroke="#098471"
                strokeDasharray="8 4"
                strokeWidth="2"
              />
            )}
            <circle cx={X(tx)} cy={Y(ty)} r="7" fill="#098471" stroke="white" strokeWidth="2" />
          </g>
        )}
      </svg>
      <div className="st-line">
        <button onClick={() => setPlay(!play)}>{play ? 'Pause' : 'Animate trace'}</button>
        <input
          aria-label="Trace position"
          type="range"
          min="0"
          max="1"
          step=".001"
          value={trace}
          onChange={(e) => {
            setPlay(false);
            setTrace(+e.target.value);
          }}
        />
        <label>
          <input type="checkbox" checked={tangent} onChange={(e) => setTangent(e.target.checked)} />
          Tangent
        </label>
        <output>
          {tangent && 'Slope ≈ ' + fmt(slope) + ' · '}x = {fmt(tx)} · f = {fmt(ty)}{' '}
          {g && ' · g = ' + fmt(plot.second(tx))}
        </output>
      </div>
      <small>
        Drag to pan. Blue shows f, orange shows g. Use * for multiplication and radians for trig functions.
      </small>
      {(!plot.path || (g && !plot.other)) && (
        <strong>Curve outside the view or expression undefined. Check names, domain and zoom.</strong>
      )}
      <div className="st-line">
        <strong>{g ? 'Intersections' : 'Roots'} in range</strong>
        {plot.hits.length
          ? plot.hits.map((p) => (
              <button
                key={p.x}
                onClick={() => {
                  setPlay(false);
                  setTrace((p.x - min) / span);
                }}
              >
                ({fmt(p.x)}, {fmt(p.y)})
              </button>
            ))
          : 'No isolated solutions detected'}
      </div>
      {projectile && (
        <p>
          Horizontal distance vs height in metres · ideal flight until impact at{' '}
          {fmt(
            (a *
              Math.cos((b * Math.PI) / 180) *
              (a * Math.sin((b * Math.PI) / 180) +
                Math.sqrt((a * Math.sin((b * Math.PI) / 180)) ** 2 + 19.62 * c))) /
              9.81,
          )}{' '}
          m. The curve below ground is extrapolated.
        </p>
      )}
      {!data && (
        <div className="st-grid">
          {(['a', 'b', 'c'] as const).map((k, i) => (
            <label key={k}>
              {view.labels[i]} · {k} = {view[k]}
              <input
                type="range"
                min={projectile ? (i === 2 ? 0 : 1) : -10}
                max={projectile ? [50, 89, 20][i] : 10}
                step=".1"
                value={view[k]}
                onChange={(e) => change({ [k]: +e.target.value })}
              />
            </label>
          ))}
        </div>
      )}
      <div className="st-grid">
        <section>
          <h3>Math scratchpad</h3>
          <small>Local assignments and expressions · one per line</small>
          <textarea
            aria-label="Math code"
            rows={5}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={8000}
          />
          <button
            onClick={() => {
              try {
                setOutput(run(code));
              } catch (e) {
                setOutput(String(e));
              }
            }}
          >
            Run locally
          </button>
          <pre>{output}</pre>
        </section>
        <section>
          <h3>Data analysis</h3>
          <small>One y or x,y per row · no headers</small>
          <textarea
            aria-label="Data rows"
            rows={5}
            maxLength={64000}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setData(undefined);
            }}
          />
          <div className="st-line">
            <button onClick={fit}>Fit & plot</button>
            {data && (
              <button
                onClick={() =>
                  download('data.csv', table([['x', 'y'], ...data.points.map((row) => row.map(String))], ','))
                }
              >
                Data CSV
              </button>
            )}
          </div>
          {problem && <p role="alert">{problem}</p>}
          {data && (
            <p>
              Mean y {fmt(data.average)} · Population SD {fmt(data.sd)}
              <br />
              Slope {fmt(data.slope)} · Intercept {fmt(data.intercept)} · R² {fmt(data.r2)}
            </p>
          )}
        </section>
      </div>
      <Python snippet={snippet} points={data?.points} />
    </div>
  );
}
