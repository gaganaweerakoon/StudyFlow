import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { GoalsView } from '../../src/components/views/GoalsView';
import { TasksView } from '../../src/components/views/TasksView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-goal-milestone';
const subjectId = 'fixture-physics';
const day = '2028-03-26';
const createTask = (id: string, title: string, status: 'todo' | 'done' = 'todo') => ({
  id, title, subjectId, dueDate: day, dueLabel: day, status, priority: 'medium' as const,
  estimatedMinutes: 30, description: '', subtasks: [],
});
const initial: WorkspaceSnapshot = {
  theme: 'dark', accentColor: '#818cf8', density: 'comfortable', dashboardWidgets: [],
  subjects: [{ ...INITIAL_SUBJECTS[0], id: subjectId, name: 'Fixture Physics', code: 'PHY', units: [], chapters: [] }],
  tasks: [
    createTask('fixture-first', 'First linked task'), createTask('fixture-second', 'Second linked task'),
    createTask('fixture-existing', 'Previously completed task', 'done'),
  ],
  goals: [
    { id: 'fixture-meter', title: 'Proportional fixture goal', subjectId, category: 'weekly', current: 0,
      target: 100, unit: '%', deadline: day, milestones: [
        { id: 'm-first', label: 'First linked task', done: false, date: day, taskId: 'fixture-first' },
        { id: 'm-second', label: 'Second linked task', done: false, date: day, taskId: 'fixture-second' },
      ] },
    { id: 'fixture-manual', title: 'Independent manual fixture goal', subjectId, category: 'tasks', current: 2,
      target: 2, unit: 'tasks', deadline: day, completedAt: '2028-02-27T09:00:00.000Z', milestones: [] },
    { id: 'fixture-unrelated', title: 'Unrelated fixture goal', category: 'weekly', current: 1, target: 12,
      unit: 'hrs', deadline: day, milestones: [] },
    { id: 'fixture-existing-link', title: 'Existing link fixture goal', subjectId, category: 'tasks',
      current: 0, target: 1, unit: 'tasks', deadline: day, milestones: [] },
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
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable fixture navigation">
      <button type="button" onClick={() => app.setRoute('tasks')}>Fixture Tasks</button>
      <button type="button" onClick={() => app.setRoute('goals')}>Fixture Goals</button>
    </nav>
    <output hidden data-testid="goal-milestone-ready">{app.route}</output>
    <div className="h-[calc(100vh-2rem)]">{showGoals ? <GoalsView /> : <TasksView />}</div>
  </div>;
}

async function start() {
  const opened = await openBrowserWorkspace(uid);
  if (!opened.initial) {
    await opened.writer.save(initial);
    opened.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={opened} browserUserId={uid}><Surface /></AppProvider>,
  );
}
void start().catch(error => { document.body.textContent = String(error); });
