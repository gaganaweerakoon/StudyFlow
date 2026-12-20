import type { PipPrivacySettings } from '../types/studyflow';
import type { PipAttachment } from './documentAttachments';
import type { PinnedMentionScope, WorkspaceChannelId } from './mentions';

export const PIP_PRIVACY_GROUPS = ['history', 'study', 'notes', 'files', 'memory'] as const;
export type PipPrivacyGroup = (typeof PIP_PRIVACY_GROUPS)[number];

export const DEFAULT_PIP_PRIVACY: Required<PipPrivacySettings> = {
  study: true,
  notes: true,
  files: true,
  memory: true,
  history: true,
  confirmBeforeSend: false,
};

/**
 * Normalize persistent Pip privacy controls with strict opt-in semantics.
 * Never silently enables any group that was disabled, and enforces that
 * recent history cannot be sent when another data group is excluded (since
 * prior replies could quote excluded content).
 */
export function normalizePipPrivacy(
  saved?: Partial<PipPrivacySettings> | null,
): Required<PipPrivacySettings> {
  const study = saved?.study !== false;
  const notes = saved?.notes !== false;
  const files = saved?.files !== false;
  const memory = saved?.memory !== false;
  const requestedHistory = saved?.history !== false;
  const history = requestedHistory && study && notes && files && memory;
  return {
    study,
    notes,
    files,
    memory,
    history,
    confirmBeforeSend: saved?.confirmBeforeSend === true,
  };
}

/**
 * Combine persistent Pip privacy controls with per-turn excluded channels.
 * Never widens permissions beyond what both persistent privacy and per-turn
 * exclusions allow.
 */
export function effectiveExcludedChannels(
  perTurnExcluded: WorkspaceChannelId[],
  privacy: Required<PipPrivacySettings>,
): WorkspaceChannelId[] {
  const set = new Set<WorkspaceChannelId>(perTurnExcluded);
  if (!privacy.notes) {
    set.add('notes');
  }
  if (!privacy.study) {
    set.add('tasks');
    set.add('goals');
    set.add('calendar');
    set.add('exams');
    set.add('flashcards');
    set.add('practice');
    set.add('focus');
    set.add('syllabus');
  }
  return [...set];
}

export interface CapturedComposerSubmission {
  text: string;
  attachments: PipAttachment[];
  pinnedMentions: PinnedMentionScope;
  dismissedChannels: WorkspaceChannelId[];
  skipScopeForTurn: boolean;
  capturedAt: number;
}

/**
 * Synchronously captures the outgoing composer payload before any async work.
 * Returns null if the submission is empty or a send is already locked/busy.
 */
export function captureComposerSubmission(input: {
  draft: string;
  attachments: PipAttachment[];
  pinnedMentions: PinnedMentionScope;
  dismissedChannels: WorkspaceChannelId[];
  skipScopeForTurn: boolean;
  busy: boolean;
  locked: boolean;
  now?: number;
}): CapturedComposerSubmission | null {
  if (input.busy || input.locked) return null;
  const text = input.draft.trim();
  if (!text && input.attachments.length === 0) return null;
  return {
    text,
    attachments: [...input.attachments],
    pinnedMentions: { ...input.pinnedMentions },
    dismissedChannels: [...input.dismissedChannels],
    skipScopeForTurn: input.skipScopeForTurn,
    capturedAt: input.now ?? Date.now(),
  };
}

/**
 * Determines whether a keyboard event is part of an active IME composition
 * (e.g., Sinhala, Japanese, Chinese, Korean input methods).
 */
export function isImeComposingEvent(event: {
  key?: string;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}): boolean {
  return Boolean(
    event.nativeEvent?.isComposing ||
      event.nativeEvent?.keyCode === 229 ||
      event.keyCode === 229 ||
      event.key === 'Process',
  );
}

/**
 * Safe failed-message restoration: never overwrites newer draft text the user
 * has already started typing while a previous request was in flight.
 */
export function planFailedDraftRestore(params: {
  currentDraft: string;
  failedPrompt: string;
  forceReplace?: boolean;
}): { mode: 'replace_composer' | 'inline_edit'; nextComposerDraft: string } {
  const hasNewerDraft = params.currentDraft.trim().length > 0;
  if (!hasNewerDraft || params.forceReplace) {
    return {
      mode: 'replace_composer',
      nextComposerDraft: params.failedPrompt,
    };
  }
  return {
    mode: 'inline_edit',
    nextComposerDraft: params.currentDraft,
  };
}
