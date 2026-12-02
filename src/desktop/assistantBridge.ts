import type { DesktopHistory, DesktopUsage } from '../assistant/AssistantContext';
import {
  PDF_NOTE_CONTINUATION_MAX,
  PDF_NOTE_JOURNAL_MAX,
  sanitizePdfNoteDurableState,
  type PdfNoteDurableState,
} from '../assistant/pdfNoteContinuation';

export type HistoryDocument = Pick<DesktopHistory, 'conversations' | 'companion'> & PdfNoteDurableState;
type UsageDocument = Pick<DesktopUsage, 'records'>;

export function desktopAssistantBridge(
  initialHistory: HistoryDocument,
  initialUsage: UsageDocument,
  saveHistory: ((data: HistoryDocument) => Promise<void>) & {
    saveExact?: (data: HistoryDocument) => Promise<number>;
    trackDeferredWrites?: (completion: Promise<void>) => void;
  },
  saveUsage: (data: UsageDocument) => Promise<void>,
  workspaceScope = 'desktop-workspace',
): { history: DesktopHistory; usage: DesktopUsage } {
  let committedA04: Required<PdfNoteDurableState> = sanitizePdfNoteDurableState(initialHistory);
  const priorQuestions = Array.isArray(initialHistory.pdfNoteContinuations)
    ? initialHistory.pdfNoteContinuations.filter((item) =>
        item && typeof item.id === 'string' && typeof item.chatId === 'string' &&
        typeof item.questionMessageId === 'string' && typeof item.originTurnId === 'string')
    : [];
  let latestHistory: HistoryDocument = {
    conversations: initialHistory.conversations.map((chat) => ({
      ...chat,
      messages: chat.messages.map((message) => {
        if (message.role !== 'assistant' || message.pdfNoteQuestionId) return message;
        const prior = priorQuestions.find((item) => item.chatId === chat.id &&
          item.questionMessageId === message.id && chat.messages.some((source) =>
            source.id === item.originTurnId && source.role === 'user'));
        return prior ? { ...message, pdfNoteQuestionId: prior.id } : message;
      }),
    })),
    companion: initialHistory.companion,
    ...committedA04,
  };
  let latestUsage = initialUsage;
  let historyWriteQueue: Promise<void> = Promise.resolve();

  function enqueueHistoryWrite(write: () => Promise<void>): Promise<void> {
    const result = historyWriteQueue.then(write);
    historyWriteQueue = result.catch(() => {});
    saveHistory.trackDeferredWrites?.(historyWriteQueue);
    return result;
  }

  function buildMergedDoc(
    conversations: DesktopHistory['conversations'],
    companion: DesktopHistory['companion'],
    a04: Required<PdfNoteDurableState>,
  ): HistoryDocument {
    return {
      conversations,
      companion,
      ...(a04.pdfNoteContinuations.length ? { pdfNoteContinuations: a04.pdfNoteContinuations } : {}),
      ...(a04.pdfNoteJournals.length ? { pdfNoteJournals: a04.pdfNoteJournals } : {}),
      ...(a04.pdfNoteTombstones.length ? { pdfNoteTombstones: a04.pdfNoteTombstones } : {}),
    };
  }

  function protectRecoveryTranscript(
    proposed: DesktopHistory['conversations'],
    previous: DesktopHistory['conversations'],
    durable: Required<PdfNoteDurableState> = committedA04,
  ) {
    const anchors = new Map<string, Set<string>>();
    function protect(chatId: string, ids: string[]) {
      const current = anchors.get(chatId) ?? new Set<string>();
      ids.forEach((id) => current.add(id));
      anchors.set(chatId, current);
    }
    for (const item of durable.pdfNoteContinuations) {
      if (item.expiresAt > Date.now()) protect(item.chatId, [item.originTurnId, item.questionMessageId]);
    }
    for (const item of durable.pdfNoteJournals) {
      protect(item.chatId, [item.userTurnId, item.messageId]);
    }
    const removed = new Set(durable.pdfNoteTombstones
      .filter((item) => item.kind === 'chat_removed').map((item) => item.chatId));
    const next = proposed.filter((chat) => !removed.has(chat.id));
    for (const [chatId, ids] of anchors) {
      if (removed.has(chatId)) continue;
      const index = next.findIndex((chat) => chat.id === chatId);
      if (index >= 0 && [...ids].every((id) => next[index].messages.some((message) => message.id === id))) continue;
      const existing = previous.find((chat) => chat.id === chatId);
      if (!existing || ![...ids].every((id) => existing.messages.some((message) => message.id === id))) continue;
      if (index >= 0) next[index] = existing;
      else next.push(existing);
    }
    return next;
  }

  // Keep the queued state available while SQLite writes finish, including across sign-in remounts.
  return {
    history: {
      exactDurableHistory: true as const,
      workspaceScope,
      get conversations() { return latestHistory.conversations; },
      get companion() { return latestHistory.companion; },
      get pdfNoteContinuations() { return committedA04.pdfNoteContinuations; },
      get pdfNoteJournals() { return committedA04.pdfNoteJournals; },
      get pdfNoteTombstones() { return committedA04.pdfNoteTombstones; },
      save(conversations, companion) {
        return enqueueHistoryWrite(async () => {
          // Merge at execution, not when queued: an earlier journal update may just have committed.
          const nextA04 = sanitizePdfNoteDurableState(committedA04);
          const candidate = buildMergedDoc(
            protectRecoveryTranscript(conversations, latestHistory.conversations, nextA04),
            companion,
            nextA04,
          );
          await saveHistory(candidate);
          committedA04 = nextA04;
          latestHistory = candidate;
        });
      },
      saveCompanion(companion) {
        return enqueueHistoryWrite(async () => {
          const nextA04 = sanitizePdfNoteDurableState(committedA04);
          const candidate = buildMergedDoc(latestHistory.conversations, companion, nextA04);
          await saveHistory(candidate);
          committedA04 = nextA04;
          latestHistory = candidate;
        });
      },
      savePdfNoteState(updater, conversationsOverride, companionOverride) {
        return enqueueHistoryWrite(async () => {
          const nextA04 = sanitizePdfNoteDurableState(updater(committedA04));
          if (
            (nextA04.pdfNoteJournals.length > PDF_NOTE_JOURNAL_MAX &&
              nextA04.pdfNoteJournals.length > committedA04.pdfNoteJournals.length) ||
            (nextA04.pdfNoteContinuations.length > PDF_NOTE_CONTINUATION_MAX &&
              nextA04.pdfNoteContinuations.length > committedA04.pdfNoteContinuations.length)
          ) {
            throw new Error('Finish or remove an existing PDF note request before starting another.');
          }
          const conversations = conversationsOverride
            ? protectRecoveryTranscript(conversationsOverride, latestHistory.conversations, nextA04)
            : latestHistory.conversations;
          const companion = companionOverride !== undefined ? companionOverride : latestHistory.companion;
          const candidate = buildMergedDoc(conversations, companion, nextA04);
          // A rejected journal must not enter the ordinary pending slot or flush at close.
          if (saveHistory.saveExact) await saveHistory.saveExact(candidate);
          else await saveHistory(candidate);
          committedA04 = nextA04;
          latestHistory = candidate;
        });
      },
    },
    usage: {
      get records() { return latestUsage.records; },
      save(records) {
        latestUsage = { records };
        return saveUsage(latestUsage);
      },
    },
  };
}
