// Production Exams, Floating Pip and Planner with disposable IndexedDB.
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, type DesktopHistory } from '../../src/assistant/AssistantContext';
import { ExamsView } from '../../src/components/views/ExamsView';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { PlannerView } from '../../src/components/views/PlannerView';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { StudySession } from '../../src/types/studyflow';
import '../../src/index.css';

const uid = 'synthetic-exam-exact-plan';
const day = '2028-06-05', next = '2028-06-06', previous = '2028-06-04';
const series = (id: number, title: string, weekdays: string, start_time: string, end_time: string,
  blockType: 'study' | 'sleep' = 'study') => ({
  id, title, weekdays, valid_from: previous, valid_until: next, start_time, end_time,
  studyflowSubjectId: blockType === 'study' ? 'physics' : '', blockType,
  countsTowardStudy: blockType === 'study',
});
const event = (id: string, title: string, startHour: number, date = day): StudySession => ({
  id, title, startHour, durationHours: 0.5, date, dayIndex: date === day ? 0 : 1,
  subjectId: 'physics', status: 'upcoming', blockType: 'study',
});
const initial: WorkspaceSnapshot = {
  theme: 'light', accentColor: '#4f46e5', density: 'comfortable', dashboardWidgets: [],
  subjects: [
    { ...INITIAL_SUBJECTS[0], id: 'chem', name: 'Chemistry', code: 'CHEM', units: [], chapters: [] },
    { ...INITIAL_SUBJECTS[0], id: 'physics', name: 'Physics', code: 'PHY', units: [], chapters: [] },
  ],
  legacyArchive: {
    recurring_events: [
      series(1, 'Private physics recurring canary', '0', '09:00', '10:00'),
      series(2, 'Private overnight protected canary', '6', '23:30', '01:00', 'sleep'),
      series(3, 'Cancelled occurrence', '0', '11:00', '11:30'),
      series(4, 'Locally deleted occurrence', '0', '12:00', '12:30'),
      series(5, 'Original moved occurrence', '0', '13:00', '13:30'),
      series(6, 'Original for persisted move', '0', '14:00', '14:30'),
    ],
    recurrence_exceptions: [{ series_id: 3, date: day }],
    recurrence_overrides: [{ series_id: 5, occurrence_date: day, scheduled_date: next,
      start_time: '13:00', end_time: '13:30' }],
    tasks: [],
  },
  removedOccurrences: ['legacy-series-4-' + day],
  sessions: [
    event('legacy-series-6-' + day, 'Private persisted move', 14, next),
    event('late-move-source', 'Private owned one-off canary', 16, next),
    event('control-february', 'Unrelated current event', 9, '2028-02-29'),
  ],
  tasks: [], notes: [], goals: [], folders: [], decks: [], flashcards: [], exams: [{
    id: 'qa-exam', title: 'QA Chemistry Final', subjectId: 'chem', date: '2028-06-20',
    time: '10:00', room: 'QA', weightPercent: 35, prepProgress: 48, targetGrade: 'A',
    syllabusTopics: ['QA equilibrium', 'QA electrochemistry'], mockHistory: [],
  }, {
    id: 'qa-unassigned', title: 'QA Unassigned Final', subjectId: '', date: '2028-07-01',
    time: '10:00', room: 'QA', weightPercent: 0, prepProgress: 0, targetGrade: 'A',
    syllabusTopics: [], mockHistory: [],
  }], quizzes: [],
  focusHistory: [], xpPoints: 0, challenges: [], notifications: [],
  preferences: { name: 'Fixture learner', email: '', major: '', onboarding: 'complete',
    pomodoroFocusMin: 25, pomodoroBreakMin: 5, breaksEnabled: true, autoStartBreaks: false,
    ambientSound: 'None', desktopNotifications: false, examReminders: false, weeklyDigest: false,
    highContrastText: false, showFocusStreak: false, localBackupAuto: false, reducedMotion: true },
};

let nextHistorySave: { started: boolean; wait: Promise<void>; release(): void } | undefined;
const fixtureHistoryHold = {
  arm() {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    nextHistorySave = { started: false, wait, release };
  },
  reached() { return nextHistorySave?.started === true; },
  release() { nextHistorySave?.release(); nextHistorySave = undefined; },
};
const desktopHistory: DesktopHistory = {
  conversations: [],
  async save() {
    const queued = nextHistorySave;
    if (queued) {
      queued.started = true;
      await queued.wait;
    }
  },
};
Object.assign(window, { fixtureHistoryHold });

function Surface() {
  const app = useApp();
  return <main className="h-screen overflow-auto">
    <nav aria-label="Fixture navigation" className="flex flex-wrap gap-2">
      <button onClick={() => app.setRoute('assistant')}>Fixture back to Pip</button>
      <button onClick={() => app.setRoute('exams')}>Fixture open Exams</button>
      <button onClick={() => app.updateSubject('chem', { archived: true })}>Fixture archive Chemistry</button>
      <button onClick={() => app.addSession(event('ignore', 'Private late protected canary', 15), [])}>
        Fixture insert late blocker
      </button>
      <button onClick={() => app.updateSession('late-move-source', { date: day, dayIndex: 0 })}>
        Fixture move late blocker
      </button>
    </nav>
    <output data-testid="plan-state" hidden>{JSON.stringify({
      route: app.route, archived: app.subjects.find(subject => subject.id === 'chem')?.archived, projected: app.sessions.map(row => [row.id, row.date]), toasts: app.toasts,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route === 'planner' ? <PlannerView /> : app.route === 'exams' ? <ExamsView /> : <AssistantChat />}</div>
    <FloatingAssistant />
  </main>;
}

async function start() {
  let workspace = await openBrowserWorkspace(uid);
  if (!workspace.initial) {
    await workspace.writer.save(initial);
    workspace.close();
    workspace = await openBrowserWorkspace(uid);
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider>
        <AssistantProvider browserScope={uid}
          desktopHistory={location.search === '?hold' ? desktopHistory : undefined}>
          <Surface />
        </AssistantProvider>
      </AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error => { document.body.textContent = String(error); });
