export interface HistoryEditMessage {
  writeLocked?: boolean;
  savePending?: boolean;
  appliedActions?: unknown[];
  actionLinks?: unknown[];
  commandReview?: unknown;
  edit?: unknown;
  pendingEdits?: unknown[];
  memoryProposal?: { status?: 'saved' | 'dismissed'; [key: string]: unknown } | null;
}

/** An edit may replace ordinary conversation, but not its durable results or open approvals. */
export function protectsHistoryFromRewrite(message: HistoryEditMessage): boolean {
  return Boolean(message.writeLocked || message.savePending || message.appliedActions?.length ||
    message.actionLinks?.length || message.commandReview || message.edit || message.pendingEdits?.length ||
    (message.memoryProposal && message.memoryProposal.status !== 'dismissed'));
}
