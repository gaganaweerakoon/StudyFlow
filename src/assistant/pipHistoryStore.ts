/**
 * Centralized Pip conversation and Companion thread storage, normalization,
 * retention, and save-gate notice helpers.
 */
import { createEmptyCompanionThread, normalizeCompanionThread, type CompanionThreadState } from './companion';

export const HISTORY_STORAGE_KEY = 'studyflow.assistant.conversations.v1';
export const COMPANION_STORAGE_KEY = 'studyflow.assistant.companion.v1';
export const HISTORY_RETENTION_LIMIT = 20;

export type CompanionSaveGate = 'current' | 'saving' | 'stale';

export function desktopCompanionGateNotice(gate: CompanionSaveGate): string {
  if (gate === 'stale') {
    return 'Companion history changed. Copy any unsent draft, then restart StudyFlow to reload it.';
  }
  if (gate === 'saving') {
    return 'Companion is finishing a local save. Wait before sending.';
  }
  return '';
}

export function retainRecentAndRecoveryChats<T extends { id: string }>(
  chats: T[],
  limit: number,
  protectedIds: ReadonlySet<string>,
): T[] {
  return chats.filter((chat, index) => index < limit || protectedIds.has(chat.id));
}

export function stripFailedTurns<T extends { role: string; state?: string }>(messages: T[]): T[] {
  const cleaned: T[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'assistant' && msg.state === 'error') {
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === 'user') {
        cleaned.pop();
      }
      continue;
    }
    cleaned.push(msg);
  }
  return cleaned;
}

export function readBrowserCompanionHistory(key: string): CompanionThreadState {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return createEmptyCompanionThread();
    return normalizeCompanionThread(JSON.parse(raw));
  } catch {
    return createEmptyCompanionThread();
  }
}

export function readBrowserConversationHistory<
  TMessage extends { role: string; state?: string },
  TConversation extends { messages: TMessage[] },
>(key: string): TConversation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .map((chat: TConversation) => ({
        ...chat,
        messages: stripFailedTurns(Array.isArray(chat.messages) ? chat.messages : []),
      }))
      .filter((chat: TConversation) => chat.messages.length > 0);
  } catch {
    return [];
  }
}
