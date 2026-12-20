import { evaluateNumericExpression, type EvalScope } from '../safeMath';
import { samplePlotCurve } from '../interactiveSchema';

export type Bounds = { xMin: number; xMax: number; yMin: number; yMax: number };

export function zoomAt<T extends Bounds>(bounds: T, fraction: number, factor: number): T {
  const dx = (bounds.xMax - bounds.xMin) * (1 - factor);
  const dy = (bounds.yMax - bounds.yMin) * (1 - factor);
  return {
    ...bounds,
    xMin: bounds.xMin + fraction * dx,
    xMax: bounds.xMax - (1 - fraction) * dx,
    yMin: bounds.yMin + dy / 2,
    yMax: bounds.yMax - dy / 2,
  };
}

// samplePlotCurve omits undefined samples. Restart after a gap and inspect
// jumps across the entire viewport before connecting opposite sides of a pole.
export function plotSegments(expr: string, bounds: Bounds, scope: EvalScope) {
  const { xMin, xMax, yMin, yMax } = bounds;
  const steps = 140;
  const dx = (xMax - xMin) / steps;
  const points = samplePlotCurve(expr, xMin, xMax, scope, steps);
  return points.map(({ x, y }, index) => {
    const prev = points[index - 1];
    let start = !prev || x - prev.x > dx * 1.5;
    if (!start && Math.min(y, prev.y) < yMin && Math.max(y, prev.y) > yMax) {
      const middle = evaluateNumericExpression(expr, { ...scope, x: (prev.x + x) / 2 });
      start = middle === null || middle < Math.min(y, prev.y) || middle > Math.max(y, prev.y);
    }
    return { x, y, start };
  });
}
