import type { TaskItem, StudySession } from '../../types/studyflow';
import type { Batch, BatchHost, BlockChange } from '../intelligence/actions/batch';
import { prepare, type Current } from './proposal.ts';

export type Live = Current & { tasks: TaskItem[]; sessions: StudySession[] };

function target<T extends { id: string }>(rows: T[], id: string) {
  const matched = rows.filter((r) => r.id === id);
  if (matched.length !== 1) throw Error('Check the selected task.');
  return matched[0];
}

// Trusted Study Tools host only. This returns an inert review for B's writer.
// It neither mints approval nor writes to the workspace.
export function planBatch(turn: BatchHost['turn'], read: () => Live, now: () => number) {
  function current() {
    const { tasks, sessions, ...scope } = read();
    const selected = scope.selected.map((id) => {
      const t = target(tasks, id);
      if (t.status === 'done' || t.subjectId !== target(scope.calendar.work, id).subject)
        throw Error('Check your task.');
      const existing = scope.existing?.find((b) => b.id === id);
      const linked = sessions.filter((s) => s.linkedTaskId === id && s.status !== 'missed');
      if (existing || linked.length) throw Error('A saved session needs a reviewed move.');
      return t;
    });
    return { ...scope, targets: selected };
  }
  const draft = prepare(turn, current);
  const live = current();
  const keys = new Map(draft.blocks.map((b, i) => [b.id, 'row-' + i]));
  const expected: BlockChange[] = draft.blocks.map(({ id, kind, date, start, end }) => {
    const task = target(live.targets, id);
    const title = (kind === 'recording' ? 'Replay · ' : kind === 'review' ? 'Review · ' : '') + task.title;
    return { kind: 'block', date, start, end, zone: live.calendar.zone, title };
  });
  const rows = draft.blocks.map(({ id }, i) => ({
    id: keys.get(id)!,
    change: structuredClone(expected[i]),
    requires: target(live.calendar.work, id).requires.flatMap((parent) =>
      keys.has(parent) ? [keys.get(parent)!] : [],
    ),
  }));
  const batch: Batch = {
    operation: crypto.randomUUID(),
    profile: live.profile,
    workspace: live.workspace,
    subject: draft.subject,
    expectedRevision: live.revision,
    expiresAt: turn.scope.expiresAt,
    rows,
    selected: rows.map((r) => r.id),
  };
  const host: BatchHost = {
    turn,
    workspace: () => read().workspace,
    now,
    zone: () => read().calendar.zone,
    calendar: (blocks) => JSON.stringify(blocks) === JSON.stringify(expected) && draft.validate(draft.blocks),
  };
  return { host, batch };
}
