import type { TaskItem, GoalItem, StudySession } from '../types/studyflow';
import { syncGoalsForTaskStatusChange } from '../utils/goalProgress';
import { activeIntervals, validDay, validZone, type Past, type History } from './intervals';

type Slot = Pick<StudySession, 'date' | 'startHour' | 'durationHours'> & { zone: string };
export type Block = Omit<StudySession, 'dayIndex' | 'status' | 'recurring'> &
  Slot & {
    occurrence?: { seriesId: string; originalDate: string };
    exception?: boolean;
    removed?: boolean;
  };
export type Action =
  | { kind: 'createTask'; task: TaskItem }
  | { kind: 'complete' | 'reopen' | 'removeOccurrence' | 'cancel' | 'undo'; id: string }
  | { kind: 'schedule'; block: Block }
  | { kind: 'move'; id: string; taskId?: string; slot: Slot }
  | { kind: 'retime'; id: string; scope: 'future' | 'series'; startHour: number; zone: string }
  | { kind: 'record' | 'correct'; id: string; past: Past };
type Owner = { project: string; ownerUid: string; workspaceId: string };
export type Command = Owner & { operationId: string; baseRevision: number; action: Action };
type Receipt = {
  operationId: string;
  entityId: string;
  revision: number;
  request: string;
  invalidate: string[];
};
export type StudyState = Owner & {
  revision: number;
  subjects: string[];
  tasks: TaskItem[];
  blocks: Block[];
  goals: GoalItem[];
  history: History[];
  receipts: Receipt[];
};
const key = (v: string) => typeof v === 'string' && v.trim().length > 0;
function validSlot(s: Slot) {
  return (
    validDay(s.date) &&
    validZone(s.zone) &&
    Number.isFinite(s.startHour) &&
    s.startHour >= 0 &&
    s.startHour < 24 &&
    Number.isFinite(s.durationHours) &&
    s.durationHours > 0 &&
    s.durationHours <= 24
  );
}
function one<T extends { id: string }>(rows: T[], id: string) {
  const matches = rows.filter((r) => r.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}
export function affectedBlocks(rows: Block[], a: Extract<Action, { kind: 'retime' }>) {
  const o = one(rows, a.id)?.occurrence;
  return o
    ? rows.filter(
        (b) =>
          !b.removed &&
          !b.exception &&
          b.occurrence?.seriesId === o.seriesId &&
          (a.scope === 'series' || b.occurrence.originalDate >= o.originalDate),
      )
    : [];
}
const invalid = { status: 'invalid' } as const;
const conflict = { status: 'conflict' } as const;
// Run inside the owner's transaction. A prepared result is never a save acknowledgement.
export function applyStudy(s: StudyState, c: Command, now: number) {
  if (
    ![s.project, s.ownerUid, s.workspaceId].every(key) ||
    s.project !== c.project ||
    s.ownerUid !== c.ownerUid ||
    s.workspaceId !== c.workspaceId
  )
    return { status: 'denied' } as const;
  const a = c.action,
    operationId = c.operationId;
  const entityId = a.kind === 'createTask' ? a.task.id : a.kind === 'schedule' ? a.block.id : a.id;
  if (
    !key(operationId) ||
    !key(entityId) ||
    !Number.isSafeInteger(now) ||
    !Number.isFinite(new Date(now).getTime())
  )
    return invalid;
  const request = JSON.stringify([c.baseRevision, a]);
  const prior = s.receipts.find((r) => r.operationId === operationId);
  if (prior) return prior.request === request ? ({ status: 'replay', receipt: prior } as const) : conflict;
  if (s.revision !== c.baseRevision) return conflict;
  const next = structuredClone(s);
  const invalidate: string[] = [];
  const subject = (id: string) => s.subjects.includes(id);
  switch (a.kind) {
    case 'createTask': {
      const t = a.task;
      if (
        !key(t.title) ||
        !subject(t.subjectId) ||
        s.tasks.some((x) => x.id === t.id) ||
        (t.dueDate && !validDay(t.dueDate)) ||
        !['low', 'medium', 'high'].includes(t.priority) ||
        !['todo', 'review', 'in_progress'].includes(t.status) ||
        !Number.isFinite(t.estimatedMinutes) ||
        t.estimatedMinutes < 0 ||
        !Array.isArray(t.subtasks) ||
        new Set(t.subtasks.map((x) => x.id)).size !== t.subtasks.length ||
        t.subtasks.some((x) => !key(x.id) || !key(x.title) || typeof x.done !== 'boolean')
      )
        return invalid;
      next.tasks.push(structuredClone(t));
      break;
    }
    case 'complete':
    case 'reopen': {
      const t = one(next.tasks, a.id);
      if (!t || (a.kind === 'reopen') !== (t.status === 'done')) return invalid;
      t.status = a.kind === 'complete' ? 'done' : 'todo';
      next.goals = syncGoalsForTaskStatusChange(
        next.goals,
        t.id,
        t.status === 'done',
        new Date(now).toISOString(),
      );
      break;
    }
    case 'schedule': {
      const b = a.block,
        o = b.occurrence;
      if (
        !validSlot(b) ||
        !key(b.title) ||
        (b.subjectId && !subject(b.subjectId)) ||
        b.removed ||
        b.exception ||
        s.blocks.some((x) => x.id === b.id) ||
        (o &&
          (!key(o.seriesId) ||
            o.originalDate !== b.date ||
            s.blocks.some(
              (x) => x.occurrence?.seriesId === o.seriesId && x.occurrence.originalDate === b.date,
            )))
      )
        return invalid;
      if (b.linkedTaskId !== undefined) {
        const t = one(s.tasks, b.linkedTaskId);
        if (
          !t ||
          t.status === 'done' ||
          t.subjectId !== b.subjectId ||
          o ||
          b.countsTowardStudy === false ||
          (b.blockType && b.blockType !== 'study') ||
          s.blocks.some((x) => x.linkedTaskId === t.id)
        )
          return invalid;
      }
      next.blocks.push(structuredClone(b));
      invalidate.push(b.id);
      break;
    }
    case 'move':
    case 'removeOccurrence': {
      const b = one(next.blocks, a.id);
      if (!b || b.removed) return invalid;
      if (a.kind === 'move') {
        if (!validSlot(a.slot) || b.linkedTaskId !== a.taskId) return invalid;
        const { date, startHour, durationHours, zone } = a.slot;
        Object.assign(b, { date, startHour, durationHours, zone });
      } else {
        if (!b.occurrence) return invalid;
        b.removed = true;
      }
      if (b.occurrence) b.exception = true;
      invalidate.push(b.id);
      break;
    }
    case 'retime': {
      const rows = affectedBlocks(next.blocks, a);
      if (!rows.length || !['series', 'future'].includes(a.scope)) return invalid;
      for (const b of rows) {
        b.startHour = a.startHour;
        b.zone = a.zone;
        if (!validSlot(b)) return invalid;
        invalidate.push(b.id);
      }
      break;
    }
    case 'record':
    case 'correct':
    case 'cancel':
    case 'undo': {
      let row = one(next.history, a.id);
      if (a.kind === 'record') {
        if (next.history.some((h) => h.id === a.id)) return conflict;
        row = { id: a.id, versions: [] };
        next.history.push(row);
      } else if (!row) return invalid;
      if (a.kind === 'undo') {
        if (row.versions.length < 2) return invalid;
        row.versions.push(structuredClone(row.versions.at(-2) ?? null));
      } else if (a.kind === 'cancel') {
        if (!row.versions.at(-1)) return invalid;
        row.versions.push(null);
      } else {
        if (
          !('past' in a) ||
          !subject(a.past.subjectId) ||
          !activeIntervals(a.past, now) ||
          (a.kind === 'correct' && !row.versions.at(-1))
        )
          return invalid;
        row.versions.push(structuredClone(a.past));
      }
      break;
    }
    default:
      return invalid;
  }
  const receipt = { operationId, entityId, revision: ++next.revision, request, invalidate };
  next.receipts.push(receipt);
  return { status: 'prepared', next, receipt } as const;
}
