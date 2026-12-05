import { startTransition, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { GoalsView } from '../../src/components/views/GoalsView';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-pip-goal-milestone';
const params = new URLSearchParams(location.search);
const observeCreate = params.has('create-goal');
const temporary = observeCreate && params.has('temporary');
const goalWrites: WorkspaceSnapshot['goals'][] = [];
if (observeCreate) Object.defineProperty(window, '__fixtureGoalWrites', { value: goalWrites });
const subjectId = 'fixture-physics';
const day = '2028-03-26';
const createTask = (id: string, title: string, status: 'todo' | 'done' = 'todo') => ({
  id, title, subjectId, dueDate: day, dueLabel: day, status, priority: 'medium' as const,
  estimatedMinutes: 30, description: '', subtasks: [],
});
const initial: WorkspaceSnapshot = {
  theme: 'dark', accentColor: '#818cf8', density: 'comfortable', dashboardWidgets: [],
  subjects: [{ ...INITIAL_SUBJECTS[0], id: subjectId, name: 'Fixture Physics', code: 'PHY', units: [], chapters: [] },
    { ...INITIAL_SUBJECTS[0], id: 'fixture-maths', name: 'Fixture Maths', code: 'MTH', units: [], chapters: [] }],
  tasks: [
    createTask('fixture-first', 'First linked task', 'done'), createTask('fixture-second', 'Second linked task', 'done'),
    createTask('fixture-existing', 'Previously completed task', 'done'),
  ],
  goals: [
    { id: 'fixture-meter', title: 'Proportional fixture goal', subjectId, category: 'weekly', current: 100,
      target: 100, unit: '%', deadline: day, completedAt: '2028-02-27T08:00:00.000Z', milestones: [
        { id: 'm-first', label: 'First linked task', done: true, date: day, taskId: 'fixture-first' },
        { id: 'm-second', label: 'Second linked task', done: true, date: day, taskId: 'fixture-second' },
      ] },
    { id: 'fixture-manual', title: 'Independent manual fixture goal', subjectId, category: 'tasks', current: 2,
      target: 2, unit: 'tasks', deadline: day, completedAt: '2028-02-27T09:00:00.000Z', milestones: [] },
    { id: 'fixture-unrelated', title: 'Proportional fixture goal decoy', category: 'weekly', current: 1, target: 12,
      unit: 'hrs', deadline: day, milestones: [] },
  ],
  sessions: [], folders: [], notes: [], decks: [], flashcards: [], exams: [], quizzes: [], focusHistory: [],
  xpPoints: 0, challenges: [], notifications: [],
  preferences: {
    name: 'Fixture learner', email: '', major: '', pomodoroFocusMin: 25, pomodoroBreakMin: 5,
    breaksEnabled: true, autoStartBreaks: false, ambientSound: 'None', desktopNotifications: false,
    examReminders: false, weeklyDigest: false, reducedMotion: true, highContrastText: false,
    showFocusStreak: false, localBackupAuto: false,
  },
};

function Surface() {
  const app = useApp();
  const showGoals = app.route === 'goals';
  const armed = useRef(false);
  useEffect(() => {
    const beforeApprove = (event: MouseEvent) => {
      if (!armed.current || !(event.target instanceof Element) ||
          !event.target.closest('button')?.textContent?.trim().startsWith('Approve Selected')) return;
      armed.current = false;
      startTransition(() => app.updateGoal('fixture-manual',{ title: 'Last-minute task practice' }));
    };
    document.addEventListener('click', beforeApprove, true);
    return () => document.removeEventListener('click', beforeApprove, true);
  },[app.updateGoal]);
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable fixture navigation">
      <button type="button" onClick={() => app.setRoute('assistant')}>Fixture Pip</button>
      <button type="button" onClick={() => app.setRoute('goals')}>Fixture Goals</button>
      {observeCreate && <button type="button" onClick={() => { armed.current = true; }}>Queue competing fixture rename</button>}
      {temporary && <button type="button" onClick={() => app.addGoal({
        title: 'Temporary standalone goal', target: 10, current: 0, unit: 'tasks',
        category: 'weekly', deadline: '', milestones: [],
      })}>Create competing temporary goal</button>}
    </nav>
    <output hidden data-testid="pip-goal-milestone-ready">{app.route}</output>
    {temporary && <output hidden data-testid="fixture-temporary-goals">{JSON.stringify(app.goals)}</output>}
    <div className="h-[calc(100vh-2rem)]">{showGoals ? <GoalsView /> : <AssistantChat />}</div>
  </div>;
}

async function start() {
  if (temporary) {
    createRoot(document.getElementById('root')!).render(
      <AppProvider demo>
        <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
      </AppProvider>,
    );
    return;
  }
  const opened = await openBrowserWorkspace(uid);
  if (!opened.initial) {
    await opened.writer.save(initial);
    opened.close();
    location.reload();
    return;
  }
  if (observeCreate) {
    const save = opened.writer.save;
    opened.writer.save = data => {
      goalWrites.push(structuredClone(data.goals));
      return save(data);
    };
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={opened} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error => { document.body.textContent = String(error); });
