import { canonicalJson, canonicalJsonSha256 as hash } from '../../../domain/canonicalJson';
import type { ExactDesktopWorkspaceWriter } from '../../../domain/persistenceTypes';
import type { PipWriteReceipt, WorkspaceSnapshot } from '../../../domain/workspaceTypes';
import type { Proposal } from '../contracts';
import { project, type Approval } from '../recovery';

import { batchRows, type Batch } from './batches';

type Change =
  | Batch
  | { kind: 'note'; title: string; content: string }
  | { kind: 'card'; deckId: string; front: string; back: string }
  | { kind: 'practice'; title: string; prompt: string; answer: string; explanation: string; minutes: number }
  | { kind: 'schedule'; title: string; date: string; minutes: number };

export interface StudyAction {
  operation: string;
  profile: string;
  subject: string;
  topic: string;
  expectedRevision: number;
  change: Change;
  // Host-selected attempt that motivated this suggestion, if any.
  attempt?: string;
}

function requireAction(ok: unknown, message = 'Invalid study action.'): asserts ok {
  if (!ok) throw Error(message);
}

function text(value: string) {
  requireAction(typeof value === 'string' && value.trim());
  return value;
}

function minutes(value: number) {
  requireAction(Number.isSafeInteger(value) && value > 0 && value <= 1440);
  return value;
}

function one<T extends { id: string }>(rows: T[], id: string) {
  const matches = rows.filter(row => row.id === text(id));
  requireAction(matches.length === 1, 'Missing or ambiguous selection.');
  return matches[0];
}

// Only independent attempts can drive coaching. A hinted result remains
// assisted even if a later child was recorded without further hints.
export function feedback(data: WorkspaceSnapshot, profile: string, subject: string) {
  requireAction(!one(data.subjects, subject).archived);
  text(profile);
  const ledger = data.pipRecovery;
  requireAction(!ledger || ledger.profile === profile, 'Wrong practice profile.');
  const assisted = new Set<string>();
  for (const entry of ledger?.entries ?? []) {
    if (entry.assisted || entry.parents.some(id => assisted.has(id))) assisted.add(entry.id);
  }
  const rows = project(ledger).filter(row => row.subject === subject);
  const independent = rows.filter(row => !assisted.has(row.id));
  const latest = independent.at(-1);
  return {
    independent,
    suggestion: latest ? {
      attempt: latest.id,
      message: latest.score < 2
        ? 'Review the two rate definitions and try another question independently.'
        : 'Try a different reaction without hints.',
    } : null,
    hinted: rows.filter(row => assisted.has(row.id)).map(row => ({ ...row, assisted: true })),
  };
}

function addition(data: WorkspaceSnapshot, op: StudyAction, id: string) {
  const { subject: subjectId, topic: topicId, change } = op;
  const subject = one(data.subjects, subjectId);
  requireAction(!subject.archived, 'Archived subject.');
  if (change.kind === 'pack' || change.kind === 'blocks') {
    requireAction(topicId === subjectId);
    return { batch: batchRows(data, subjectId, id, change) };
  }
  const topic = one(subject.chapters.flatMap(chapter => chapter.topics), topicId);
  const syllabusLinks = { topicIds: [topic.id] };
  switch (change.kind) {
    case 'note':
      return { notes: { id, subjectId, syllabusLinks, folderId: 'notes', title: text(change.title),
        content: text(change.content), pinned: false, tags: [], linkedResources: [], attachments: [],
        pdfHighlights: [], updatedAt: 'Just now' } };
    case 'card': {
      const deck = one(data.decks, change.deckId);
      requireAction(deck.subjectId === subjectId && deck.syllabusLinks?.topicIds?.includes(topicId),
        'Select a deck linked to this subject and topic.');
      return { flashcards: { id, deckId: deck.id, front: text(change.front), back: text(change.back),
        intervalDays: 1, easeFactor: 2.5, dueToday: true, mastery: 'new' as const } };
    }
    case 'practice':
      return { quizzes: { id, subjectId, syllabusLinks, title: text(change.title),
        durationMinutes: minutes(change.minutes), difficulty: 'Standard' as const,
        questions: [{ id: id + '-q', type: 'short' as const, topic: topic.title, prompt: text(change.prompt),
          correctAnswer: text(change.answer), explanation: text(change.explanation) }] } };
    case 'schedule': {
      const dueDate = text(change.date);
      requireAction(/^\d{4}-\d{2}-\d{2}$/.test(dueDate) && Number.isFinite(Date.parse(dueDate))
        && new Date(dueDate).toISOString().slice(0, 10) === dueDate, 'Invalid study date.');
      return { tasks: { id, subjectId, topicId, title: text(change.title), dueDate, dueLabel: dueDate,
        estimatedMinutes: minutes(change.minutes), description: '', subtasks: [],
        priority: 'medium' as const, status: 'todo' as const } };
    }
    default: throw Error('Unsupported study action.');
  }
}

const routes = { pack:'notes', blocks:'planner', note: 'notes', card: 'flashcards', practice: 'practice', schedule: 'tasks' } as const;

