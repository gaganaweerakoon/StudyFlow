import type { Subject } from '../types/studyflow';
import type { SyllabusScope } from '../utils/syllabusHierarchy';
import {
  parseCommand,
  resolveCommandScope,
  scopeReferences,
  subjectOnlyReadScopeNotice,
  type CommandPart,
  type CommandScope,
} from './commands';
import {
  resolveInlineMentions,
  type PinnedMentionScope,
  type ResolvedInlineMentions,
  type WorkspaceChannelId,
} from './mentions';
import { resolveSubjectReference } from './subjectAliases';
import type { ScopeIntent } from './turnMeaning';

/**
 * Durable per-conversation Clear boundary.
 * Never deleted when a later explicit subject is selected: newer turns after the
 * boundary win, while archiving/deleting/truncating them (or losing the anchor)
 * fails closed and never resurrects an older subject or pre-clear read filter.
 */
export interface ConversationScopeBoundary {
  afterMessageId: string | null;
  clearedAt?: number;
}

export interface ScopeMessageLike {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  commandInput?: string;
  readScope?: CommandPart;
  scopeClearBoundary?: boolean;
  turnContext?: {
    pinnedMentions?: PinnedMentionScope;
    scope?: SyllabusScope;
    scopeSkipped?: boolean;
  };
}

export type ValidatedScopeIntent =
  | { kind: 'clear'; action: 'clear_all' | 'drop_subject'; matchedSubject?: Subject }
  | { kind: 'ambiguous'; query: string; candidates: Subject[] }
  | { kind: 'none' };

/**
 * Snapshot captured before an async `interpretTurn` call to guarantee a deferred
 * classifier response can never commit a stale scope mutation after switching chats
 * away and back, toggling Clear/Skip, or starting a newer request.
 */
export interface ScopeTurnGuardSnapshot {
  requestId: number;
  chatId: string;
  epoch: number;
  baseLength: number;
  tailId: string | null;
  boundaryAfterId: string | null;
  boundaryClearedAt: number | null;
}

export interface ScopeTurnGuardLive {
  aborted: boolean;
  isCurrentRequest: boolean;
  activeChatId: string;
  epoch: number;
  baseLength: number;
  tailId: string | null;
  boundaryAfterId: string | null;
  boundaryClearedAt: number | null;
}

export type ResolvedTurnScopeStatus =
  | 'snapshot'
  | 'explicit'
  | 'ambiguous'
  | 'active'
  | 'skipped'
  | 'cleared'
  | 'none';

export interface ResolvedTurnScope {
  status: ResolvedTurnScopeStatus;
  selection?: CommandScope;
  scope?: SyllabusScope;
  skippedSelection?: CommandScope;
  unavailableRememberedScope?: true;
  error?: string;
  ambiguousSubjects?: { query: string; token?: string; options: Subject[] };
}

export const UNAVAILABLE_TASK_CALENDAR_SCOPE =
  'That conversation scope is no longer available. Choose a current subject with @ or start a new chat to use all subjects.';

const UNAVAILABLE_LOCAL_READ_SCOPE =
  'That conversation scope is no longer available. Choose a current subject with @, use Skip once, or clear the conversation scope.';

function unavailableLocalReadScope(skipped: boolean): ResolvedTurnScope {
  return skipped
    ? { status: 'skipped', unavailableRememberedScope: true }
    : { status: 'ambiguous', unavailableRememberedScope: true, error: UNAVAILABLE_LOCAL_READ_SCOPE };
}

export const SCOPE_CLEARED_REPLY =
  'Conversation scope cleared. Future messages will use all subjects until you pick one.';

export function formatAmbiguousSubjectNotice(query: string, candidates: Subject[]): string {
  const names = candidates.map((item) => item.name).join(' · ');
  return `Multiple subjects match “${query}”: ${names}. Choose a specific subject from the @ picker.`;
}

