import { verify } from './validate.ts';
import {
  day,
  DAY,
  byId,
  byTime,
  span,
  boundary,
  same,
  snapshot,
  missingFact,
  type Calendar,
  type Snapshot,
  type Block,
  type Task,
  type Missing,
} from './calendar.ts';
export { snapshot, type Window, type Calendar } from './calendar.ts';

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
// All boundaries, previous starts, preferences and durations are multiples
// of this grid. Left-aligning any feasible order on it preserves feasibility.
function ranking(s: Snapshot, previous: Block[], budget: number) {
  let remaining = budget;
  const locked = new Set(s.locks.map((b) => b.id));
  let step = DAY;
  for (const w of [...s.windows, ...previous]) step = gcd(step, gcd(w.start, w.end));
  for (const hours of s.protectedHours) step = gcd(step, gcd(hours.start, hours.end));
  const jobs = s.work.map((w) => {
    if (w.priority != null && !Number.isFinite(w.priority)) throw Error('Check activity priority');
    const due = w.deadline ? boundary(w.deadline, true) : s.until;
    const release = w.release ? Math.max(s.now, boundary(w.release, false)) : s.now;
    const reason = missingFact(w) ?? (due <= s.now ? 'expired' : undefined);
    if (!reason) step = gcd(step, gcd(w.minutes!, gcd(w.release ? release : 0, gcd(due, w.preferred ?? 0))));
    return { w, due, release, reason, options: [] as Block[] };
  });
  for (const j of jobs) {
    if (j.reason || remaining < 0) continue;
    const { w, release, due } = j;
    const old = previous.find((b) => b.id === w.id);
    for (const win of s.windows) {
      if (remaining < 0) break;
      const base = day(win.date);
      const last = Math.min(win.end, due - base) - w.minutes!;
      for (let a = Math.max(win.start, release - base); a <= last; a += step) {
        if (--remaining < 0) break;
        if (locked.has(w.id) && (old?.date !== win.date || old?.start !== a)) continue;
        if (s.protectedHours.some((h) => h.subject === w.subject && a < h.end && a + w.minutes! > h.start))
          continue;
        j.options.push({
          id: w.id,
          subject: w.subject,
          kind: w.kind,
          date: win.date,
          start: a,
          end: a + w.minutes!,
        });
      }
    }
    if (old) j.options.sort((a, b) => Number(same(b, old)) - Number(same(a, old)) || byTime(a, b));
  }
  jobs.sort(
    (a, b) =>
      Number(locked.has(b.w.id)) - Number(locked.has(a.w.id)) ||
      a.options.length - b.options.length ||
      a.due - b.due ||
      (b.w.priority ?? 0) - (a.w.priority ?? 0) ||
      byId(a.w, b.w),
  );
  const order: typeof jobs = [];
  const visited = new Set<string>();
  while (jobs.length) {
    const i = jobs.findIndex((j) =>
      j.w.requires.every((id) => visited.has(id) || !jobs.some((t) => t.w.id === id)),
    );
    if (i < 0) {
      const unresolved = new Map(jobs.map((j) => [j.w.id, j.w.requires]));
      for (const j of jobs) {
        const todo = [...j.w.requires],
          seen = new Set<string>();
        j.reason = 'prerequisite';
        while (todo.length) {
          const id = todo.pop()!;
          if (id === j.w.id) {
            j.reason = 'cycle';
            break;
          }
          if (!seen.has(id)) todo.push(...(unresolved.get(id) ?? []));
          seen.add(id);
        }
      }
      order.push(...jobs);
      break;
    }
    const [next] = jobs.splice(i, 1);
    visited.add(next.w.id);
    order.push(next);
  }
  return { jobs: order, limited: remaining < 0 };
}
function permits(s: Snapshot, chosen: Block[], b: Block) {
  const others = chosen.filter((t) => t.date === b.date);
  if (others.some((t) => t.start < b.end && b.start < t.end)) return false;
  const d = day(b.date);
  const dayRows = [
    ...others,
    b,
    ...s.fixed.filter((f) => {
      const [a, z] = span(f);
      return a < d + DAY && z > d;
    }),
  ];
  const subjects = new Set(dayRows.map((t) => t.subject).filter(Boolean));
  if (d <= s.now && s.now < d + DAY) for (const id of s.verifiedSubjects) subjects.add(id);
  return (
    subjects.size <= s.caps.subjects &&
    dayRows.filter((t) => t.kind === 'recording').length <=
      (dayRows.some((t) => t.kind === 'live') ? s.caps.classDay : s.caps.otherDay)
  );
}
const better = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

