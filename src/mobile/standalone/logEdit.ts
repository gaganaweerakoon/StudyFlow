import type { Data } from './model';

type Log = Data['logs'][number];

// The editor records a total on a day. It cannot know the start or pauses of
// a corrected session. Never present the old timer's spans as the new timing.
export function editedLog(original: Log, next: Log): Log {
  if (!next.sync) return next;
  const sync = { ...next.sync };
  if (original.date !== next.date || original.ms !== next.ms) {
    delete sync.interval;
    delete sync.startedAtMs;
    delete sync.endedAtMs;
    if (original.date !== next.date) delete sync.completedAt;
  } else if (original.subject !== next.subject && sync.interval && typeof sync.interval === 'object') {
    sync.interval = { ...sync.interval, subjectId: next.subject };
  }
  // An explicit undefined stops put() from inheriting the old metadata.
  return { ...next, sync: Object.keys(sync).length ? sync : undefined };
}
