// Focus history stores elapsed seconds as fractional minutes. Convert each
// entry to integer milliseconds before adding, so exact half-minute totals
// are not nudged below their boundary by floating-point summation.
export function durationDisplayMs(minutes: unknown): number {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return 0;
  const ms = Math.round(minutes * 60_000);
  return Number.isSafeInteger(ms) ? ms : 0;
}

export function formatAnalyticsDuration(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms <= 0) return '0m';
  const minutes = Math.round(ms / 60_000);
  if (minutes === 0) return '<1m';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return `${minutes}m`;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function formatCompletionPercent(actual: number, planned: number): string {
  const percent = (actual / planned) * 100;
  return planned > 0 && Number.isFinite(percent) && percent >= 0
    ? `${percent.toFixed(1)}%`
    : '—';
}
