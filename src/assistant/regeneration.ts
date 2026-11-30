export const MISSING_REGENERATE_ATTACHMENT_NOTICE =
  'Attach the original file again to regenerate this reply.';

export const MISSING_REGENERATE_CONTEXT_NOTICE =
  'Could not restore the original conversation context for this reply. Send a new message instead.';

export interface RegeneratableMessageShape {
  id: string;
  role: 'user' | 'assistant';
  savePending?: boolean;
  commandReview?: unknown;
  appliedActions?: string[];
  actionLinks?: Array<{ route: string; label: string; itemId?: string }>;
  errorMessage?: string;
  text: string;
  state?: 'streaming' | 'complete' | 'stopped' | 'error';
}

export interface AttachmentBearingMessageShape {
  attachment?: string;
  attachments?: Array<{ name: string }>;
}

/**
 * Resolves the conversation prefix (`baseMessages`) for a turn.
 * - Explicit snapshots (including `[]` for turn 0) are returned verbatim.
 * - For regenerations without an explicit snapshot, slices up to `regenerating.user.id`
 *   and fails closed (`null`) if that anchor cannot be found so full current history
 *   is never sent.
 * - Normal non-regeneration sends return `activeMessages` unchanged.
 */
export function resolveRegenerateBaseMessages<T extends { id: string }>(
  activeMessages: T[],
  options?: { baseMessages?: T[]; regenerating?: { user: { id: string } } },
): T[] | null {
  if (options?.baseMessages !== undefined) return options.baseMessages;
  if (options?.regenerating) {
    const userIdx = activeMessages.findIndex((m) => m.id === options.regenerating!.user.id);
    return userIdx >= 0 ? activeMessages.slice(0, userIdx) : null;
  }
  return activeMessages;
}

/**
 * Determines whether an assistant message can be regenerated.
 * Committed workspace replies (messages with `appliedActions`) remain eligible
 * for read-only regeneration while preserving their verified save receipts.
 */
export function canRegenerateMessage(
  message: Pick<RegeneratableMessageShape, 'id' | 'role' | 'savePending' | 'commandReview'>,
  index: number,
  busy: boolean,
): boolean {
  if (busy || index <= 0 || message.role !== 'assistant') return false;
  if (message.savePending || message.commandReview) return false;
  if (message.id.startsWith('pip/')) return false;
  return true;
}

/**
 * Checks whether the original user turn referenced one or more attached files
 * that must be present before regenerating.
 */
export function requiresOriginalAttachments(userMessage: AttachmentBearingMessageShape): boolean {
  return Boolean(userMessage.attachment || userMessage.attachments?.length);
}

/**
 * Read-only turns (including reply regeneration) must never invoke `turn_intent`
 * classification, memory proposals, or workspace read hijacking.
 */
export function shouldRunTurnIntent(options: {
  hasCommand: boolean;
  toolsAllowed: boolean;
  readOnly?: boolean;
}): boolean {
  return !options.hasCommand && options.toolsAllowed && !options.readOnly;
}

/**
 * Hard-gates write/workspace tools at the client boundary so read-only turns
 * always emit `allowedTools: []` regardless of command, clarification, or prompt wording.
 */
export function resolveTurnAllowedTools(options: {
  readOnly?: boolean;
  commandTool?: string;
  replyToClarification?: boolean;
  writesAllowed: boolean;
  candidateTools: string[];
  hasSourceNote: boolean;
}): string[] {
  if (options.readOnly) return [];
  const turnTools = options.commandTool
    ? [options.commandTool]
    : options.replyToClarification
      ? ['create_note']
      : options.writesAllowed
        ? options.candidateTools
        : [];
  return options.hasSourceNote
    ? turnTools.filter((tool) => tool === 'create_flashcards' || tool === 'create_practice_test')
    : turnTools;
}

/**
 * Defense-in-depth check ensuring streaming action events or write requests are
 * never accepted or requested on a read-only turn.
 */
export function allowWorkspaceActions(options: {
  readOnly?: boolean;
  allowedTools: string[];
  provider?: string;
  action?: string;
}): boolean {
  if (options.readOnly || options.allowedTools.length === 0) return false;
  if (options.provider !== undefined && options.provider !== 'gemini') return false;
  if (options.action !== undefined) return options.allowedTools.includes(options.action);
  return true;
}

/**
 * Prepares an existing assistant message for streaming regeneration while
 * preserving its verified `appliedActions` and `actionLinks` receipts intact.
 */
export function streamingRegenerateMessage<T extends RegeneratableMessageShape>(message: T): T {
  return {
    ...message,
    text: '',
    state: 'streaming',
    errorMessage: undefined,
  };
}

/**
 * Preserves the exact prior verified save receipt across read-only regeneration
 * completion/stop so forced fake writes can never alter or clear saved receipts.
 */
export function finalizeRegeneratedReceipt<TLink>(options: {
  readOnly?: boolean;
  appliedActions?: string[];
  actionLinks?: TLink[];
  previous?: { appliedActions?: string[]; actionLinks?: TLink[] };
}): { appliedActions?: string[]; actionLinks?: TLink[] } {
  if (options.readOnly) {
    return {
      appliedActions: options.previous?.appliedActions,
      actionLinks: options.previous?.actionLinks,
    };
  }
  return {
    appliedActions: options.appliedActions ?? options.previous?.appliedActions,
    actionLinks: options.actionLinks ?? options.previous?.actionLinks,
  };
}
