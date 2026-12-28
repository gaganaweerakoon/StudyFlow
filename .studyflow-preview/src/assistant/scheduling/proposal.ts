import { verify } from './validate.ts';
import { compare } from './schedule.ts';
import type { Calendar, Block } from './calendar.ts';
import type { startTurn } from '../intelligence/controller/index.ts';

type Turn = ReturnType<typeof startTurn>;
type Mode = 'earliest' | 'repair';
export type Current = {
  existing?: (Block & { session: string })[];
  calendar: Calendar;
  workspace: string;
  revision: number;
  profile: string;
  selected: string[];
  mode: Mode;
  conversation: string;
};

function check(condition: unknown): asserts condition {
  if (!condition) throw new TypeError('The plan or selection changed. Compare again.');
}
function signature(value: Current) {
  const { calendar, ...scope } = value;
  return JSON.stringify({
    ...scope,
    calendar: { ...calendar, now: Math.ceil(Date.parse(calendar.now) / 60000) },
  });
}
// A short-lived binding, owned by trusted UI. It holds no permission to write.
// read() must rebuild from present authorized rows, never from the preview.
export function prepare(turn: Turn, read: () => Current) {
  const current = () => {
    const context = turn.context();
    check(turn.allowed.study && turn.scope.retention === 'normal');
    const value = read();
    check(
      value.profile === turn.scope.profile &&
        value.workspace.trim() &&
        value.conversation.trim() &&
        String(value.revision) === turn.scope.workspaceRevision,
    );
    check(value.calendar.revision === turn.scope.workspaceRevision);
    const { selected, calendar } = value;
    check(selected.length && new Set(selected).size === selected.length);
    const rows = selected.map((id) => calendar.work.find((w) => w.id === id));
    const subject = rows[0]?.subject;
    check(subject && rows.every((w) => w?.subject === subject));
    const refs = context.selection.live.filter((r) => r.id === subject);
    check(
      refs.length === 1 &&
        refs[0].subject === subject &&
        refs[0].profile === value.profile &&
        refs[0].revision === String(value.revision),
    );
    turn.check();
    return { value, subject };
  };
  const { value, subject } = current();
  const stamp = signature(value);
  const { calendar, selected } = value;
  const plan = compare(calendar)[value.mode];
  check(plan.status === 'resolved');
  const blocks = plan.blocks.filter((b) => selected.includes(b.id));
  check(blocks.length === selected.length);
  // A prior preview alone has no durable identity. Retain only rows the
  // host can match to a unique, still-current persisted session.
  const existing = structuredClone(value.existing ?? []);
  check(new Set(existing.map((b) => b.session)).size === existing.length);
  check(new Set(existing.map((b) => b.id)).size === existing.length);
  for (const row of existing) {
    check(
      row.session &&
        calendar.previous?.some(
          (prev) =>
            prev.id === row.id &&
            prev.subject === row.subject &&
            prev.kind === row.kind &&
            prev.date === row.date &&
            prev.start === row.start &&
            prev.end === row.end,
        ),
    );
  }
  const retained = existing.filter((b) => !selected.includes(b.id));
  const all = [...retained, ...blocks];
  const validateSet = (x: Calendar) =>
    verify({ ...x, locked: x.locked?.filter((id) => all.some((b) => b.id === id)) }, all);
  check(validateSet(calendar));
  const changes = blocks.map((to) => {
    const from = existing.find((b) => b.id === to.id);
    if (!from) return { id: to.id, type: 'insert', to } as const;
    check(from.subject === to.subject && from.kind === to.kind);
    check(from.date !== to.date || from.start !== to.start || from.end !== to.end);
    return { id: to.id, type: 'move', from, to } as const;
  });
  function validate(candidate: Block[]) {
    try {
      const next = current().value;
      check(signature(next) === stamp);
      check(
        candidate.length === blocks.length &&
          candidate.every((b, i) => {
            const expected = blocks[i];
            return (
              b.id === expected.id &&
              b.kind === expected.kind &&
              b.date === expected.date &&
              b.start === expected.start &&
              b.end === expected.end &&
              b.subject === expected.subject
            );
          }),
      );
      return validateSet(next.calendar);
    } catch {
      return false;
    }
  }
  return { subject, blocks: structuredClone(blocks), changes: structuredClone(changes), validate };
}

// The host supplies a currently eligible D task in calendar.work, refreshed
// from the permitted practice ledger on each read. It must also check D's
// source binding independently when dispatching the entire mixed batch.
export function tutorBlock(turn: Turn, read: () => Current, title: string) {
  const live = () => {
    const x = read();
    const task = x.calendar.work.find((t) => t.id === x.selected[0]);
    check(x.selected.length === 1 && task?.kind === 'review' && !x.calendar.noPractice && title.trim());
    return x;
  };
  const draft = prepare(turn, live);
  check(draft.changes[0].type === 'insert');
  const { date, start, end } = draft.blocks[0];
  const zone = live().calendar.zone;
  const block = { kind: 'block', date, start, end, zone, title } as const;
  function calendar(rows: readonly (typeof block)[]) {
    const row = rows[0];
    return (
      rows.length === 1 &&
      row.kind === 'block' &&
      row.date === date &&
      row.start === start &&
      row.end === end &&
      row.zone === zone &&
      row.title === title &&
      Object.keys(row).length === 6 &&
      draft.validate(draft.blocks)
    );
  }
  check(calendar([block]));
  return { block: Object.freeze(block), calendar };
}
