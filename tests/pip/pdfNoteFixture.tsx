// Isolated A04 desktop PDF-to-Notes continuation acceptance entry. The production index never imports this file.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant, type ChatMessage, type DesktopUsage } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import {
  snapshotWriter,
  type SnapshotDocument,
  type SnapshotStorageOps,
  type StoredSnapshot,
} from '../../src/desktop/storage';
import { desktopAssistantBridge, type HistoryDocument } from '../../src/desktop/assistantBridge';
import type { Subject } from '../../src/types/studyflow';
import '../../src/index.css';

declare global {
  interface Window {
    __A04_SQLITE_BRIDGE_LOAD__?: (document: SnapshotDocument) => Promise<StoredSnapshot<unknown> | null>;
    __A04_SQLITE_BRIDGE_SAVE__?: (
      document: SnapshotDocument,
      revision: number,
      data: unknown,
    ) => Promise<number>;
    __A04_TEST_API__?: {
      selectChat: (id: string) => void;
      triggerDualSurfaceSend: (text: string) => void;
      triggerDualSurfaceRetry: () => void;
      triggerConcurrentOrdinaryEdit: (title: string) => void;
      getWorkspaceRevision: () => number;
      hasOrdinaryPending: () => boolean;
      flushWorkspaceWriter: () => Promise<void>;
    };
  }
}

const params = new URLSearchParams(location.search);
const sessionId = params.get('session') || 'default';
const mode = params.get('mode') === 'browser' ? 'browser' : 'desktop';
const surface = params.get('surface') === 'floating'
  ? 'floating'
  : params.get('surface') === 'dual'
    ? 'dual'
    : 'full';
const workspaceScope = params.get('workspaceScope') || 'desktop-workspace';
const storageKey = `a04_pdf_note_ws_${sessionId}`;
const settingsKey = 'studyflow.assistant.settings.v1';

function ensureSettings() {
  try {
    const existing = JSON.parse(localStorage.getItem(settingsKey) ?? 'null');
    localStorage.setItem(settingsKey, JSON.stringify({
      provider: 'gemini',
      models: {},
      maxOutput: 0,
      dailyLimit: 0,
      showUsageInChat: true,
      showRateLimits: true,
      ...(existing ?? {}),
      timezone: 'Asia/Colombo',
    }));
  } catch { /* ignore storage errors */ }
}

function createSyntheticWorkspace(): WorkspaceSnapshot {
  const base = INITIAL_SUBJECTS[0];
  const subjects: Subject[] = [
    {
      ...base,
      id: 'sub-chem-si',
      name: 'රසායන විද්‍යාව',
      code: '',
      color: '#7c3aed',
      units: [{ id: 'unit-chem-1', title: 'මූලික රසායන විද්‍යාව' }],
      chapters: [
        {
          id: 'ch-chem-1',
          unitId: 'unit-chem-1',
          title: '1.1 පරමාණුක ව්‍යුහය',
          topics: [],
        },
        {
          id: 'ch-chem-2',
          unitId: 'unit-chem-1',
          title: '1.2 රසායනික ගණනය',
          topics: [],
        },
      ],
    },
    {
      ...base,
      id: 'sub-phys-ja',
      name: '物理学',
      code: '',
      color: '#2563eb',
      units: [{ id: 'unit-phys-1', title: '力学' }],
      chapters: [
        {
          id: 'ch-phys-1',
          unitId: 'unit-phys-1',
          title: '1.1 運動の法則',
          topics: [],
        },
        {
          id: 'ch-phys-2',
          unitId: 'unit-phys-1',
          title: '1.2 力学の基礎',
          topics: [],
        },
      ],
    },
  ];

  return {
    theme: 'light',
    accentColor: '#4f46e5',
    density: 'comfortable',
    dashboardWidgets: [],
    subjects,
    sessions: [
      {
        id: 'sess-cal-91',
        title: 'CALENDAR_CANARY_SESSION_91',
        subjectId: 'sub-chem-si',
        day: 'Mon',
        startTime: '09:00',
        durationMin: 60,
        completed: false,
        type: 'Review',
      },
    ],
    tasks: [
      {
        id: 'task-ord-1',
        title: 'Original ordinary task',
        dueDate: '2026-12-01',
        dueLabel: 'Tomorrow',
        status: 'todo',
        priority: 'medium',
        estimatedMinutes: 30,
        description: 'Ordinary baseline task',
        subtasks: [],
        subjectId: 'sub-chem-si',
      },
    ],
    notes: [],
    folders: [],
    exams: [],
    goals: [],
    decks: [],
    flashcards: [],
    quizzes: [],
    focusHistory: [],
    challenges: [],
    xpPoints: 0,
    notifications: [],
    preferences: {
      name: 'Student',
      email: '',
      major: '',
      pomodoroFocusMin: 25,
      pomodoroBreakMin: 5,
      breaksEnabled: true,
      autoStartBreaks: false,
      ambientSound: 'None',
      desktopNotifications: false,
      examReminders: false,
      weeklyDigest: false,
      reducedMotion: true,
      highContrastText: false,
      showFocusStreak: false,
      localBackupAuto: false,
      pipMemoryEnabled: true,
      pipMemory: {
        general: 'NON_CALENDAR_PREF_KEEP_11',
        lessons: 'CALENDAR_PREF_CANARY_42_LESSONS',
        homework: 'CALENDAR_PREF_CANARY_42_HOMEWORK',
      },
    },
  } as unknown as WorkspaceSnapshot;
}

