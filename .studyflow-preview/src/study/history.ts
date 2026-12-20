import type { FocusHistoryItem } from '../types/studyflow';
import { focusCredits } from '../utils/focusCredits';

export function uniqueHistory(logs: FocusHistoryItem[]) {
  const seen = new Set<string>();
  return logs.filter((log) => {
    if (seen.has(log.id)) return false;
    seen.add(log.id);
    return true;
  }).map(log => {
    const minutes=focusCredits(log).reduce((n,c)=>n+c.seconds,0)/60;
    return minutes===log.durationMinutes ? log : {...log,durationMinutes:minutes};
  });
}

// Reduce from interval evidence once for each ID. Legacy entries with no
// trustworthy placement retain the recorded day and have no hourly range.
export function historySlices(logs: FocusHistoryItem[], zone?: string) {
  return uniqueHistory(logs).flatMap((log) => {
    return focusCredits(log, zone).map(({ day, seconds, from }) => ({
      day,
      ms: seconds * 1000,
      from,
      to: from == null ? undefined : from + seconds / 3600,
      log,
    }));
  });
}
export function dailyHistory(logs: FocusHistoryItem[], zone?: string) {
  const days = new Map<string, Map<string, FocusHistoryItem>>();
  for (const { day, log, ms } of historySlices(logs, zone)) {
    if (!days.has(day)) days.set(day, new Map());
    const records = days.get(day)!;
    const minutes = (records.get(log.id)?.durationMinutes ?? 0) + ms / 60000;
    records.set(log.id, { ...log, durationMinutes: minutes });
  }
  return days;
}
