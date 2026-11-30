import type { Subject, TaskItem } from '../types/studyflow';
import type { CommandLink } from './commands';
import type { ConversationScopeBoundary } from './conversationScope';
import type { WorkspaceChannelId } from './mentions';
import { normalizeSubjectQuery, resolveSubjectReference } from './subjectAliases';
import type { PriorReferenceIntent } from './turnMeaning';

export const BOUND_TASK_UNAVAILABLE_REPLY =
  'That task is no longer available in your current workspace context. Run /due or /tasks to select an available task.';

export const BOUND_TASK_UNAVAILABLE_NOTICE =
  'That task is no longer available in your current workspace context. Run /due or /tasks to select an available task.';

const MAX_EXPLANATION_CHARS = 6_000;
const MAX_UTTERANCE_CHARS = 200;

/**
 * Plain JSON-serializable provenance snapshot persisted on a bound turn's
 * `turnContext` so reload, chained language restatements, and read-only
 * Regenerate/Retry can revalidate the exact task, subject identity, and
 * originating turns live against workspace state.
 */
export interface BoundTaskSnapshot {
  taskId: string;
  expectedSubjectId: string | null;
  expectedSubjectName: string | null;
  expectedSubjectCode: string | null;
  originMessageId: string;
  restateAnswerMessageId?: string;
  mode: PriorReferenceIntent;
}

export interface BoundTaskMessageLike {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  state?: 'streaming' | 'complete' | 'stopped' | 'error';
  localCommand?: boolean;
  scopeClearBoundary?: boolean;
  commandLinks?: CommandLink[];
  commandReview?: unknown;
  pendingEdits?: unknown[];
  appliedActions?: string[];
  turnContext?: {
    boundTask?: BoundTaskSnapshot;
  };
}

export type BoundTaskCandidate =
  | {
      kind: 'candidate_task';
      taskId: string;
      expectedSubjectId: string | null;
      originMessageId: string;
    }
  | {
      kind: 'bound_discussion';
      taskId: string;
      expectedSubjectId: string | null;
      expectedSubjectName: string | null;
      expectedSubjectCode: string | null;
      originMessageId: string;
      restateAnswerMessageId: string;
      previousAnswerText: string;
    };

export interface ValidatedBoundTask {
  task: TaskItem;
  subject?: Subject;
  snapshot: BoundTaskSnapshot;
  previousAnswerText?: string;
}

export interface BoundTaskPayload {
  context: string;
  clientContextLine: string;
  languageTitle?: string;
  channels: WorkspaceChannelId[];
}

function clip(text: string, max: number): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, max);
}

function clipExplanation(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_EXPLANATION_CHARS) return trimmed;
  return trimmed.slice(0, MAX_EXPLANATION_CHARS - 1) + '…';
}

function norm(value: string | undefined | null): string {
  return value ? normalizeSubjectQuery(value) : '';
}

function computeClearFloor(
  messages: readonly BoundTaskMessageLike[],
  boundary?: ConversationScopeBoundary,
  isHistoricalPrefix = false,
): number {
  let inlineClearIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].scopeClearBoundary) {
      inlineClearIdx = i;
      break;
    }
  }

  let convFloor = 0;
  if (boundary && boundary.afterMessageId !== null) {
    const anchorIdx = messages.findIndex((msg) => msg.id === boundary.afterMessageId);
    if (anchorIdx >= 0) {
      convFloor = anchorIdx + 1;
    } else if (!isHistoricalPrefix) {
      convFloor = messages.length;
    }
  }

  return Math.max(inlineClearIdx + 1, convFloor);
}

function isValidBoundTaskSnapshotShape(value: unknown): value is BoundTaskSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  if (typeof s.taskId !== 'string' || !s.taskId.trim()) return false;
  if (s.expectedSubjectId !== null && typeof s.expectedSubjectId !== 'string') return false;
  if (s.expectedSubjectName !== null && typeof s.expectedSubjectName !== 'string') return false;
  if (s.expectedSubjectCode !== null && typeof s.expectedSubjectCode !== 'string') return false;
  if (typeof s.originMessageId !== 'string' || !s.originMessageId.trim()) return false;
  if (s.restateAnswerMessageId !== undefined && typeof s.restateAnswerMessageId !== 'string') return false;
  if (s.mode !== 'prior_item_tutor' && s.mode !== 'language_restatement') return false;
  return true;
}

