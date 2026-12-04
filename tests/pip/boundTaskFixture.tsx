// Isolated A02 bound-task acceptance entry. The production index never imports this file.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspacePersistence, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { Subject } from '../../src/types/studyflow';
import { computeWorkspaceBackupFingerprint, sanitizeWorkspaceForBackup } from '../../src/integrations/googleDrive/serializer';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const sessionId = params.get('session') || 'default';
const surface = params.get('surface') === 'floating' ? 'floating' : 'full';
const storageKey = `bound_task_ws_${sessionId}`;
const settingsKey = 'studyflow.assistant.settings.v1';
const holdRestoreFixture = sessionId === 'task-date-capture-held';
const nonReplacingSaveBorrowFixture = sessionId === 'task-date-deferred';
const RELEASE_TEST_RESTORE = 'release-bound-task-fixture-restore';

function ensureSettings() {
  if (params.get('tz') === 'none') return;
  try {
    const existing = JSON.parse(localStorage.getItem(settingsKey) ?? 'null');
    if (existing && typeof existing.timezone === 'string' && existing.timezone) return;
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
      id: 'sub-physics',
      name: 'භෞතික විද්‍යාව',
      code: '',
      color: '#7c3aed',
      units: [{ id: 'unit-mech', title: 'යාන්ත්‍ර විද්‍යාව' }],
      chapters: [
        {
          id: 'ch-meas',
          unitId: 'unit-mech',
          title: '1.1 මිනුම් CHAPTER_SENTINEL_12',
          topics: [],
        },
        {
          id: 'ch-newton',
          unitId: 'unit-mech',
          title: '1.2 නිව්ටන්ගේ නියම',
          topics: [],
        },
      ],
    },
    {
      ...base,
      id: 'sub-cmaths',
      name: 'සංයුක්ත ගණිතය',
      code: '',
      color: '#2563eb',
      units: [{ id: 'unit-calc', title: 'කලනය' }],
      chapters: [
        {
          id: 'ch-int',
          unitId: 'unit-calc',
          title: 'අනුකලනය',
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
    sessions: [],
    tasks: [
      {
        id: 'task-phys-newton',
        title: 'Newton’s laws problem set',
        dueDate: '2026-11-30',
        dueLabel: 'Today',
        status: 'todo',
        priority: 'high',
        estimatedMinutes: 45,
        description: 'Work through free-body diagrams and second-law pulley questions.',
        subtasks: [{ id: 'st-1', title: 'Sketch free-body forces', completed: false }],
        subjectId: 'sub-physics',
      },
      {
        id: 'task-phys-optics-decoy',
        title: 'Geometric optics SAME_SUBJECT_DECOY_77',
        dueDate: '2026-12-01',
        dueLabel: 'Tomorrow',
        status: 'todo',
        priority: 'medium',
        estimatedMinutes: 30,
        description: 'Thin lens sign convention practice.',
        subtasks: [],
        subjectId: 'sub-physics',
      },
      {
        id: 'task-phys-overdue',
        title: 'Kinematics overdue drill',
        dueDate: '2026-11-29',
        dueLabel: 'Yesterday',
        status: 'todo',
        priority: 'high',
        estimatedMinutes: 25,
        description: '',
        subtasks: [],
        subjectId: 'sub-physics',
      },
      {
        id: 'task-cmaths-decoy-1',
        title: 'Integration drill CMATHS_DECOY_A',
        dueDate: '2026-11-30',
        dueLabel: 'Today',
        status: 'todo',
        priority: 'high',
        estimatedMinutes: 40,
        description: '',
        subtasks: [],
        subjectId: 'sub-cmaths',
      },
      {
        id: 'task-cmaths-decoy-2',
        title: 'Vectors revision CMATHS_DECOY_B',
        dueDate: '2026-11-30',
        dueLabel: 'Today',
        status: 'todo',
        priority: 'medium',
        estimatedMinutes: 35,
        description: '',
        subtasks: [],
        subjectId: 'sub-cmaths',
      },
    ],
    notes: [
      {
        id: 'note-phys-private',
        title: 'Private Physics Note',
        subjectId: 'sub-physics',
        folderId: '',
        tags: [],
        linkedResources: [],
        attachments: [],
        pdfHighlights: [],
        pinned: false,
        content: 'NOTE_SENTINEL_88',
        updatedAt: '2026-11-30',
      },
    ],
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
      pipMemory: { general: 'PREF_SENTINEL_42' },
    },
  } as unknown as WorkspaceSnapshot;
}

function Surface() {
  const app = useApp();
  const assistant = useAssistant();

  useEffect(() => {
    app.setRoute(surface === 'floating' ? 'tasks' : 'assistant');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen p-3">
      <div className="flex flex-wrap gap-2 mb-3" role="toolbar" aria-label="Fixture controls">
        <button type="button" onClick={() => app.setRoute('assistant')}>Open full Pip</button>
        <button type="button" onClick={() => {
          const subject = app.subjects.find(item => item.id === 'sub-physics');
          if (subject) app.updateSubject(subject.id, { color: subject.color });
        }}>Materialize fixture snapshot</button>
        <button type="button" onClick={() => {
          // Hold the real exclusive replacement on an empty, disposable synthetic calendar.
          sessionStorage.setItem('bound-task-hold-replacement', 'armed');
          void app.wipeData?.(['calendar']);
        }}>Hold synthetic workspace replacement</button>
        {nonReplacingSaveBorrowFixture && <button type="button" onClick={() => {
          // Hold only the existing exclusive save lane, not a replacement. No Google call or write.
          void app.withGoogleWorkspaceSnapshot(async () => {
            sessionStorage.setItem('bound-task-save-lane', 'held');
            await new Promise<void>(() => {});
          });
        }}>Hold synthetic non-replacing save lane</button>}
        {holdRestoreFixture && <>
          <button type="button" onClick={() => {
            const { snapshot, revision } = app.getBackupWorkspaceState();
            const payload = sanitizeWorkspaceForBackup(snapshot);
            // Identical scoped tasks but a distinguishable workspace after the in-place restore.
            payload.accentColor = '#295aa0';
            void app.restoreWorkspaceFromBackup(payload, {
              expectedRevision: revision,
              expectedWorkspaceHash: computeWorkspaceBackupFingerprint(snapshot),
            }, async () => {}).then(() => {
              sessionStorage.setItem('bound-task-restore-state', 'published');
            }, () => { sessionStorage.setItem('bound-task-restore-state', 'failed'); });
          }}>Hold synthetic in-place restore</button>
          <button type="button" onClick={() => document.dispatchEvent(new Event(RELEASE_TEST_RESTORE))}>
            Release synthetic in-place restore
          </button>
        </>}
        <button type="button" onClick={() => app.setRoute('tasks')}>Open tasks view</button>
        <button type="button" onClick={() => app.deleteTasks(['task-phys-newton'])}>Delete Newton task</button>
        <button type="button" onClick={() => app.updateTask('task-phys-newton', { subjectId: 'sub-cmaths' })}>Move Newton task to Maths</button>
        <button type="button" onClick={() => app.updateSubject('sub-physics', { archived: true })}>Archive Physics subject</button>
        <button type="button" onClick={() => app.updateSubject('sub-physics', { name: 'Chemistry' })}>Rename Physics subject</button>
        <button type="button" onClick={() => app.updateSubject('sub-physics', { code: 'CHEM' })}>Change Physics code</button>
        <button type="button" onClick={() => assistant.setIncludeContext(!assistant.includeContext)}>Toggle workspace context</button>
        <button type="button" onClick={() => assistant.draftMentions.dismissChannel('tasks')}>Dismiss tasks channel</button>
        <button type="button" onClick={() => assistant.draftMentions.dismissChannel('syllabus')}>Dismiss syllabus channel</button>
        <button type="button" onClick={() => assistant.newTemporaryChat()}>Start temporary chat</button>
      </div>

      <output hidden data-testid="fixture-toasts">{JSON.stringify(app.toasts)}</output>
      <output hidden data-testid="workspace-state">{JSON.stringify({
        tasks: app.tasks,
        notes: app.notes,
        subjects: app.subjects,
        sessions: app.sessions,
        pipMemory: app.preferences.pipMemory ?? {},
      })}</output>
      <output hidden data-testid="command-destination">{JSON.stringify({
        route: app.route,
        task: app.taskDueView,
      })}</output>
      <output hidden data-testid="assistant-meta">{JSON.stringify({
        activeId: assistant.activeId,
        includeContext: assistant.includeContext,
        dismissed: assistant.draftMentions.dismissedChannels,
        conversationCount: assistant.conversations.length,
      })}</output>

      {app.route === 'assistant' ? (
        <div style={{ height: 760 }}>
          <AssistantChat />
        </div>
      ) : (
        <>
          <div data-testid="tasks-surface">Tasks surface active</div>
          <FloatingAssistant />
        </>
      )}
    </main>
  );
}

function start() {
  ensureSettings();
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  const initial = saved ?? createSyntheticWorkspace();
  const writer: WorkspacePersistence['writer'] = {
    async flush() {},
    async save(data: WorkspaceSnapshot) {
      const countKey = 'bound-task-fixture-writer-count';
      sessionStorage.setItem(countKey, String(Number(sessionStorage.getItem(countKey) ?? 0) + 1));
      if (sessionStorage.getItem('bound-task-hold-replacement') === 'armed') {
        sessionStorage.setItem('bound-task-hold-replacement', 'held');
        await new Promise<void>(() => {});
      }
      if (sessionStorage.getItem("bound-task-fixture-fail-save") === "1") throw Error("Disposable storage failure");
      localStorage.setItem(storageKey, JSON.stringify(data));
    },
    ...(nonReplacingSaveBorrowFixture ? {
      withCurrentBrowserWorkspace: work => work(async () => { throw Error('This fixture must not persist a borrowed workspace.'); }),
    } : {}),
    ...(holdRestoreFixture ? {
      restoreBrowserWorkspace: async (build, verify, verifyConnection) => {
        const gate = new Promise<void>(resolve => document.addEventListener(RELEASE_TEST_RESTORE, () => resolve(), { once: true }));
        sessionStorage.setItem('bound-task-restore-state', 'held');
        await gate;
        await verifyConnection();
        const replacement = build();
        verify();
        localStorage.setItem(storageKey, JSON.stringify(replacement));
      },
    } : {}),
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={{ initial, writer }}>
      <AuthProvider>
        <AssistantProvider browserScope={`bound-task-${sessionId}`}>
          <Surface />
        </AssistantProvider>
      </AuthProvider>
    </AppProvider>,
  );
}

start();