function plan(data: WorkspaceSnapshot, op: StudyAction) {
  const { profile, operation, subject, expectedRevision } = op;
  requireAction(Number.isSafeInteger(expectedRevision) && expectedRevision >= 0);
  const key = 'study-' + hash([text(profile), text(operation)]);
  const id = 'pip-' + hash(op);
  requireAction(!data.pipRecovery || data.pipRecovery.profile === profile, 'Wrong practice profile.');
  const prior = data.pipWriteReceipts?.[key];
  if (prior) {
    requireAction(prior.link?.itemId === id, 'Operation conflict.');
    return { kind: 'duplicate', receipt: prior } as const;
  }
  if (op.attempt !== undefined) {
    requireAction(feedback(data, profile, subject).independent.some(row => row.id === op.attempt),
      'Review the independent attempt again.');
  }
  const add = addition(data, op, id);
  const receipt: PipWriteReceipt = {
    summary: 'Created ' + op.change.kind,
    link: { route: op.change.kind === 'pack' && !op.change.note
      ? op.change.cards ? 'flashcards' : 'practice' : routes[op.change.kind], label: 'Open ' + op.change.kind, itemId: id },
  };
  const collection = Object.keys(add)[0] as keyof typeof add;
  if (collection !== 'batch') requireAction(!data[collection].some(row => row.id === id), 'Target already exists.');
  const diff = canonicalJson({ add, receipt, key, topic: op.topic, subject,
    practiceRevision: op.attempt === undefined ? null : data.pipRecovery?.fingerprint });
  return { kind: 'create', add, key, receipt, diff } as const;
}

// The live target of a create is its existing syllabus topic. The diff names
// the new item, exact fields and receipt. Never apply a caller-provided patch.
export function previewAction(data: WorkspaceSnapshot, op: StudyAction, expiresAt: number): Proposal {
  const result = plan(data, op);
  requireAction(result.kind === 'create', 'Already committed.');
  return { operation: op.operation, subject: op.subject, diff: result.diff, expiresAt,
    target: { profile: op.profile, id: op.topic, revision: String(op.expectedRevision) } };
}

// The host owns the same exclusive, flushed offline lane as commitRecovery.
export async function commitAction(writer: ExactDesktopWorkspaceWriter, input: StudyAction,
  { turn, token }: Approval, current: () => boolean) {
  const op = structuredClone(input);
  function check() {
    turn.check();
    requireAction(current() && !writer.isFenced?.() && turn.scope.profile === op.profile
      && turn.scope.retention === 'normal' && turn.allowed.study
      && (turn.allowed.notes || (op.change.kind !== 'note' && !(op.change.kind === 'pack' && op.change.note))), 'Action unavailable.');
  }
  check();
  const start = await writer.inspect();
  check();
  requireAction(start && start.revision === writer.getRevision(), 'Workspace changed.');
  const result = plan(start.data, op);
  if (result.kind === 'duplicate') return result;
  requireAction(start.revision === op.expectedRevision && turn.scope.workspaceRevision === String(start.revision),
    'Refresh the study draft.');
  const approved = turn.consume(token);
  requireAction(approved.operation === op.operation && approved.subject === op.subject
    && approved.target.id === op.topic && approved.target.profile === op.profile
    && approved.target.revision === String(start.revision) && approved.diff === result.diff, 'Review changed.');
  const { add, receipt, key } = result;
  const snapshot: WorkspaceSnapshot = { ...start.data,
    pipWriteReceipts: { ...start.data.pipWriteReceipts, [key]: receipt } };
  if (add.batch) {
    const { notes, decks, quizzes, flashcards, sessions } = add.batch;
    if (notes) snapshot.notes = [...notes,...snapshot.notes];
    if (decks) snapshot.decks = [...decks,...snapshot.decks];
    if (quizzes) snapshot.quizzes = [...quizzes,...snapshot.quizzes];
    if (flashcards) snapshot.flashcards = [...flashcards,...snapshot.flashcards];
    if (sessions) snapshot.sessions = [...snapshot.sessions,...sessions];
  }
  if (add.notes) snapshot.notes = [add.notes, ...snapshot.notes];
  if (add.flashcards) snapshot.flashcards = [add.flashcards, ...snapshot.flashcards];
  if (add.quizzes) snapshot.quizzes = [add.quizzes, ...snapshot.quizzes];
  if (add.tasks) snapshot.tasks = [add.tasks, ...snapshot.tasks];
  check();
  requireAction(writer.getRevision() === start.revision && !writer.hasPending() && !writer.isBusy());
  try {
    await writer.saveExact(snapshot);
  } catch {
    // The write may have committed before acknowledgement was lost.
  }
  const actual = await writer.inspect().catch(() => null);
  if (actual && actual.revision === start.revision && writer.getRevision() === start.revision
    && hash(actual.data) === hash(start.data)) throw Error('No commit. Review again.');
  if (!actual || actual.revision !== start.revision + 1 || hash(actual.data) !== hash(snapshot)
    || (writer.getRevision() !== actual.revision && !writer.adoptCommittedRevision(start.revision, actual.revision))) {
    writer.fence?.('Study action save uncertain. Reload before editing.');
    throw Error('Verify the saved workspace.');
  }
  return { kind: 'committed', receipt, snapshot } as const;
}