function hasSingleConcreteTaskLink(
  message: BoundTaskMessageLike,
  expectedTaskId?: string,
): { taskId: string; expectedSubjectId: string | null } | null {
  if (message.role !== 'assistant' || !message.localCommand || message.scopeClearBoundary) return null;
  if (!Array.isArray(message.commandLinks) || message.commandLinks.length === 0) return null;

  const concreteLinks = message.commandLinks.filter(
    (link) => typeof link.itemId === 'string' && link.itemId.trim().length > 0,
  );
  if (concreteLinks.length === 0) return null;

  // Fail closed on mixed-route results (e.g., planner session + task in /agenda, or note + task in /find).
  if (concreteLinks.some((link) => link.route !== 'tasks')) return null;

  const uniqueById = new Map<string, CommandLink>();
  for (const link of concreteLinks) {
    uniqueById.set(link.itemId!, link);
  }
  if (uniqueById.size !== 1) return null;

  const [onlyLink] = uniqueById.values();
  const taskId = onlyLink.itemId!;
  if (expectedTaskId !== undefined && taskId !== expectedTaskId) return null;

  return {
    taskId,
    expectedSubjectId: onlyLink.subjectId ? onlyLink.subjectId : null,
  };
}

/**
 * Inspects ONLY the immediately preceding turn of the current conversation (bounded
 * strictly by `scopeClearBoundary`) to detect either:
 * - `candidate_task`: a local read reply containing exactly 1 concrete task link; or
 * - `bound_discussion`: a completed tutoring reply paired with a valid persisted
 *   `turnContext.boundTask` snapshot whose originating local-read turn is still
 *   present at or after the Clear boundary.
 */
export function extractSingleCandidateTaskLink(
  messages: readonly BoundTaskMessageLike[],
  scopeClearBoundary?: ConversationScopeBoundary,
  isHistoricalPrefix = false,
): BoundTaskCandidate | null {
  if (messages.length === 0) return null;
  const scanStart = computeClearFloor(messages, scopeClearBoundary, isHistoricalPrefix);
  const lastIdx = messages.length - 1;
  if (lastIdx < scanStart) return null;

  const last = messages[lastIdx];

  // Case A: direct follow-up to a local read with exactly 1 concrete task link.
  const direct = hasSingleConcreteTaskLink(last);
  if (direct) {
    return {
      kind: 'candidate_task',
      taskId: direct.taskId,
      expectedSubjectId: direct.expectedSubjectId,
      originMessageId: last.id,
    };
  }

  // Case B: chained language-only restatement immediately following a completed bound-task reply.
  if (
    last.role === 'assistant' &&
    last.state === 'complete' &&
    !last.localCommand &&
    !last.scopeClearBoundary &&
    !last.commandReview &&
    !last.pendingEdits?.length &&
    !last.appliedActions?.length &&
    last.text.trim().length > 0 &&
    lastIdx - 1 >= scanStart
  ) {
    const prevUser = messages[lastIdx - 1];
    if (
      prevUser.role === 'user' &&
      !prevUser.scopeClearBoundary &&
      isValidBoundTaskSnapshotShape(prevUser.turnContext?.boundTask)
    ) {
      const snap = prevUser.turnContext!.boundTask!;
      // Verify originating local-read turn provenance still exists at or after the Clear boundary.
      const originIdx = messages.findIndex((msg) => msg.id === snap.originMessageId);
      if (originIdx < scanStart || originIdx >= lastIdx - 1) return null;
      if (!hasSingleConcreteTaskLink(messages[originIdx], snap.taskId)) return null;

      return {
        kind: 'bound_discussion',
        taskId: snap.taskId,
        expectedSubjectId: snap.expectedSubjectId,
        expectedSubjectName: snap.expectedSubjectName,
        expectedSubjectCode: snap.expectedSubjectCode,
        originMessageId: snap.originMessageId,
        restateAnswerMessageId: last.id,
        previousAnswerText: clipExplanation(last.text),
      };
    }
  }

  return null;
}

export interface LiveTaskValidationOptions {
  includeWorkspace: boolean;
  isTemporaryChat?: boolean;
  generateImage?: boolean;
  excludedChannels: readonly WorkspaceChannelId[];
  skipScopeForTurn?: boolean;
  scopedSubjectId?: string;
  expectedSubjectId?: string | null;
  expectedSubjectName?: string | null;
  expectedSubjectCode?: string | null;
}

/**
 * Re-validates a task ID and its subject identity strictly against LIVE workspace state.
 * Fails closed on: workspace off, temporary chat, image generation, Skip once, `#tasks`
 * exclusion, deleted task, moved task (`subjectId` changed), deleted/archived subject,
 * same-ID subject name/code repurposing, conflicting active scope, or `#syllabus`
 * exclusion on a subject-owned task.
 */