function createInitialHistory(): HistoryDocument {
  const calendarTurn: ChatMessage[] = [
    {
      id: 'msg-cal-u1',
      role: 'user',
      text: 'What is on my schedule? CALENDAR_CANARY_TURN_91',
    },
    {
      id: 'msg-cal-a1',
      role: 'assistant',
      text: 'Your calendar has CALENDAR_CANARY_SESSION_91 at 09:00.',
    },
  ];
  const otherChatTurn: ChatMessage[] = [
    {
      id: 'msg-other-u1',
      role: 'user',
      text: 'Other chat note OTHER_CHAT_CANARY_77',
    },
    {
      id: 'msg-other-a1',
      role: 'assistant',
      text: 'Reply in other chat OTHER_CHAT_CANARY_77',
    },
  ];
  return {
    conversations: [
      {
        id: 'chat-main-1',
        title: 'Study chat',
        messages: calendarTurn,
      },
      {
        id: 'chat-other-77',
        title: 'Other chat',
        messages: otherChatTurn,
      },
    ],
  };
}

function Surface({
  desktopWriter,
}: {
  desktopWriter?: ReturnType<typeof snapshotWriter<WorkspaceSnapshot>>;
}) {
  const app = useApp();
  const assistant = useAssistant();
  const [editCount, setEditCount] = useState(0);

  useEffect(() => {
    app.setRoute(surface === 'full' ? 'assistant' : 'notes');
    if (surface === 'dual') {
      assistant.setPetOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    window.__A04_TEST_API__ = {
      selectChat: assistant.switchChat,
      triggerDualSurfaceSend(text: string) {
        const fullPane = document.querySelector('[data-testid="full-pip-pane"]');
        const floatPane = document.querySelector('[data-testid="floating-pip-pane"]');
        const fullBtn = fullPane?.querySelector('button[aria-label="Send message"]') as HTMLButtonElement | null;
        const floatBtn = floatPane?.querySelector('button[aria-label="Send message"]') as HTMLButtonElement | null;
        if (fullBtn && floatBtn) {
          fullBtn.click();
          floatBtn.click();
          return;
        }
        // Fallback if one composer is absent: set draft and invoke two same-tick send() calls directly.
        assistant.setDraft(text);
        void assistant.send();
        void assistant.send();
      },
      triggerDualSurfaceRetry() {
        const fullPane = document.querySelector('[data-testid="full-pip-pane"]');
        const floatPane = document.querySelector('[data-testid="floating-pip-pane"]');
        const findRetry = (root: Element | null) =>
          Array.from(root?.querySelectorAll('button') ?? []).find(
            (btn) => btn.textContent?.trim() === 'Retry saving',
          ) as HTMLButtonElement | undefined;
        const fullRetry = findRetry(fullPane);
        const floatRetry = findRetry(floatPane);
        if (fullRetry && floatRetry) {
          fullRetry.click();
          floatRetry.click();
          return;
        }
        throw new Error('Expected rendered Retry saving buttons on full and floating Pip');
      },
      triggerConcurrentOrdinaryEdit(title: string) {
        app.updateTask('task-ord-1', { title });
      },
      getWorkspaceRevision() {
        return desktopWriter?.getRevision() ?? -1;
      },
      hasOrdinaryPending() {
        return desktopWriter?.hasPending() ?? false;
      },
      async flushWorkspaceWriter() {
        await desktopWriter?.flush();
      },
    };
    return () => {
      delete window.__A04_TEST_API__;
    };
  }, [app, assistant, desktopWriter]);

  return (
    <main className="min-h-screen p-3">
      <div className="flex flex-wrap gap-2 mb-3" role="toolbar" aria-label="A04 fixture controls">
        <button type="button" onClick={() => app.setRoute('assistant')}>Open full Pip</button>
        <button type="button" onClick={() => app.setRoute('notes')}>Open notes view</button>
        <button
          type="button"
          onClick={() => {
            const next = editCount + 1;
            setEditCount(next);
            app.updateTask('task-ord-1', { title: `Dirty ordinary edit ${next}` });
          }}
        >
          Make ordinary dirty edit
        </button>
        <button type="button" onClick={() => app.updateSubject('sub-chem-si', { archived: true })}>
          Archive Chemistry subject
        </button>
        <button type="button" onClick={() => app.updateSubject('sub-chem-si', { name: 'Renamed Chemistry' })}>
          Rename Chemistry subject
        </button>
        <button
          type="button"
          onClick={() => {
            const target = app.notes[0];
            if (target) app.deleteNote(target.id);
          }}
        >
          Delete first note
        </button>
        <button
          type="button"
          onClick={() => {
            const target = app.notes[0];
            if (target) app.updateNote(target.id, { title: 'Manually Replaced Note', content: 'User replaced body' });
          }}
        >
          Replace first note
        </button>
        <button type="button" onClick={() => {
          const original = app.notes[0];
          if (original) app.createNote(original.subjectId, original.folderId, { title: original.title, content: 'Same-title decoy' });
        }}>
          Add same-title decoy
        </button>
        <button type="button" onClick={() => {
          const decoy = app.notes.find((note) => note.content === 'Same-title decoy');
          if (decoy) app.setSelectedNoteId(decoy.id);
        }}>
          Select same-title decoy
        </button>
        <button type="button" onClick={() => assistant.setIncludeContext(!assistant.includeContext)}>
          Toggle workspace context
        </button>
        <button type="button" onClick={() => assistant.draftMentions.dismissChannel('notes')}>
          Dismiss notes channel
        </button>
        <button type="button" onClick={() => assistant.draftMentions.dismissChannel('syllabus')}>
          Dismiss syllabus channel
        </button>
        <button type="button" onClick={() => assistant.switchChat('chat-other-77')}>
          Switch to other chat
        </button>
        <button type="button" onClick={() => assistant.switchChat('chat-main-1')}>
          Switch to main chat
        </button>
        <button type="button" onClick={() => assistant.newChat()}>
          Start new chat
        </button>
      </div>

      <output hidden data-testid="workspace-state">{JSON.stringify({
        notes: app.notes,
        selectedNoteId: app.selectedNoteId,
        tasks: app.tasks,
        sessions: app.sessions,
        subjects: app.subjects,
        pipWriteReceipts: app.pipWriteReceipts,
        exactDurablePipNoteReady: app.exactDurablePipNoteReady,
      })}</output>
      <output hidden data-testid="assistant-state">{JSON.stringify({
        activeId: assistant.activeId,
        busy: assistant.busy,
        includeContext: assistant.includeContext,
        dismissed: assistant.draftMentions.dismissedChannels,
        messages: assistant.active.messages.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          savePending: m.savePending,
          pdfNoteOperationId: m.pdfNoteOperationId,
          pdfNoteProvenance: m.pdfNoteProvenance,
          appliedActions: m.appliedActions,
          actionLinks: m.actionLinks,
        })),
      })}</output>

      {surface === 'dual' ? (
        <div className="grid grid-cols-2 gap-3">
          <section data-testid="full-pip-pane" style={{ height: 700 }}>
            <AssistantChat />
          </section>
          <section data-testid="floating-pip-pane">
            <FloatingAssistant />
          </section>
        </div>
      ) : app.route === 'assistant' ? (
        <div data-testid="full-pip-pane" style={{ height: 740 }}>
          <AssistantChat />
        </div>
      ) : (
        <div data-testid="floating-pip-pane">
          <div data-testid="notes-surface">Notes surface active</div>
          <FloatingAssistant />
        </div>
      )}
    </main>
  );
}

