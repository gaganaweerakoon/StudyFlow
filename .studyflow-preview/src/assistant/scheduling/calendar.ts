// Local civil minutes are used for placement. Convert a civil minute to UTC
// with (minute - offset) * 60000 only within this checked horizon.
import { localClock, validDay, validZone } from '../../study/intervals.ts';
export type Window = { date: string; start: number; end: number };
type Replay = { id: string; available?: boolean; release?: string; minutes?: number; deadline?: string };
type Fixed = Window & { id: string; kind?: string; subject?: string; replay?: Replay };
type Task = {
  id: string;
  subject: string;
  kind: 'recording' | 'review' | 'task';
  minutes?: number;
  available?: boolean;
  estimate?: boolean;
  requires: string[];
  deadline?: string;
  release?: string;
  evidence?: string;
  priority?: number;
  preferred?: number;
};
type Block = Window & Pick<Task, 'id' | 'subject' | 'kind'>;
export type Calendar = {
  now: string;
  zone: string;
  horizon: string;
  revision: string;
  windows: Window[];
  fixed: Fixed[];
  caps: { subjects: number; classDay: number; otherDay: number };
  work: Task[];
  noPractice?: boolean;
  protectedHours?: { subject: string; start: number; end: number }[];
  verifiedSubjects?: string[];
  history?: { id: string; verifiedMinutes?: number }[];
  disputed?: string[];
  previous?: Block[];
  locked?: string[];
  // Reopened saved blocks may move, but never disappear from a proposal.
  retain?: string[];
};
type Span = [number, number];
type Missing = { id: string; minutes?: number; reason: string };
const DAY = 1440;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: { id: string }, b: { id: string }) => cmp(a.id, b.id);
const byTime = (a: Window, b: Window) => cmp(a.date, b.date) || a.start - b.start || a.end - b.end;
const day = (s: string) => {
  const t = Date.parse(s);
  if (!validDay(s)) throw Error('Check the date');
  return t / 60000;
};
function boundary(s: string, closing: boolean) {
  const date = day(s.slice(0, 10));
  if (s.length === 10) return date + (closing ? DAY : 0);
  if (!/^T([01]\d|2[0-3]):[0-5]\d$/.test(s.slice(10))) throw Error('Check the time');
  return date + Number(s.slice(11, 13)) * 60 + Number(s.slice(14));
}
function span(w: Window): Span {
  if (
    !Number.isInteger(w.start) ||
    !Number.isInteger(w.end) ||
    w.start < 0 ||
    w.start >= DAY ||
    w.end <= w.start ||
    w.end - w.start > DAY
  )
    throw Error('Check interval');
  return [day(w.date) + w.start, day(w.date) + w.end];
}
function union(spans: Span[]) {
  const out: Span[] = [];
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const same = (a: Block, b: Block) => a.subject === b.subject && a.kind === b.kind && byTime(a, b) === 0;
function unique(rows: { id: string }[]) {
  if (rows.some((r) => !r.id) || new Set(rows.map((r) => r.id)).size !== rows.length)
    throw Error('Ambiguous identity');
}
export function snapshot(input: Calendar) {
  const x = structuredClone(input);
  const instant = Date.parse(x.now);
  if (
    !validDay(x.now.slice(0, 10)) ||
    !/^T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(x.now.slice(10)) ||
    !Number.isFinite(instant) ||
    !validZone(x.zone) ||
    !x.revision
  )
    throw Error('Check clock');
  const fmt = localClock(x.zone);
  const civil = (ms: number) => Date.parse(fmt(ms).replace(' ', 'T') + 'Z') / 60000;
  const now = civil(Math.ceil(instant / 60000) * 60000);
  const until = day(x.horizon) + DAY;
  if (!Number.isInteger(now) || until <= now || until - now > 90 * DAY)
    throw Error('Choose a horizon within 90 days');
  // The reference grid never schedules through an offset transition.
  const offset = now - Math.ceil(instant / 60000);
  for (let t = now - 180; t < until; t += 60)
    if (civil((t - offset) * 60000) !== t) throw Error('Check zone transition before planning');
  for (const b of x.previous ?? []) span(b);
  unique(x.work);
  unique(x.fixed);
  unique(x.previous ?? []);
  for (const n of [x.caps.subjects, x.caps.classDay, x.caps.otherDay])
    if (!Number.isInteger(n) || n < 0) throw Error('Check daily limits');
  for (const w of x.protectedHours ?? []) {
    if (
      !w.subject ||
      !Number.isInteger(w.start) ||
      !Number.isInteger(w.end) ||
      w.start < 0 ||
      w.end > DAY ||
      w.start >= w.end
    )
      throw Error('Check protected hours.');
  }
  const history = new Set(x.history?.map((h) => h.id));
  const work = x.work
    .filter(
      (w) =>
        !history.has(w.id) &&
        !(w.kind === 'review' && (x.noPractice || (w.evidence && x.disputed?.includes(w.evidence)))),
    )
    .sort(byId);
  const questions: Missing[] = [];
  const eligible = work.filter((w) => {
    if (
      !w.subject ||
      !Array.isArray(w.requires) ||
      (w.preferred != null && (!Number.isInteger(w.preferred) || w.preferred < 0 || w.preferred >= DAY))
    )
      throw Error('Check subject and prerequisites');
    if (w.deadline) boundary(w.deadline, true);
    if (w.release) boundary(w.release, false);
    const reason = missingFact(w);
    if (reason) questions.push({ id: w.id, reason });
    return !reason;
  });
  const locks = (x.locked ?? []).map((id) => {
    const block = x.previous?.find((p) => p.id === id);
    if (!block) throw Error('Unknown lock');
    span(block);
    return block;
  });
  unique(locks);
  // A previous proposal is not an occupied session. Preserve its hard locks
  // separately so the search can validate each against its own current slot.
  const busy = union(x.fixed.map(span));
  const windows: Window[] = [];
  for (const [from, to] of union(x.windows.map(span))) {
    let a = Math.max(from, now);
    for (const [b, e] of [...busy, [until, until]]) {
      if (e <= a) continue;
      const limit = Math.min(b, to, until);
      while (a < limit) {
        const base = Math.floor(a / DAY) * DAY,
          end = Math.min(base + DAY, limit);
        windows.push({
          date: new Date(base * 60000).toISOString().slice(0, 10),
          start: a - base,
          end: end - base,
        });
        a = end;
      }
      a = Math.max(a, e);
      if (a >= to || a >= until) break;
    }
  }
  return {
    protectedHours: x.protectedHours ?? [],
    verifiedSubjects: x.verifiedSubjects ?? [],
    zone: x.zone,
    revision: x.revision,
    instant,
    locks,
    eligible,
    questions,
    work,
    busy,
    windows,
    history,
    now,
    until,
    offset,
    fixed: x.fixed.sort(byTime),
    caps: x.caps,
  };
}

export type Snapshot = ReturnType<typeof snapshot>;
export function missingFact(w: Task) {
  if (w.available === false) return 'unavailable';
  if (w.available !== true) return 'availability';
  if (!Number.isSafeInteger(w.minutes) || w.minutes! <= 0) return 'duration';
  if (w.estimate) return 'estimated-duration';
}
export { day, DAY, cmp, byId, byTime, span, boundary, same };
export type { Task, Block, Missing };
