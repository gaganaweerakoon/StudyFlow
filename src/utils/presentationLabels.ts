import type { FocusTimerState } from '../context/AppContext';
import { hasOverlaySession } from './focusOverlay';

export function focusAction(timer: FocusTimerState) {
  const rest = timer.phase === 'break';
  const verb = timer.completionModalOpen ? 'Review' : timer.running ? 'Pause'
    : hasOverlaySession(timer) ? 'Resume' : 'Start';
  const mode = rest ? 'Break' : timer.mode;
  const palette = timer.completionModalOpen ? 'Review Focus Session'
    : `${timer.running ? 'Open active' : verb} ${mode}${rest ? '' : ' Focus'}`;
  return { verb, palette, quick: `${verb} quick ${rest ? 'break' : 'focus'} timer` };
}

// The exam window rolls forward 28 days from today, not from a week boundary.
export function examWeekdays(start: Date, locale?: string) {
  const short = new Intl.DateTimeFormat(locale, {weekday: 'short'});
  const full = new Intl.DateTimeFormat(locale, {weekday: 'long'});
  return Array.from({length: 7}, (_, index) => {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index, 12);
    return { short: short.format(day), full: full.format(day) };
  });
}
