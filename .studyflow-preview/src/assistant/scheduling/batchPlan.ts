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
export function planBatch(
  turn: BatchHost['turn'],
  read: () => Live,
  now: () => number,
  workspace = () => read().workspace,
) {
  function current() {
    const { tasks, sessions, ...scope } = read();
    const originals = (scope.existing ?? []).map((b) => {
      const before = target(sessions, b.session);
      if (
        before.linkedTaskId !== b.id ||
        before.subjectId !== b.subject ||
        before.status !== 'upcoming' ||
        before.seriesId ||
        before.recurring ||
        before.date !== b.date ||
        Math.abs(before.startHour * 60 - b.start) > 1e-7 ||
        Math.abs(before.durationHours * 60 - (b.end - b.start)) > 1e-7
      )
        throw Error('The original Planner block changed.');
      return before;
    });
    const selected = scope.selected.map((id) => {
      const t = target(tasks, id);
      if (t.status === 'done' || t.subjectId !== target(scope.calendar.work, id).subject)
        throw Error('Check your task.');
      const existing = scope.existing?.find((b) => b.id === id);
      const linked = sessions.filter((s) => s.linkedTaskId === id && s.status !== 'missed');
      if (existing ? linked.length !== 1 || linked[0].id !== existing.session : linked.length)
        throw Error('Check the original Planner link.');
      for (const ref of [id, ...(existing ? [existing.session] : [])]) {
        const refs = turn.context().selection.live.filter((row) => row.id === ref);
        if (
          ref === t.subjectId ||
          refs.length !== 1 ||
          refs[0].profile !== scope.profile ||
          refs[0].subject !== t.subjectId ||
          refs[0].revision !== String(scope.revision)
        )
          throw Error('Review the current task and Planner block.');
      }
      return t;
    });
    return { ...scope, targets: selected, originals };
  }
  const draft = prepare(turn, current);
  const live = current();
  const keys = new Map(draft.blocks.map((b, i) => [b.id, 'row-' + i]));
  const expected: BlockChange[] = draft.blocks.map(({ id, kind, date, start, end }) => {
    const task = target(live.targets, id);
    const title = (kind === 'recording' ? 'Replay · ' : kind === 'review' ? 'Review · ' : '') + task.title;
    const before = live.originals.find((s) => s.linkedTaskId === id);
    return {
      kind: 'block',
      date,
      start,
      end,
      zone: live.calendar.zone,
      title: before?.title ?? title,
      linkedTaskId: id,
      ...(before ? { move: { before: structuredClone(before) } } : {}),
    };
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
    workspace,
    now,
    zone: () => read().calendar.zone,
    calendar: (blocks) => {
      if (!blocks.length || !draft.validate(draft.blocks)) return false;
      // B can narrow the group in the final dialog. Recheck the complete
      // subset against unchanged originals, never infer missing parents.
      const selected = blocks.map((b) => b.linkedTaskId);
      const indexes = expected.flatMap((b, i) => (selected.includes(b.linkedTaskId) ? [i] : []));
      if (JSON.stringify(blocks) !== JSON.stringify(indexes.map((i) => expected[i]))) return false;
      if (indexes.length === expected.length) return true;
      try {
        const ids = indexes.map((i) => draft.blocks[i].id);
        const subset = prepare(turn, () => ({ ...current(), selected: ids }));
        return subset.validate(indexes.map((i) => draft.blocks[i]));
      } catch {
        return false;
      }
    },
  };
  return { host, batch };
}