export function validateBoundTaskRecord(
  taskId: string,
  workspace: { tasks: readonly TaskItem[]; subjects: readonly Subject[] },
  options: LiveTaskValidationOptions,
): { task: TaskItem; subject?: Subject } | null {
  if (
    !taskId ||
    !options.includeWorkspace ||
    options.isTemporaryChat ||
    options.generateImage ||
    options.skipScopeForTurn ||
    options.excludedChannels.includes('tasks')
  ) {
    return null;
  }

  const task = workspace.tasks.find((item) => item.id === taskId);
  if (!task) return null;

  const actualSubjectId = task.subjectId ? task.subjectId : null;

  // Enforce expected subject ID whenever recorded (catches task moves to another subject or unclassified).
  if (options.expectedSubjectId !== undefined && options.expectedSubjectId !== null) {
    if (actualSubjectId !== options.expectedSubjectId) return null;
  } else if (options.expectedSubjectId === null && options.expectedSubjectName !== undefined) {
    // Bound snapshot explicitly recorded an unclassified task; moving it into a subject invalidates it.
    if (actualSubjectId !== null) return null;
  }

  if (actualSubjectId) {
    if (options.excludedChannels.includes('syllabus')) return null;
    const subject = workspace.subjects.find((item) => item.id === actualSubjectId);
    if (!subject || subject.archived) return null;
    if (options.scopedSubjectId && options.scopedSubjectId !== subject.id) return null;
    if (
      options.expectedSubjectName !== undefined &&
      options.expectedSubjectName !== null &&
      norm(subject.name) !== options.expectedSubjectName
    ) {
      return null;
    }
    if (
      options.expectedSubjectCode !== undefined &&
      options.expectedSubjectCode !== null &&
      norm(subject.code) !== options.expectedSubjectCode
    ) {
      return null;
    }
    return { task, subject };
  }

  if (options.scopedSubjectId) return null;
  return { task };
}

function mentionsOtherTaskTitle(
  rawText: string,
  boundTaskId: string,
  tasks: readonly TaskItem[],
): boolean {
  const lower = norm(rawText);
  if (!lower) return false;
  for (const task of tasks) {
    if (task.id === boundTaskId) continue;
    const title = norm(task.title);
    if (title.length >= 4 && lower.includes(title)) return true;
  }
  return false;
}

function mentionsOtherSubject(
  rawText: string,
  boundSubjectId: string | undefined,
  subjects: readonly Subject[],
): boolean {
  const lower = norm(rawText);
  if (!lower) return false;
  const activeSubjects = subjects.filter((subject) => !subject.archived);

  // Direct substring match against other active subject names or codes
  for (const subject of activeSubjects) {
    if (subject.id === boundSubjectId) continue;
    const name = norm(subject.name);
    if (name.length >= 3 && lower.includes(name)) return true;
  }

  // Token n-gram (1..3 words) alias/code check via canonical subject alias resolver
  const words = lower.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const maxN = Math.min(3, words.length);
  for (let i = 0; i < words.length; i++) {
    for (let len = 1; len <= maxN && i + len <= words.length; len++) {
      const phrase = words.slice(i, i + len).join(' ');
      if (phrase.length < 3) continue;
      const match = resolveSubjectReference(phrase, activeSubjects);
      if (match.kind === 'matched' && match.subject.id !== boundSubjectId) return true;
      if (match.kind === 'ambiguous') return true;
    }
  }
  return false;
}

export type BoundTaskTurnOutcome =
  | { kind: 'bound'; validated: ValidatedBoundTask }
  | { kind: 'unavailable' }
  | { kind: 'none' };

/**
 * Sole local authority deciding whether a structured `priorReference` intent
 * binds a live verified task, short-circuits as unavailable (when the user
 * deliberately referenced an invalidated candidate), or does not bind.
 */
