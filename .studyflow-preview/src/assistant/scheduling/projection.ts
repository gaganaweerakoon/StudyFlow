import { span, boundary, snapshot, type Calendar, type Task, byId, byTime, day } from './calendar.ts';
import { compare } from './schedule.ts';
export function project(x: Calendar, subjects: string[], mode: 'earliest' | 'repair' = 'earliest') {
  const model = structuredClone(x);
  const questions: string[] = [],
    appended: Task[] = [];
  const returns: Record<string, string | null> = Object.fromEntries(subjects.map((name) => [name, null]));
  const uncertain = new Set<string>();
  const s = snapshot(x);
  const confirmed = new Map(model.work.map((w) => [w.id, w]));
  const seen = new Set<string>();
  let plan = compare(model)[mode];
  for (const meeting of s.fixed.sort((a, b) => byTime(a, b) || byId(a, b))) {
    const subject = meeting.subject;
    if (
      !subject ||
      !subjects.includes(subject) ||
      meeting.kind !== 'live' ||
      returns[subject] ||
      uncertain.has(subject)
    )
      continue;
    const [start, end] = span(meeting);
    if (start < s.now || start >= s.until) continue;
    const queue = model.work
      .filter((w) => w.subject === subject && w.kind === 'recording' && !s.history.has(w.id))
      .sort(byId);
    if (plan.status !== 'resolved') {
      uncertain.add(subject);
      questions.push(subject + ': unresolved search');
      continue;
    }
    if (queue.every((w) => plan.blocks.some((b) => b.id === w.id && span(b)[1] <= start))) {
      returns[subject] = meeting.date;
      continue;
    }
    const r = meeting.replay;
    const issue =
      !r?.available || !r.id
        ? 'access'
        : !r.release
          ? 'release'
          : !r.minutes || !Number.isInteger(r.minutes) || r.minutes < 0
            ? 'duration'
            : undefined;
    if (!r || issue) {
      questions.push(meeting.id + ': confirm replay ' + issue);
      uncertain.add(subject);
      continue;
    }
    const prior = confirmed.get(r.id);
    if (prior || s.history.has(r.id)) {
      if (seen.has(r.id) && prior?.subject === subject) continue;
      questions.push(meeting.id + ': check replay identity');
      uncertain.add(subject);
      continue;
    }
    const release = Math.max(end, boundary(r.release!, false));
    const task: Task = {
      ...r,
      kind: 'recording',
      subject,
      requires: queue.map((w) => w.id).sort(),
      release: new Date(release * 60000).toISOString().slice(0, 16),
    };
    confirmed.set(r.id, task);
    seen.add(r.id);
    appended.push(task);
    model.work.push(task);
    // Freeze projected work that already began before this occurrence.
    const past = plan.blocks.filter((b) => span(b)[0] < start);
    const protectedIds = new Set([...(x.locked ?? []), ...past.map((b) => b.id)]);
    model.locked = [...protectedIds];
    model.previous = [...(x.previous ?? []).filter((b) => !past.some((t) => t.id === b.id)), ...past];
    // Leave no elapsed gaps available for retrospective work. Accepted
    // projected intervals remain in the windows so the solver can check them.
    model.windows = [
      ...past,
      ...s.windows.flatMap((w) => {
        const from = Math.max(w.start, start - day(w.date));
        return from < w.end ? [{ ...w, start: from }] : [];
      }),
    ];
    plan = compare(model)[mode];
  }
  if (plan.status !== 'resolved') for (const subject of subjects) returns[subject] = null;
  return { returns, plan, appended, questions };
}
