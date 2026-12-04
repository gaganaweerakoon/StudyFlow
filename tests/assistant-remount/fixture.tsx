import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, type DesktopHistory, type DesktopUsage } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { desktopAssistantBridge, type HistoryDocument } from '../../src/desktop/assistantBridge';
import { snapshotWriter, type SnapshotDocument, type StoredSnapshot } from '../../src/desktop/storage';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { resolveAuthGateState } from '../../src/firebase/authGateLogic';
import '../../src/index.css';

type UsageDocument = Pick<DesktopUsage, 'records'>;
const historyKey = 'sf-remount-fixture-history';
const usageKey = 'sf-remount-fixture-usage';
const workspaceKey = 'sf-remount-fixture-workspace';
const stamp = Date.parse('2026-12-04T10:00:00Z');
const initialHistory: HistoryDocument = {
  conversations: [
    { id: 'fixture-keep', title: 'Original retained chat', messages: [{ id: 'keep-1', role: 'user', text: 'Fixture study message retained' }] },
    { id: 'fixture-delete', title: 'Original removable chat', messages: [{ id: 'delete-1', role: 'user', text: 'Fixture message to delete' }] },
  ],
  companion: { messages: [{ id: 'companion-canary', role: 'user', text: 'Companion history canary',
    createdAt: stamp, timeLabel: '10:00', date: '2026-12-04', kind: 'chat', read: true, state: 'complete' }],
    lastReadAt: stamp, updatedAt: stamp },
};
const initialUsage: UsageDocument = { records: [{ id: 'usage-canary', day: '2026-12-04', at: stamp, provider: 'gemini', model: 'fixture-model', status: 'complete' }] };
const account = (key: string) => ({ id: key, email: key + '@example.test', name: 'Synthetic account ' + key });
const history = getOrSeed(historyKey, initialHistory);
const usage = getOrSeed(usageKey, initialUsage);
const workspace = getOrSeed(workspaceKey, {
  theme: 'light', subjects: [], tasks: [], sessions: [], goals: [], notes: [],
  preferences: { googleAccount: account('owner-a'), major: 'SYNTHETIC WORKSPACE CANARY' },
} as unknown as WorkspaceSnapshot);
const attempts: Array<{ revision: number; data: HistoryDocument }> = [];
let holdNext = false;
let held: ((outcome: 'resolve' | 'reject') => void) | undefined;
function getOrSeed<T>(key: string, initial: T): StoredSnapshot<T> {
  const raw = localStorage.getItem(key);
  if (raw) return JSON.parse(raw);
  const result = { revision: 1, data: initial };
  localStorage.setItem(key, JSON.stringify(result));
  return result;
}
function ops<T>(key: string, expected: SnapshotDocument) {
  return {
    async load(document: SnapshotDocument): Promise<StoredSnapshot<T> | null> {
      if (document !== expected) throw Error('Incorrect fixture document');
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    },
    async save(document: SnapshotDocument, revision: number, data: T) {
      if (document !== expected) throw Error('Incorrect fixture document');
      if (document === 'assistant_history') {
        attempts.push({ revision, data: structuredClone(data) as HistoryDocument });
        if (holdNext) {
          holdNext = false;
          const outcome = await new Promise<'resolve' | 'reject'>(resolve => { held = resolve; });
          held = undefined;
          if (outcome === 'reject') throw Error('Synthetic storage rejected the history write');
        }
      }
      const actual = JSON.parse(localStorage.getItem(key) ?? 'null') as StoredSnapshot<T> | null;
      if (revision !== actual?.revision) throw Error('Invalid fixture revision');
      localStorage.setItem(key, JSON.stringify({revision: revision + 1, data}));
      return revision + 1;
    },
  };
}
const historyWriter = snapshotWriter('assistant_history', history.revision, ops<HistoryDocument>(historyKey, 'assistant_history'));
const usageWriter = snapshotWriter('assistant_usage', usage.revision, ops<UsageDocument>(usageKey, 'assistant_usage'));
const workspaceWriter = snapshotWriter('workspace', workspace.revision, ops<WorkspaceSnapshot>(workspaceKey, 'workspace'));
const bridge = desktopAssistantBridge(history.data, usage.data, historyWriter.save, usageWriter.save, 'synthetic-desktop');
Object.assign(window, { fixtureAssistant: {
  observe: () => ({ held: Boolean(held), attempts, committedConversations: bridge.history.conversations, pending: historyWriter.hasPending() }),
} });

function Gate({ desktopHistory, desktopUsage }: { desktopHistory: DesktopHistory; desktopUsage: DesktopUsage }) {
  const app = useApp();
  const ready = resolveAuthGateState({
    desktopMode: true,
    authReady: true,
    hasFirebaseUser: false,
    hasDesktopGoogleAccount: Boolean(app.preferences.googleAccount),
  }) === 'ready';
  return <>
    <section aria-label="Synthetic desktop controls" style={{ position: "relative", zIndex: 100, display: "flex", gap: 8, padding: 8 }}>
      <button onClick={() => { holdNext = true; }}>Hold next history write</button>
      <button onClick={() => held?.('resolve')}>Release successful acknowledgement</button>
      <button onClick={() => held?.('reject')}>Reject held write</button>
      <button onClick={() => {
        const current = desktopHistory.companion;
        if (!current || !desktopHistory.saveCompanion) throw Error('Missing fixture Companion');
        void desktopHistory.saveCompanion({
          ...current, updatedAt: stamp + 1,
          messages: [...current.messages, { ...current.messages[0], id: 'independent-companion',
            text: 'Independently acknowledged Companion entry' }],
        });
      }}>Queue independent Companion save</button>
      <button onClick={() => app.updatePreferences({ googleAccount: undefined })}>Simulate desktop sign-out</button>
      <button onClick={() => app.updatePreferences({ googleAccount: account('owner-a') })}>Simulate original account sign-in</button>
      <button onClick={() => app.updatePreferences({ googleAccount: account('owner-b') })}>Simulate different account sign-in</button>
    </section>
    {ready ? <AssistantProvider desktopHistory={desktopHistory} desktopUsage={desktopUsage}>
      <div style={{ height: 720 }}><AssistantChat /></div>
    </AssistantProvider> : <p role="status">Desktop account signed out</p>}
  </>;
}

createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{ initial:workspace.data, writer:workspaceWriter }}>
    <AuthProvider>
      <Gate desktopHistory={bridge.history} desktopUsage={bridge.usage} />
    </AuthProvider>
  </AppProvider>,
);
