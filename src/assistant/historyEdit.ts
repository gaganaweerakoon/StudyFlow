import type { ChatMessage } from './AssistantContext';

type HistoryEditMessage = Pick<ChatMessage,
  'writeLocked' | 'savePending' | 'appliedActions' | 'actionLinks' |
  'commandReview' | 'edit' | 'pendingEdits' | 'memoryProposal'>;

/** An edit may replace ordinary conversation, but not its durable results or open approvals. */
export function protectsHistoryFromRewrite(message: HistoryEditMessage): boolean {
  return Boolean(message.writeLocked || message.savePending || message.appliedActions?.length ||
    message.actionLinks?.length || message.commandReview || message.edit || message.pendingEdits?.length ||
    (message.memoryProposal && message.memoryProposal.status !== 'dismissed'));
}
