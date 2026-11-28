import type { DesktopHistory, DesktopUsage } from '../assistant/AssistantContext';

type HistoryDocument = Pick<DesktopHistory, 'conversations' | 'companion'>;
type UsageDocument = Pick<DesktopUsage, 'records'>;

export function desktopAssistantBridge(
  initialHistory: HistoryDocument,
  initialUsage: UsageDocument,
  saveHistory: (data: HistoryDocument) => Promise<void>,
  saveUsage: (data: UsageDocument) => Promise<void>,
): { history: DesktopHistory; usage: DesktopUsage } {
  let latestHistory = initialHistory;
  let latestUsage = initialUsage;

  // Keep the queued state available while SQLite writes finish, including across sign-in remounts.
  return {
    history: {
      get conversations() { return latestHistory.conversations; },
      get companion() { return latestHistory.companion; },
      save(conversations, companion) {
        latestHistory = { conversations, companion };
        return saveHistory(latestHistory);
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
