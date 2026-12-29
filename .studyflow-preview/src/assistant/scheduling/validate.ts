import { boundary, day, DAY, snapshot, span, type Calendar, type Block } from './calendar.ts';

// Reconstruct every interval and daily limit without consulting the solver's
// candidate list, search order, scores or explanations.
export function verify(input: Calendar, blocks: Block[]): boolean {
  const s = snapshot(input);
  const byId = new Map(blocks.map((b) => [b.id, b]));
  if (byId.size !== blocks.length || input.retain?.some((id) => !byId.has(id))) return false;
  const checks = new Map<string, { subjects: Set<string>; recordings: number; live: boolean }>();
  for (const b of blocks) {
    if (s.protectedHours.some((h) => h.subject === b.subject && b.start < h.end && h.start < b.end))
      return false;
    const task = s.eligible.find((t) => t.id === b.id);
    if (
      !task ||
      b.kind !== task.kind ||
      b.subject !== task.subject ||
      b.end - b.start !== task.minutes ||
      !Number.isInteger(b.start) ||
      !Number.isInteger(b.end)
    )
      return false;
    if (!s.windows.some((w) => w.date === b.date && w.start <= b.start && w.end >= b.end)) return false;
    const [a, z] = span(b);
    if (
      a < s.now ||
      z > s.until ||
      (task.release && a < boundary(task.release, false)) ||
      (task.deadline && z > boundary(task.deadline, true))
    )
      return false;
    for (const id of task.requires) {
      if (s.history.has(id)) continue;
      const prev = byId.get(id);
      if (!prev || span(prev)[1] > a) return false;
    }
    if (blocks.some((t) => t !== b && t.date === b.date && b.start < t.end && t.start < b.end)) return false;
    const base = day(b.date);
    if (!checks.has(b.date)) {
      const subjects = new Set<string>(s.now >= base && s.now < base + DAY ? s.verifiedSubjects : []);
      let recordings = 0,
        live = false;
      for (const f of s.fixed) {
        const [start, end] = span(f);
        if (start >= base + DAY || end <= base) continue;
        if (f.subject) subjects.add(f.subject);
        if (f.kind === 'recording') recordings++;
        if (f.kind === 'live') live = true;
      }
      checks.set(b.date, { subjects, recordings, live });
    }
    const check = checks.get(b.date)!;
    check.subjects.add(b.subject);
    if (b.kind === 'recording') check.recordings++;
    if (
      check.subjects.size > s.caps.subjects ||
      check.recordings > (check.live ? s.caps.classDay : s.caps.otherDay)
    )
      return false;
  }
  return s.locks.every((l) => {
    const b = byId.get(l.id);
    return (
      b &&
      b.subject === l.subject &&
      b.kind === l.kind &&
      b.date === l.date &&
      b.start === l.start &&
      b.end === l.end
    );
  });
}