function computeScanFloor(
  messages: readonly ScopeMessageLike[],
  boundary?: ConversationScopeBoundary,
  isHistoricalPrefix = false,
): { scanStart: number; hasClearBoundary: boolean } {
  let inlineClearIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].scopeClearBoundary) {
      inlineClearIdx = i;
      break;
    }
  }

  let convFloor = 0;
  let hasConvBoundary = false;

  if (boundary) {
    if (boundary.afterMessageId === null) {
      if (!isHistoricalPrefix) {
        hasConvBoundary = true;
      }
    } else {
      const anchorIdx = messages.findIndex((msg) => msg.id === boundary.afterMessageId);
      if (anchorIdx >= 0) {
        convFloor = anchorIdx + 1;
        hasConvBoundary = true;
      } else if (!isHistoricalPrefix) {
        // Fail closed when a persisted clear boundary anchor is missing or truncated in live history.
        convFloor = messages.length;
        hasConvBoundary = true;
      }
    }
  }

  return {
    scanStart: Math.max(inlineClearIdx + 1, convFloor),
    hasClearBoundary: inlineClearIdx >= 0 || hasConvBoundary,
  };
}

function extractMessageScope(
  message: ScopeMessageLike,
  subjects: Subject[],
): SyllabusScope | undefined {
  if (message.role !== 'user') return undefined;
  const stored = message.turnContext?.scope;
  if (stored?.subjectId) return stored;
  const priorCommand = message.commandInput && parseCommand(message.commandInput);
  if (priorCommand && priorCommand.refs.length) {
    const resolved = resolveCommandScope(priorCommand, subjects);
    if (resolved.error === undefined && resolved.scope.subjectId) return resolved.scope;
    return undefined;
  }
  const inline = resolveInlineMentions(message.text, subjects, message.turnContext?.pinnedMentions);
  if (inline.subject) {
    return {
      subjectId: inline.subject.id,
      unitId: inline.unit?.id,
      chapterId: inline.chapter?.id,
    };
  }
  return undefined;
}

/**
 * A current stable ID in the saved turn can be an inferred fallback from an
 * unrelated turn. Only an actual subject reference can supersede a stale anchor.
 */
function explicitlySelectedSubject(message: ScopeMessageLike, subjectId: string, subjects: Subject[]): boolean {
  const recorded = message.commandInput && parseCommand(message.commandInput);
  if (recorded && recorded.refs.length) {
    const selected = resolveSubjectReference(recorded.refs[0], subjects);
    return selected.kind === 'matched' && selected.subject.id === subjectId;
  }
  return resolveInlineMentions(message.text, subjects, message.turnContext?.pinnedMentions).subject?.id === subjectId;
}

type InheritedScopeChoice = { status: 'active'; selection: CommandScope; scope: SyllabusScope } |
  { status: 'ambiguous'; error: string };

function resolveInheritedConversationScope(
  messages: readonly ScopeMessageLike[],
  subjects: Subject[],
  boundary?: ConversationScopeBoundary,
  isHistoricalPrefix = false,
  unsupportedChildNotice?: string,
  rejectStaleScope = false,
  requireExplicitRepin = false,
): InheritedScopeChoice | { status: 'cleared' | 'none' } {
  const { scanStart, hasClearBoundary } = computeScanFloor(messages, boundary, isHistoricalPrefix);
  let inferred: InheritedScopeChoice | undefined;

  for (let i = messages.length - 1; i >= scanStart; i--) {
    const message = messages[i];
    const candidate = extractMessageScope(message, subjects);
    if (unsupportedChildNotice && message.role === 'user') {
      const recorded = message.commandInput && parseCommand(message.commandInput);
      if (candidate?.unitId || candidate?.chapterId ||
          (!candidate?.subjectId && recorded && recorded.refs.length > 1)) {
        // Retain the subject-only guidance for a live subject. An archived or
        // deleted subject must instead offer recovery without labeling an older one.
        const subjectRef = candidate?.subjectId
          ? scopeReferences({ subjectId: candidate.subjectId })[0]
          : recorded && recorded.refs[0];
        if (rejectStaleScope && subjectRef && resolveSubjectReference(subjectRef, subjects).kind !== 'matched')
          return { status: 'ambiguous', error: UNAVAILABLE_TASK_CALENDAR_SCOPE };
        const child = { status: 'ambiguous', error: unsupportedChildNotice } as const;
        if (!requireExplicitRepin || !candidate?.subjectId ||
            explicitlySelectedSubject(message, candidate.subjectId, subjects)) return inferred ?? child;
        inferred ??= child;
        continue;
      }
    }
    if (!candidate?.subjectId) {
      const priorCommand = message.role === 'user' && message.commandInput && parseCommand(message.commandInput);
      if (rejectStaleScope && priorCommand && priorCommand.refs.length > 0) {
        return { status: 'ambiguous', error: UNAVAILABLE_TASK_CALENDAR_SCOPE };
      }
      continue;
    }
    const validated = resolveCommandScope(
      { name: 'syllabus', refs: scopeReferences(candidate), instructions: '' },
      subjects,
    );
    if (validated.error === undefined && validated.subject) {
      const available = { status: 'active', selection: validated, scope: validated.scope } as const;
      if (!requireExplicitRepin || explicitlySelectedSubject(message, validated.subject.id, subjects)) return inferred ?? available;
      // Preserve the newest valid legacy hint when no stale anchor intervenes.
      inferred ??= available;
    } else if (rejectStaleScope) {
      return { status: 'ambiguous', error: UNAVAILABLE_TASK_CALENDAR_SCOPE };
    }
  }

  return inferred ?? { status: hasClearBoundary ? 'cleared' : 'none' };
}

