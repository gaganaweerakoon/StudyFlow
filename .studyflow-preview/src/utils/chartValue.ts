// Round at the display boundary only. Recharts also permits missing values and ranges.
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

export function formatChartValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatChartValue).join(' – ');
  if (value == null || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? decimal.format(Math.abs(n) < 0.005 ? 0 : n) : '—';
}