export function compare(x: Calendar, budget = 150000) {
  const s = snapshot(x),
    previous = structuredClone(x.previous ?? []),
    locks = new Set(x.locked);
  if (!Number.isSafeInteger(budget) || budget < 0) throw Error('Invalid search budget');
  if (s.work.length > 256) throw Error('Narrow the backlog to at most 256 activities.');
  const { jobs, limited } = ranking(s, previous, budget);
  // A strict prerequisite chain can only run in this order. Moving its next
  // recording earlier cannot block a successor: a successor must start after
  // the original finish, and cannot use a day before that finish. The same
  // holds for identical independent recordings by assigning slots in ID order.
  // Restrict this dominance rule to new work with no movement objective.
  const first = jobs[0];
  const chronological =
    !previous.length && !x.retain?.length &&
    jobs.every(({ w }) => w.kind === 'recording') &&
    (jobs.every(({ w }, i) => !i || w.requires.includes(jobs[i - 1].w.id)) ||
      jobs.every(({ w, reason, due, release }) =>
        !reason && !w.requires.length && w.subject === first.w.subject &&
        w.minutes === first.w.minutes && due === first.due && release === first.release &&
        w.priority === first.w.priority && w.preferred === first.w.preferred,
      ));
  const all = new Map(jobs.map((j) => [j.w.id, j]));
  const chosen: Block[] = [];
  let exhausted = limited,
    nodes = 0;
  type Best = { score: number[]; blocks: Block[] };
  let early: Best | undefined, repair: Best | undefined;
  function evaluate() {
    if ([...locks, ...(x.retain ?? [])].some((id) => !chosen.some((b) => b.id === id))) return;
    const blocks = chosen.slice().sort(byTime);
    const moved = previous.filter((p) => !blocks.some((b) => p.id === b.id && same(b, p))).length;
    const required = blocks.filter((b) => b.kind !== 'review');
    const finish = required.map((b) => span(b)[1]);
    const reviews = blocks.filter((b) => b.kind === 'review');
    const changes = blocks.filter(
      (b, i) => i && blocks[i - 1].date === b.date && blocks[i - 1].subject !== b.subject,
    ).length;
    const deadlineOrder = required.map((b) => all.get(b.id)!.due).sort((a, b) => a - b);
    const priority = required.reduce((v, b) => v - (all.get(b.id)!.w.priority ?? 0), 0);
    const preference = blocks.reduce(
      (v, b) => v + Math.abs(b.start - (all.get(b.id)!.w.preferred ?? b.start)),
      0,
    );
    const coverage = [-required.length, -reviews.length, ...deadlineOrder, priority];
    const completion = [
      Math.max(0, ...finish),
      finish.reduce((a, b) => a + b, 0),
      reviews.reduce((a, b) => a + span(b)[1], 0),
    ];
    const tie = [
      changes,
      preference,
      ...s.work.map((w) => {
        const b = blocks.find((t) => t.id === w.id);
        return b ? span(b)[0] : Infinity;
      }),
    ];
    const a = [...coverage, ...completion, moved, ...tie],
      b = [...coverage, moved, ...completion, ...tie];
    if (!early || better(a, early.score)) early = { score: a, blocks };
    if (!repair || better(b, repair.score)) repair = { score: b, blocks };
  }
  function visit(i: number) {
    if (++nodes > budget) {
      exhausted = true;
      return;
    }
    if (i === jobs.length) {
      evaluate();
      return;
    }
    // Both alternatives rank mandatory coverage first. Prune only if
    // even placing every remaining item cannot equal the incumbent.
    if (
      early &&
      chosen.length + jobs.length - i < -early.score[0] - early.score[1] &&
      chosen.filter((b) => b.kind !== 'review').length +
        jobs.slice(i).filter((j) => j.w.kind !== 'review').length <=
        -early.score[0]
    )
      return;
    const { w, reason, options } = jobs[i];
    const lock = locks.has(w.id);
    const old = previous.find((p) => p.id === w.id);
    const after = Math.max(
      s.now,
      ...w.requires.map((id) => {
        if (s.history.has(id)) return s.now;
        const prior = chosen.find((b) => b.id === id);
        return prior ? span(prior)[1] : Infinity;
      }),
    );
    if (!reason && Number.isFinite(after))
      for (const b of options) {
        if (++nodes > budget) {
          exhausted = true;
          return;
        }
        if ((lock && (!old || !same(old, b))) || span(b)[0] < after || !permits(s, chosen, b)) continue;
        chosen.push(b);
        visit(i + 1);
        chosen.pop();
        if (exhausted || chronological) return;
      }
    if (!lock && !x.retain?.includes(w.id)) visit(i + 1);
  }
  if (!limited) visit(0);
  function describe(best?: Best) {
    const blocks = exhausted ? [] : (best?.blocks ?? []);
    const status = exhausted ? 'unresolved' : !best ? 'lock-conflict' : 'resolved';
    if (best && !exhausted && !verify(x, blocks)) throw Error('Invalid schedule. Refresh the calendar.');
    const missing: Missing[] = [];
    for (const { w, reason, options } of jobs) {
      if (blocks.some((b) => b.id === w.id)) continue;
      const absent = w.requires.some((id) => !s.history.has(id) && !blocks.some((b) => b.id === id));
      const gap = options.some(
        (b) => !blocks.some((t) => t.date === b.date && t.start < b.end && b.start < t.end),
      );
      const possible = options.some(
        (b) =>
          permits(s, [], b) &&
          w.requires.every(
            (id) => s.history.has(id) || blocks.some((p) => p.id === id && span(p)[1] <= span(b)[0]),
          ),
      );
      missing.push({
        id: w.id,
        minutes: w.minutes,
        reason:
          status !== 'resolved'
            ? status
            : (reason ??
              (absent
                ? 'prerequisite'
                : options.length && !possible
                  ? 'daily-limit-or-order'
                  : !gap
                    ? 'no-contiguous-window'
                    : 'capacity')),
      });
    }
    const changes =
      status !== 'resolved'
        ? []
        : Array.from(new Set([...previous, ...blocks].map((b) => b.id)))
            .sort()
            .map((id) => {
              const from = previous.find((b) => b.id === id),
                to = blocks.find((b) => b.id === id);
              return {
                id,
                from,
                to,
                type: !from ? 'insert' : !to ? 'remove' : same(from, to) ? 'unchanged' : 'move',
              };
            });
    const capacity: Record<string, number> = {};
    for (const w of x.windows.slice().sort(byTime)) {
      const [a, z] = span(w);
      if (a < s.until && z > s.now && day(w.date) + DAY > s.now) capacity[w.date] = 0;
    }
    for (const w of s.windows) capacity[w.date] = (capacity[w.date] ?? 0) + w.end - w.start;
    for (const b of blocks) capacity[b.date] -= b.end - b.start;
    const risks = jobs
      .filter((j) => !!j.w.deadline)
      .flatMap((j) => {
        const block = blocks.find((b) => b.id === j.w.id);
        if (!block) return [];
        const slack = j.due - span(block)[1];
        return slack < j.w.minutes! ? [{ id: j.w.id, slack }] : [];
      })
      .sort(byId);
    return {
      status,
      blocks,
      risks,
      minutes: blocks.reduce((v, b) => v + b.end - b.start, 0),
      missing: missing.sort(byId),
      changes,
      capacity,
      verifiedMinutesAdded: 0,
    };
  }
  return { earliest: describe(early), repair: describe(repair) };
}
