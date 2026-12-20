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
  let committedHistory: HistoryDocument = {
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
  // Ordinary edits are already visible in the mounted controller. Keep only the
  // newest intent for a same-window remount, independently of acknowledged state
  // and the exact history lane. Failed intents remain editable rather than being
  // silently replaced by the old disk transcript.
  let ordinary: Pick<HistoryDocument, 'conversations' | 'companion'> & { failed: boolean; companionEpoch: number } | undefined;
  let companionEpoch = 0;
  let companionWritePending = false;
  let remountAccount: string | undefined;
  const ordinaryListeners = new Set<() => void>();
  const notifyOrdinary = () => ordinaryListeners.forEach(notify => notify());
  const subscribeOrdinary = (notify: () => void) => {
    ordinaryListeners.add(notify);
    return () => { ordinaryListeners.delete(notify); };
  };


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
      get conversations() { return committedHistory.conversations; },
      get companion() { return committedHistory.companion; },
      get pdfNoteContinuations() { return committedA04.pdfNoteContinuations; },
      get pdfNoteJournals() { return committedA04.pdfNoteJournals; },
      get pdfNoteTombstones() { return committedA04.pdfNoteTombstones; },
      attachRemountAccount(scope) {
        // Desktop has one local history document, not per-login native storage.
        // Do not hand a running window's pending or recently saved data to a new login.
        remountAccount ??= scope;
        return remountAccount === scope;
      },
      getRemountHistory() {
        return ordinary ? {
          conversations: protectRecoveryTranscript(ordinary.conversations, committedHistory.conversations),
          companion: ordinary.companionEpoch === companionEpoch ? ordinary.companion : committedHistory.companion,
        } : { conversations: committedHistory.conversations, companion: committedHistory.companion };
      },
      getCompanionSaveEpoch() { return companionEpoch; },
      getCompanionSaveGate(mountedEpoch) {
        if (mountedEpoch !== companionEpoch) return 'stale';
        return companionWritePending ? 'saving' : 'current';
      },
      hasUnsavedOrdinaryHistory() { return ordinary?.failed ?? false; },
      subscribeOrdinary,
      save(conversations, companion, mountedCompanionEpoch = companionEpoch) {
        // Keep an existing failure notice visible until a subsequent write is acknowledged.
        const intent = { conversations, companion, companionEpoch: mountedCompanionEpoch, failed: ordinary?.failed ?? false };
        ordinary = intent;
        return enqueueHistoryWrite(async () => {
          // Merge at execution, not when queued: an earlier journal update may just have committed.
          const nextA04 = sanitizePdfNoteDurableState(committedA04);
          const candidate = buildMergedDoc(
            protectRecoveryTranscript(intent.conversations, committedHistory.conversations, nextA04),
            // A persist-before-display Companion write may have ACKed after
            // this controller hydrated. An ordinary chat edit must not copy
            // its older Companion state back over the independent commit.
            intent.companionEpoch === companionEpoch ? intent.companion : committedHistory.companion,
            nextA04,
          );
          try {
            await saveHistory(candidate);
          } catch (error) {
            // A newer write represents the latest local lineage. It may still save it.
            if (ordinary) ordinary.failed = true;
            notifyOrdinary();
            throw error;
          }
          committedA04 = nextA04;
          committedHistory = candidate;
          if (ordinary === intent) {
            ordinary = undefined;
            notifyOrdinary();
          }
        });
      },
      saveCompanion(companion, expectedEpoch = companionEpoch) {
        const changed = () => new Error('Companion history changed. Reload the desktop session before sending.');
        if (companionWritePending || expectedEpoch !== companionEpoch) return Promise.reject(changed());
        companionWritePending = true;
        notifyOrdinary();
        return enqueueHistoryWrite(async () => {
          try {
            if (expectedEpoch !== companionEpoch) throw changed();
            const nextA04 = sanitizePdfNoteDurableState(committedA04);
            const candidate = buildMergedDoc(committedHistory.conversations, companion, nextA04);
            await saveHistory(candidate);
            committedA04 = nextA04;
            committedHistory = candidate;
            companionEpoch += 1;
          } finally {
            companionWritePending = false;
            notifyOrdinary();
          }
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
            ? protectRecoveryTranscript(conversationsOverride, committedHistory.conversations, nextA04)
            : committedHistory.conversations;
          const companion = companionOverride !== undefined ? companionOverride : committedHistory.companion;
          const candidate = buildMergedDoc(conversations, companion, nextA04);
          // A rejected journal must not enter the ordinary pending slot or flush at close.
          if (saveHistory.saveExact) await saveHistory.saveExact(candidate);
          else await saveHistory(candidate);
          committedA04 = nextA04;
          committedHistory = candidate;
          if (companionOverride !== undefined) {
            companionEpoch += 1;
            notifyOrdinary();
          }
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
