import type { FocusHistoryItem, StudySession, TaskItem } from '@/src/types/studyflow';
import type { CompanionFollowUp } from '@/src/assistant/companion';

const minute = 60_000;
type Kind = 'before' | 'after' | 'recap';
export type Preferences = Partial<Record<Kind, boolean>> & {
  muted?: boolean;
  seen?: string[];
  snooze?: { key: string; until: number };
};
export type Block = { session: StudySession; start: number; end: number };
type Prompt = {
  key: string;
  kind: Kind | 'requested';
  followUp?: CompanionFollowUp;
  from: number;
  until: number;
  block?: Block;
};
type Gate = { notifications: boolean; focus: boolean; hidden: boolean };

export function studyBlocks(sessions: StudySession[]): Block[] {
  const result: Block[] = [];
  for (const session of sessions) {
    const { id, date, blockType, countsTowardStudy, startHour, durationHours } = session;
    if (
      !id ||
      !Number.isFinite(startHour) ||
      !Number.isFinite(durationHours) ||
      (blockType && blockType !== 'study') ||
      countsTowardStudy === false ||
      !(startHour >= 0 && startHour < 24 && durationHours > 0 && durationHours <= 24)
    )
      continue;
    // Use local wall time for both endpoints, including the following calendar day.
    const at = (hour: number) => new Date(date + 'T00:00:00').setMinutes(Math.round(hour * 60));
    const start = at(startHour),
      end = at(startHour + durationHours);
    if (end > start) result.push({ session, start, end });
  }
  return result.sort((a, b) => a.start - b.start || a.session.id.localeCompare(b.session.id));
}

export function linkedTask(session: StudySession, tasks: TaskItem[]) {
  return session.linkedTaskId ? tasks.find((task) => task.id === session.linkedTaskId) : undefined;
}

// Use the app's history credits. Never credit a planned duration, a running timer or a title match.
export function loggedFocus(
  history: FocusHistoryItem[],
  now: number,
  day: string,
  credits: (row: FocusHistoryItem) => readonly { day: string; seconds: number }[],
  session?: StudySession,
) {
  const counted = new Set<string>();
  let ms = 0;
  for (const row of history) {
    if (
      !row?.id ||
      counted.has(row.id) ||
      typeof row.completedAt !== 'string' ||
      (row.endedAtMs != null && !(row.endedAtMs <= now)) ||
      !/^\d{4}-\d\d-\d\d/.test(row.completedAt) ||
      (row.completedAt.length > 10 && !(Date.parse(row.completedAt) <= now)) ||
      row.completedAt.slice(0, 10) > day ||
      !Number.isFinite(row.durationMinutes) ||
      !(row.durationMinutes > 0 && row.durationMinutes <= 1440)
    )
      continue;
    if (session && (row.calendarSessionId !== session.id || row.subjectId !== session.subjectId)) continue;
    counted.add(row.id);
    for (const credit of credits(row)) {
      if ((session || credit.day === day) && Number.isFinite(credit.seconds) && credit.seconds > 0)
        ms += Math.round(credit.seconds * 1000);
    }
  }
  return ms;
}

export function eligible(
  now: number,
  day: string,
  blocks: Block[],
  prefs: Preferences,
  gate: Gate,
  requests: CompanionFollowUp[] = [],
  visible?: string,
): Prompt[] {
  const date = new Date(now);
  const clock = date.getHours() * 60 + date.getMinutes();
  if (!gate.notifications || gate.focus || gate.hidden || prefs.muted || clock < 300 || clock >= 1290)
    return [];
  const prompts: Prompt[] = [];
  // A one-off request in Companion is already explicit consent for that topic.
  for (const followUp of requests) {
    const { id, status, dueAt } = followUp;
    const key = 'requested/' + JSON.stringify([id, dueAt]);
    const showing = status === 'delivered' && (visible === key || prefs.snooze?.key === key);
    if ((status === 'scheduled' || showing) && dueAt <= now && now < dueAt + 15 * minute)
      prompts.push({ kind: 'requested', key, from: dueAt, until: dueAt + 15 * minute, followUp });
  }
  for (const block of blocks) {
    const { session, start, end } = block;
    if (session.status === 'completed') continue;
    const key = JSON.stringify([session.date, session.id]);
    if (prefs.before === true && session.status !== 'missed' && start - 10 * minute <= now && now < start)
      prompts.push({ kind: 'before', key: 'before/' + key, from: start - 10 * minute, until: start, block });
    if (prefs.after === true && end <= now && now < end + 15 * minute)
      prompts.push({ kind: 'after', key: 'after/' + key, from: end, until: end + 15 * minute, block });
  }
  if (prefs.recap === true && blocks.length && clock >= 1230 && clock < 1260) {
    const from = new Date(now).setHours(20, 30, 0, 0);
    prompts.push({ kind: 'recap', key: 'recap/' + day, from, until: from + 30 * minute });
  }
  return prompts;
}

// The visible key lives only in this mount. Save the whole due batch on presentation
// so closing the app, resuming, or stepping the clock back cannot replay a queue.
export function decide(now: number, due: Prompt[], prefs: Preferences, visible?: string) {
  const current = due.find((p) => p.key === visible);
  const seen = new Set(Array.isArray(prefs.seen) ? prefs.seen : []);
  const snooze = prefs.snooze;
  const pending = due.filter(
    (p) =>
      !seen.has(p.key) || (snooze?.key === p.key && snooze.until <= now && now < snooze.until + 5 * minute),
  );
  if (!pending.length) return { prompt: current };
  const chosen =
    current ??
    pending.find((p) => p.key === snooze?.key) ??
    pending.find((p) => p.kind === 'requested') ??
    pending.find((p) => p.kind === 'before') ??
    pending.sort((a, b) => b.from - a.from)[0];
  // Give a recap its own turn if a time-sensitive card is still showing.
  const batch = pending.filter((p) => p.kind !== 'recap' || chosen.kind === 'recap');
  if (!batch.length) return { prompt: current };
  // Keep the current window intact even for unusually large imported schedules.
  for (const p of batch) seen.add(p.key);
  for (const p of due) if (seen.delete(p.key)) seen.add(p.key);
  const next: Preferences = { ...prefs, seen: [...seen].slice(-Math.max(512, due.length)) };
  if (batch.some((p) => p.key === snooze?.key) || (snooze && snooze.until + 5 * minute <= now))
    delete next.snooze;
  return { prompt: chosen, next };
}

export function snoozeTime(now: number, prompt: Prompt) {
  return now + 5 * minute < prompt.until ? now + 5 * minute : undefined;
}

export function requestRecovery(target: EventTarget, session: StudySession, planner: () => void) {
  if (
    target.dispatchEvent(
      new CustomEvent('studyflow:pip-recover', {
        cancelable: true,
        detail: { sessionId: session.id },
      }),
    )
  )
    planner();
}