export function validateBoundTaskTurn(params: {
  rawText: string;
  candidate: BoundTaskCandidate | null;
  priorReference?: PriorReferenceIntent;
  workspace: { tasks: readonly TaskItem[]; subjects: readonly Subject[] };
  includeWorkspace: boolean;
  isTemporaryChat?: boolean;
  generateImage?: boolean;
  excludedChannels: readonly WorkspaceChannelId[];
  skipScopeForTurn?: boolean;
  scopedSubjectId?: string;
  hasCommand?: boolean;
  hasAttachments?: boolean;
  hasSourceNote?: boolean;
  hasClarification?: boolean;
  hasInlineScopeOrChannel?: boolean;
  hasCompetingMeaning?: boolean;
}): BoundTaskTurnOutcome {
  const {
    rawText,
    candidate,
    priorReference,
    workspace,
    includeWorkspace,
    isTemporaryChat,
    generateImage,
    excludedChannels,
    skipScopeForTurn,
    scopedSubjectId,
    hasCommand,
    hasAttachments,
    hasSourceNote,
    hasClarification,
    hasInlineScopeOrChannel,
    hasCompetingMeaning,
  } = params;

  if (
    !candidate ||
    !priorReference ||
    hasCommand ||
    generateImage ||
    isTemporaryChat ||
    !includeWorkspace ||
    skipScopeForTurn ||
    hasAttachments ||
    hasSourceNote ||
    hasClarification ||
    hasInlineScopeOrChannel ||
    hasCompetingMeaning
  ) {
    return { kind: 'none' };
  }

  // Enforce strict mode parity: candidate_task -> prior_item_tutor; bound_discussion -> language_restatement.
  const expectedRef: PriorReferenceIntent =
    candidate.kind === 'candidate_task' ? 'prior_item_tutor' : 'language_restatement';
  if (priorReference !== expectedRef) {
    return { kind: 'none' };
  }

  const trimmed = rawText.normalize('NFC').trim();
  if (!trimmed || trimmed.length > MAX_UTTERANCE_CHARS || trimmed.startsWith('/') || /[\n@#]/.test(trimmed)) {
    return { kind: 'none' };
  }

  // Defense-in-depth against mixed explicit questions mentioning another task or another subject.
  if (mentionsOtherTaskTitle(trimmed, candidate.taskId, workspace.tasks)) {
    return { kind: 'none' };
  }
  if (
    candidate.kind === 'candidate_task' &&
    mentionsOtherSubject(trimmed, candidate.expectedSubjectId ?? undefined, workspace.subjects)
  ) {
    return { kind: 'none' };
  }

  const live = validateBoundTaskRecord(candidate.taskId, workspace, {
    includeWorkspace,
    isTemporaryChat,
    generateImage,
    excludedChannels,
    skipScopeForTurn,
    scopedSubjectId,
    expectedSubjectId: candidate.expectedSubjectId,
    expectedSubjectName: candidate.kind === 'bound_discussion' ? candidate.expectedSubjectName : undefined,
    expectedSubjectCode: candidate.kind === 'bound_discussion' ? candidate.expectedSubjectCode : undefined,
  });

  if (!live) {
    return { kind: 'unavailable' };
  }

  // Extra subject check for candidate_task after resolving live subject ID (in case link had no subjectId).
  if (
    candidate.kind === 'candidate_task' &&
    live.subject &&
    mentionsOtherSubject(trimmed, live.subject.id, workspace.subjects)
  ) {
    return { kind: 'none' };
  }

  const snapshot: BoundTaskSnapshot = {
    taskId: live.task.id,
    expectedSubjectId: live.subject ? live.subject.id : null,
    expectedSubjectName: live.subject ? norm(live.subject.name) : null,
    expectedSubjectCode: live.subject ? norm(live.subject.code) : null,
    originMessageId: candidate.originMessageId,
    ...(candidate.kind === 'bound_discussion'
      ? { restateAnswerMessageId: candidate.restateAnswerMessageId }
      : {}),
    mode: priorReference,
  };

  return {
    kind: 'bound',
    validated: {
      task: live.task,
      subject: live.subject,
      snapshot,
      ...(candidate.kind === 'bound_discussion'
        ? { previousAnswerText: candidate.previousAnswerText }
        : {}),
    },
  };
}

/**
 * Re-validates a persisted `BoundTaskSnapshot` during read-only Regenerate or Retry.
 * Enforces live workspace existence/subject identity, live context/exclusions, and
 * chronological provenance inside `baseMessages` (`originMessageId` + `restateAnswerMessageId`).
 */
export function revalidateBoundTaskSnapshotForReplay(params: {
  snapshot: BoundTaskSnapshot;
  baseMessages: readonly BoundTaskMessageLike[];
  scopeClearBoundary?: ConversationScopeBoundary;
  workspace: { tasks: readonly TaskItem[]; subjects: readonly Subject[] };
  includeWorkspace: boolean;
  isTemporaryChat?: boolean;
  generateImage?: boolean;
  excludedChannels: readonly WorkspaceChannelId[];
  skipScopeForTurn?: boolean;
  scopedSubjectId?: string;
  hasAttachments?: boolean;
}): ValidatedBoundTask | null {
  const {
    snapshot,
    baseMessages,
    scopeClearBoundary,
    workspace,
    includeWorkspace,
    isTemporaryChat,
    generateImage,
    excludedChannels,
    skipScopeForTurn,
    scopedSubjectId,
    hasAttachments,
  } = params;

  if (!isValidBoundTaskSnapshotShape(snapshot) || hasAttachments) return null;

  const scanStart = computeClearFloor(baseMessages, scopeClearBoundary, true);
  const originIdx = baseMessages.findIndex((msg) => msg.id === snapshot.originMessageId);
  if (originIdx < scanStart) return null;
  if (!hasSingleConcreteTaskLink(baseMessages[originIdx], snapshot.taskId)) return null;

  let previousAnswerText: string | undefined;
  if (snapshot.mode === 'language_restatement') {
    if (!snapshot.restateAnswerMessageId) return null;
    const prev = baseMessages.at(-1);
    if (
      !prev ||
      prev.id !== snapshot.restateAnswerMessageId ||
      prev.role !== 'assistant' ||
      prev.state !== 'complete' ||
      prev.localCommand ||
      prev.scopeClearBoundary ||
      !prev.text.trim()
    ) {
      return null;
    }
    previousAnswerText = clipExplanation(prev.text);
  }

  const live = validateBoundTaskRecord(snapshot.taskId, workspace, {
    includeWorkspace,
    isTemporaryChat,
    generateImage,
    excludedChannels,
    skipScopeForTurn,
    scopedSubjectId,
    expectedSubjectId: snapshot.expectedSubjectId,
    expectedSubjectName: snapshot.expectedSubjectName,
    expectedSubjectCode: snapshot.expectedSubjectCode,
  });
  if (!live) return null;

  return {
    task: live.task,
    subject: live.subject,
    snapshot,
    ...(previousAnswerText !== undefined ? { previousAnswerText } : {}),
  };
}

/**
 * Builds the strictly bounded, isolated payload for an eligible A02 tutoring or
 * language-restatement turn. Contains ONLY the verified task facts (`verifiedChapter: null`)
 * and, for `language_restatement`, solely the immediately preceding verified explanation.
 * Never includes other task rows, unlinked syllabus chapters, preference dumps, or whole history.
 */
export function buildBoundTaskPayload(validated: ValidatedBoundTask): BoundTaskPayload {
  const { task, subject, snapshot, previousAnswerText } = validated;
  const description = task.description ? clip(task.description, 400) : '';
  const subtasks = (task.subtasks ?? [])
    .filter((item) => item && typeof item.title === 'string' && item.title.trim())
    .slice(0, 8)
    .map((item) => ({
      title: clip(item.title, 100),
      done: Boolean(item.done),
    }));

  const selectedTask: Record<string, unknown> = {
    title: clip(task.title, 160),
    ...(subject ? { subject: clip(subject.name, 120) } : {}),
    ...(task.dueDate ? { dueDate: task.dueDate } : {}),
    status: task.status,
    priority: task.priority,
    estimatedMinutes: task.estimatedMinutes,
    ...(description ? { description } : {}),
    ...(subtasks.length ? { subtasks } : {}),
    verifiedChapter: null,
  };

  const contextObj: Record<string, unknown> = {
    selectedTask,
    ...(snapshot.mode === 'language_restatement' && previousAnswerText
      ? { previousExplanation: previousAnswerText }
      : {}),
  };

  const taskLabel = JSON.stringify(clip(task.title, 160));
  const subjectPart = subject ? ` (subject: ${JSON.stringify(clip(subject.name, 120))})` : '';
  const groundingSuffix =
    'No syllabus chapter or source document is linked to this task in StudyFlow: do not invent a chapter or unit number, do not cite [S1] or claim a source token or file, and do not ask or offer to save workspace changes.';

  const clientContextLine =
    snapshot.mode === 'language_restatement'
      ? `Focused verified task (language-only restatement of the preceding explanation): ${taskLabel}${subjectPart}. Keep the same verified task topic and restate previousExplanation in the explicitly requested language. ${groundingSuffix}`
      : `Focused verified task: ${taskLabel}${subjectPart}. Base your teaching solely on this selected task. ${groundingSuffix}`;

  return {
    context: JSON.stringify(contextObj),
    clientContextLine,
    languageTitle: subject?.name,
    channels: subject ? ['tasks', 'syllabus'] : ['tasks'],
  };
}