/**
 * Enforces Clear and transient Skip boundaries on `baseMessages.at(-1)?.readScope`
 * so no stale read filters (e.g. `overdue`) or child refs (`unitId`, `chapterId`) leak across Clear or Skip.
 */
export function resolveLastReadScope(
  messages: readonly ScopeMessageLike[],
  boundary: ConversationScopeBoundary | undefined,
  skipScopeForTurn: boolean,
  excludedChannels: readonly WorkspaceChannelId[],
  isHistoricalPrefix = false,
): CommandPart | undefined {
  if (excludedChannels.length > 0 || skipScopeForTurn || messages.length === 0) {
    return undefined;
  }
  const { scanStart } = computeScanFloor(messages, boundary, isHistoricalPrefix);
  const lastIndex = messages.length - 1;
  if (lastIndex < scanStart) return undefined;
  return messages[lastIndex].readScope;
}

/**
 * Single deterministic scope resolver shared across composer preview/chips,
 * normal send, slash commands, local reads (including ProgressCard), and tutors.
 */
export function resolveConversationTurnScope(params: {
  baseMessages: readonly ScopeMessageLike[];
  subjects: Subject[];
  scopeClearBoundary?: ConversationScopeBoundary;
  includeWorkspace: boolean;
  generateImage?: boolean;
  excludedChannels: readonly WorkspaceChannelId[];
  skipScopeForTurn?: boolean;
  command?: CommandPart;
  commandAllowsScope?: boolean;
  inline?: ResolvedInlineMentions;
  turnContextSnapshot?: {
    scope?: SyllabusScope;
    scopeSkipped?: boolean;
  };
  isHistoricalSnapshot?: boolean;
  /** Separate opt-in for ordinary outbound Tasks/Calendar; canonical local subject-only reads also verify their remembered scope. */
  rejectStaleScope?: boolean;
}): ResolvedTurnScope {
  const {
    baseMessages,
    subjects,
    scopeClearBoundary,
    includeWorkspace,
    generateImage,
    excludedChannels,
    skipScopeForTurn,
    command,
    commandAllowsScope,
    inline,
    turnContextSnapshot,
    isHistoricalSnapshot,
    rejectStaleScope,
  } = params;

  // 1. Explicit ambiguous inline subject alias: ask once, never fall back to an older subject.
  if (inline?.ambiguousSubjects) {
    return {
      status: 'ambiguous',
      ambiguousSubjects: inline.ambiguousSubjects,
      error: formatAmbiguousSubjectNotice(
        inline.ambiguousSubjects.query,
        inline.ambiguousSubjects.options,
      ),
    };
  }

  // 2. Explicit slash command @refs take precedence and never silently fall back on error.
  if (command && command.refs.length > 0) {
    const target = resolveCommandScope(command, subjects);
    if (target.error !== undefined) {
      return { status: 'ambiguous', error: target.error };
    }
    return {
      status: 'explicit',
      selection: target,
      scope: target.scope.subjectId ? target.scope : undefined,
    };
  }

  // 3. Explicit inline @Subject mention on this turn.
  if (inline?.subject) {
    const explicitScope: SyllabusScope = {
      subjectId: inline.subject.id,
      unitId: inline.unit?.id,
      chapterId: inline.chapter?.id,
    };
    const target = resolveCommandScope(
      { name: command?.name ?? 'syllabus', refs: scopeReferences(explicitScope), instructions: '' },
      subjects,
    );
    if (target.error !== undefined) {
      return { status: 'ambiguous', error: target.error };
    }
    return {
      status: 'explicit',
      selection: target,
      scope: target.scope,
    };
  }

  const inheritedScopeDisabled = Boolean(generateImage || !includeWorkspace ||
    excludedChannels.includes('syllabus') || (command && commandAllowsScope === false));
  // Workspace off/dismissing syllabus still has the old effect for a valid
  // scope. It is not a replacement for an unavailable remembered subject.
  const localRead = !generateImage && commandAllowsScope !== false && Boolean(subjectOnlyReadScopeNotice(command?.name));

  // 4. Chronology-specific Regenerate / Retry snapshot: completely independent of later clears & switches.
  if (turnContextSnapshot !== undefined) {
    if (inheritedScopeDisabled && !localRead) return { status: 'none' };
    if (turnContextSnapshot.scopeSkipped) {
      return { status: inheritedScopeDisabled ? 'none' : 'skipped' };
    }
    if (turnContextSnapshot.scope?.subjectId) {
      const childNotice = inheritedScopeDisabled ? undefined : subjectOnlyReadScopeNotice(command?.name);
      if (childNotice && (turnContextSnapshot.scope.unitId || turnContextSnapshot.scope.chapterId)) {
        if (localRead && resolveSubjectReference(scopeReferences({ subjectId:turnContextSnapshot.scope.subjectId })[0], subjects).kind !== 'matched')
          return unavailableLocalReadScope(false);
        return { status:'ambiguous', error:childNotice };
      }
      const target = resolveCommandScope(
        {
          name: inheritedScopeDisabled ? 'syllabus' : command?.name ?? 'syllabus',
          refs: scopeReferences(turnContextSnapshot.scope),
          instructions: '',
        },
        subjects,
      );
      if (target.error === undefined && target.subject) {
        return inheritedScopeDisabled
          ? { status: 'none' }
          : { status: 'snapshot', selection: target, scope: target.scope };
      }
      if (localRead) return unavailableLocalReadScope(false);
      if (rejectStaleScope) return { status: 'ambiguous', error: UNAVAILABLE_TASK_CALENDAR_SCOPE };
    }
    return { status: 'none' };
  }

  // 5. Only check disabled contextual scope for the canonical local read guard.
  if (inheritedScopeDisabled && !localRead) return { status: 'none' };

  // 6. Inherited scope bounded by immutable fail-closed Clear boundary and transient Skip.
  const inherited = resolveInheritedConversationScope(
    baseMessages,
    subjects,
    scopeClearBoundary,
    Boolean(isHistoricalSnapshot),
    skipScopeForTurn || inheritedScopeDisabled ? undefined : subjectOnlyReadScopeNotice(command?.name),
    localRead || Boolean(rejectStaleScope && !skipScopeForTurn),
    localRead,
  );
  if (localRead && inherited.status === 'ambiguous' && inherited.error === UNAVAILABLE_TASK_CALENDAR_SCOPE) {
    return unavailableLocalReadScope(Boolean(skipScopeForTurn));
  }
  if (inheritedScopeDisabled) return { status: 'none' };
  if (inherited.status === 'ambiguous') return inherited;
  if (skipScopeForTurn && inherited.status === 'active') {
    return { status: 'skipped', skippedSelection: inherited.selection };
  }
  if (inherited.status === 'active') {
    return { status: 'active', selection: inherited.selection, scope: inherited.scope };
  }
  return { status: inherited.status };
}

