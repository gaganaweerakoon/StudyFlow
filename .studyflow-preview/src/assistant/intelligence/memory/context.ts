import type { startTurn } from '../controller/index.ts';
import type { TaskItem } from '../../../types/studyflow.ts';

type Turn = ReturnType<typeof startTurn>;

// The host increments topicEpoch on reset or topic change, including a switch back.
// Scope.epoch covers permission and profile changes. Never persist this reference.
type Origin = Readonly<{ workspace: string; conversation: string; topicEpoch: number }>;
type Reference = Origin & Readonly<{
  profile: string; epoch: number; workspaceRevision: string; expiresAt: number;
  id: string; subjectId: string; revision: string;
}>;

export type LiveTask = Readonly<Pick<TaskItem, 'id' | 'subjectId' | 'title' | 'dueDate' | 'status'> & {
  profile: string; revision: string; subjectName: string;
  // Already verified by the live host. Missing time is not a zero-minute observation.
  studiedMinutes?: number;
}>;

// Only for a task read. The caller routes edits elsewhere and supplies a parsed
// title or a trusted UI selection. An empty query is a short follow-up.
export type TaskQuery = Readonly<{
  selectedId?: string; subjectId?: string; title?: string; recent?: Reference;
}>;

const denied = Object.freeze({ kind: 'denied' } as const);
const refresh = Object.freeze({ kind: 'refresh' } as const);
const narrow = Object.freeze({ kind: 'clarify', choices: Object.freeze([]), more: true } as const);
const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase();
const label = (value: string) => value.length <= 160 ? value : value.slice(0, 159) + '…';
const fits = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length <= 8192;

function choice(row: LiveTask) {
  return Object.freeze({ id: row.id, subjectId: row.subjectId, subjectName: label(row.subjectName),
    title: label(row.title), dueDate: row.dueDate });
}

// No cached answer, summary or document text is an input to target resolution.
// Keep only the newest resolved reference in the host. Clear it on any other outcome.
export function resolveTaskContext(
  turn: Turn, origin: Origin, query: TaskQuery, live: () => readonly LiveTask[], now: number,
) {
  const { scope, selection, prompt } = turn.context();
  if (!turn.allowed.study || !origin.workspace.trim() || !origin.conversation.trim()
    || !Number.isSafeInteger(origin.topicEpoch) || origin.topicEpoch < 0
    || !Number.isSafeInteger(now) || now < 0 || now >= scope.expiresAt) return denied;

  const { selectedId, subjectId, recent, title } = query;
  const carry = selectedId === undefined && title === undefined ? recent : undefined;
  if (carry && (!turn.allowed.history || carry.profile !== scope.profile || carry.epoch !== scope.epoch
    || carry.workspace !== origin.workspace || carry.conversation !== origin.conversation
    || carry.topicEpoch !== origin.topicEpoch || carry.workspaceRevision !== scope.workspaceRevision
    || !(now < carry.expiresAt) || (subjectId !== undefined && carry.subjectId !== subjectId))) return refresh;

  const target = selectedId ?? carry?.id;
  const byId = new Map<string, LiveTask | null>();
  for (const row of live()) byId.set(row.id, byId.has(row.id) ? null : row);
  turn.check();

  const matches: LiveTask[] = [];
  const seen = new Set<string>();
  for (const ref of selection.live) {
    if (seen.has(ref.id)) return refresh;
    seen.add(ref.id);
    if (target !== undefined && target !== ref.id) continue;
    if (subjectId !== undefined && subjectId !== ref.subject) continue;
    const row = byId.get(ref.id);
    if (!row || row.profile !== scope.profile || row.subjectId !== ref.subject || row.revision !== ref.revision
      || (carry && (carry.revision !== row.revision || carry.subjectId !== row.subjectId))) return refresh;
    if (target === undefined && title !== undefined && normalize(row.title) !== normalize(title)) continue;
    matches.push(row);
  }

  if (!matches.length) return refresh;
  if (matches.length > 1 || (target === undefined && title === undefined && subjectId === undefined)) {
    const choices = matches.slice(0, 6).map(choice);
    const result = Object.freeze({ kind: 'clarify', choices: Object.freeze(choices),
      more: matches.length > choices.length } as const);
    return fits(result) ? result : narrow;
  }

  const row = matches[0];
  const fact = Object.freeze({ ...choice(row), status: row.status, studiedMinutes: row.studiedMinutes,
    revision: row.revision, reason: selectedId !== undefined ? 'selection' : carry ? 'follow-up' : 'match' });
  const reference = Object.freeze({ workspace: origin.workspace, conversation: origin.conversation,
    topicEpoch: origin.topicEpoch, profile: scope.profile, epoch: scope.epoch,
    workspaceRevision: scope.workspaceRevision, expiresAt: scope.expiresAt,
    id: row.id, subjectId: row.subjectId, revision: row.revision });
  // Keep authorized handles, never inline document contents or preference values.
  // If the selection will not fit, request narrowing instead of slicing identifiers.
  const result = Object.freeze({ kind: 'resolved', instruction: prompt, fact, reference,
    preferences: selection.preferences, evidence: selection.documents } as const);
  return fits(result) ? result : narrow;
}

// One instance per chat. The router calls clear on reset and non-task topics.
// Never put a reference in a transcript, a provider request or a durable store.
export function createTaskReader() {
  let last: { turn: string; reference: Reference } | undefined;

  function clear() { last = undefined; }

  function read(turn: Turn, origin: Origin, query: Omit<TaskQuery, 'recent'>,
    live: () => readonly LiveTask[], now: number, previousTurn?: string) {
    const recent = last && previousTurn === last.turn ? last.reference : undefined;
    // Also clear on any exception, denial, ambiguity or expired binding.
    clear();
    const result = resolveTaskContext(turn, origin, { ...query, recent }, live, now);
    if (result.kind === 'resolved' && turn.allowed.history) {
      last = { turn: turn.scope.turn, reference: result.reference };
    }
    return result;
  }

  return Object.freeze({ read, clear });
}
