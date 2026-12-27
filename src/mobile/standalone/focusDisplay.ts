import { breakLeft, elapsed, type Timer } from './model';

// Send anchors to Android so its clock can keep painting while WebView is hidden.
// t.spent always measures study. Only t.rest describes the separate break clock.
export function displayRun(t: Timer, breakMinutes: number) {
  const resting = t.mode === 'break';
  const paused = t.mode === 'paused' || (resting && !!t.rest?.paused);
  return {
    id: t.id,
    title: t.title.slice(0, 180),
    since: t.since,
    spent: t.spent,
    target: t.target,
    paused,
    rest: resting ? {
      total: (t.rest?.total ?? breakMinutes * 60) * 1000,
      remaining: breakLeft(t, breakMinutes, t.since),
    } : null,
  };
}

export function widgetTimer(t: Timer, breakMinutes: number, now: number) {
  const { title, paused, rest } = displayRun(t, breakMinutes);
  return {
    title,
    phase: rest && paused ? 'break_paused' : t.mode,
    running: !paused,
    stopwatch: !rest,
    total: (rest?.total ?? t.target) / 1000,
    seconds: rest ? Math.ceil(breakLeft(t, breakMinutes, now) / 1000) : Math.floor(elapsed(t, now) / 1000),
  };
}