/**
 * Enforces both current request identity and a monotonic conversation/scope epoch
 * so a deferred classifier response cannot commit after switching away and back
 * or after an interleaved chip Clear/Skip/message update.
 */
export function isScopeTurnCommitValid(
  captured: ScopeTurnGuardSnapshot,
  live: ScopeTurnGuardLive,
): boolean {
  if (live.aborted || !live.isCurrentRequest) return false;
  return (
    live.activeChatId === captured.chatId &&
    live.epoch === captured.epoch &&
    live.baseLength === captured.baseLength &&
    live.tailId === captured.tailId &&
    live.boundaryAfterId === captured.boundaryAfterId &&
    live.boundaryClearedAt === captured.boundaryClearedAt
  );
}

function isStructurallyEligibleScopeUtterance(rawText: string): boolean {
  const trimmed = rawText.normalize('NFC').trim();
  if (!trimmed || trimmed.length > 200) return false;
  if (trimmed.startsWith('/') || /[\n@#]/.test(trimmed)) return false;
  // Questions (ASCII, fullwidth, or inverted) should never trigger a scope clear.
  if (/[?？¿]/.test(trimmed)) return false;
  // Reject quoted-only text or embedded quoted phrases (while allowing contractions like I'm / don't).
  if (
    /^(?:["“‘「『«].+["”’」』»]|'.+')$/u.test(trimmed) ||
    /(?:^|[\s(])(?:["“‘「『«][^"”’」』»]+["”’」』»]|'[^']{2,}')(?:$|[\s.,!])/u.test(trimmed)
  ) {
    return false;
  }
  return true;
}

/**
 * Sole local authority deciding whether a structured `scopeIntent` from the read-only
 * `turn_intent` classifier may mutate conversation scope.
 * - Rejects replays, attachments, commands, inline mentions/channels, clarifications,
 *   source-note turns, competing write/read/memory/reminder/detailed intents, questions,
 *   quoted text, and multiline/overlong passages.
 * - For `drop_subject`, requires a currently active valid scope and unique stable-ID
 *   resolution against live subjects (`subject` first, optional `subjectEnglish` fallback
 *   only when primary returns `none`; ambiguity fails closed immediately).
 */
export function validateStructuredScopeIntent(params: {
  rawText: string;
  scopeIntent?: ScopeIntent;
  subjects: Subject[];
  currentActiveSubjectId?: string;
  hasCommand?: boolean;
  generateImage?: boolean;
  readOnly?: boolean;
  regenerating?: boolean;
  isHistoricalSnapshot?: boolean;
  hasAttachments?: boolean;
  hasSourceNote?: boolean;
  hasClarification?: boolean;
  hasInlineScopeOrChannel?: boolean;
  hasCompetingMeaning?: boolean;
}): ValidatedScopeIntent {
  const {
    rawText,
    scopeIntent,
    subjects,
    currentActiveSubjectId,
    hasCommand,
    generateImage,
    readOnly,
    regenerating,
    isHistoricalSnapshot,
    hasAttachments,
    hasSourceNote,
    hasClarification,
    hasInlineScopeOrChannel,
    hasCompetingMeaning,
  } = params;

  if (
    !scopeIntent ||
    hasCommand ||
    generateImage ||
    readOnly ||
    regenerating ||
    isHistoricalSnapshot ||
    hasAttachments ||
    hasSourceNote ||
    hasClarification ||
    hasInlineScopeOrChannel ||
    hasCompetingMeaning
  ) {
    return { kind: 'none' };
  }

  if (!isStructurallyEligibleScopeUtterance(rawText)) {
    return { kind: 'none' };
  }

  if (scopeIntent.action === 'clear_all') {
    return { kind: 'clear', action: 'clear_all' };
  }

  if (!currentActiveSubjectId) {
    return { kind: 'none' };
  }

  const primary = resolveSubjectReference(scopeIntent.subject, subjects);
  if (primary.kind === 'ambiguous') {
    return {
      kind: 'ambiguous',
      query: primary.query,
      candidates: primary.candidates,
    };
  }
  if (primary.kind === 'matched') {
    return primary.subject.id === currentActiveSubjectId
      ? { kind: 'clear', action: 'drop_subject', matchedSubject: primary.subject }
      : { kind: 'none' };
  }

  if (scopeIntent.subjectEnglish) {
    const secondary = resolveSubjectReference(scopeIntent.subjectEnglish, subjects);
    if (secondary.kind === 'ambiguous') {
      return {
        kind: 'ambiguous',
        query: scopeIntent.subject,
        candidates: secondary.candidates,
      };
    }
    if (secondary.kind === 'matched' && secondary.subject.id === currentActiveSubjectId) {
      return { kind: 'clear', action: 'drop_subject', matchedSubject: secondary.subject };
    }
  }

  return { kind: 'none' };
}