async function start() {
  ensureSettings();

  if (mode === 'browser') {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    const initial = saved ?? createSyntheticWorkspace();
    const writer = {
      async flush() {},
      async save(data: WorkspaceSnapshot) {
        localStorage.setItem(storageKey, JSON.stringify(data));
      },
    };
    createRoot(document.getElementById('root')!).render(
      <AppProvider workspace={{ initial, writer }}>
        <AuthProvider>
          <AssistantProvider browserScope={`a04-browser-${sessionId}`}>
            <Surface />
          </AssistantProvider>
        </AuthProvider>
      </AppProvider>,
    );
    return;
  }

  // Desktop mode: use real snapshotWriter + desktopAssistantBridge backed by host SQLite bridge.
  const bridgeLoad = window.__A04_SQLITE_BRIDGE_LOAD__;
  const bridgeSave = window.__A04_SQLITE_BRIDGE_SAVE__;
  if (!bridgeLoad || !bridgeSave) {
    throw new Error('A04 desktop fixture requires __A04_SQLITE_BRIDGE_LOAD__ and __A04_SQLITE_BRIDGE_SAVE__.');
  }

  const makeOps = <T,>(): SnapshotStorageOps<T> => ({
    load: (doc) => bridgeLoad(doc) as Promise<StoredSnapshot<T> | null>,
    save: (doc, rev, data) => bridgeSave(doc, rev, data),
  });

  const wsOps = makeOps<WorkspaceSnapshot>();
  const histOps = makeOps<HistoryDocument>();
  const usageOps = makeOps<{ records: DesktopUsage['records'] }>();

  let wsRecord = await wsOps.load('workspace');
  if (!wsRecord) {
    const initialWs = createSyntheticWorkspace();
    const rev = await wsOps.save('workspace', 0, initialWs);
    wsRecord = { revision: rev, data: initialWs };
  }

  let histRecord = await histOps.load('assistant_history');
  if (!histRecord) {
    const initialHist = createInitialHistory();
    const rev = await histOps.save('assistant_history', 0, initialHist);
    histRecord = { revision: rev, data: initialHist };
  }

  let usageRecord = await usageOps.load('assistant_usage');
  if (!usageRecord) {
    const rev = await usageOps.save('assistant_usage', 0, { records: [] });
    usageRecord = { revision: rev, data: { records: [] } };
  }

  const workspaceWriter = snapshotWriter<WorkspaceSnapshot>('workspace', wsRecord.revision, wsOps);
  const historyWriter = snapshotWriter<HistoryDocument>('assistant_history', histRecord.revision, histOps);
  const usageWriter = snapshotWriter<{ records: DesktopUsage['records'] }>('assistant_usage', usageRecord.revision, usageOps);

  const bridge = desktopAssistantBridge(
    histRecord.data,
    usageRecord.data,
    (doc) => historyWriter.save(doc),
    (doc) => usageWriter.save(doc),
    workspaceScope,
  );

  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={{ initial: wsRecord.data, writer: workspaceWriter }}>
      <AuthProvider>
        <AssistantProvider desktopHistory={bridge.history} desktopUsage={bridge.usage}>
          <Surface desktopWriter={workspaceWriter} />
        </AssistantProvider>
      </AuthProvider>
    </AppProvider>,
  );
}

void start();
