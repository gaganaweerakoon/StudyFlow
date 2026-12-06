import { createRoot } from 'react-dom/client';
import { lazy, Suspense, useEffect } from 'react';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { DEFAULT_CALENDAR_SYNC_CATEGORIES } from '../../src/integrations/googleCalendar/types';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import { DEFAULT_GOAL_VIEW_PREFERENCES } from '../../src/utils/goalFilters';
import '../../src/index.css';

import { LocalRecoverySettings } from '../../src/components/views/LocalRecoverySettings';

const SettingsView = lazy(() => import('../../src/components/views/SettingsView').then(m => ({ default:m.SettingsView })));
const TasksView = lazy(() => import('../../src/components/views/TasksView').then(m => ({ default:m.TasksView })));
const PlannerView = lazy(() => import('../../src/components/views/PlannerView').then(m => ({ default:m.PlannerView })));
const GoalsView = lazy(() => import('../../src/components/views/GoalsView').then(m => ({ default:m.GoalsView })));
const query = new URLSearchParams(location.search);
const account = query.get('account');
const uid = account === 'alternate' ? 'recovery-fixture-alt' :
  account === 'weekly' ? 'recovery-fixture-weekly' : 'recovery-fixture-main';
const day = '2028-02-29';

const seed: WorkspaceSnapshot = {
  theme:'light', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[{ ...INITIAL_SUBJECTS[0], id:'recovery-subject', name:'Synthetic Physics', units:[], chapters:[] }],
  tasks:[{ id:'recovery-task', title:'Recovery A task', dueDate:day, dueLabel:day, subjectId:'recovery-subject',
    status:'todo', priority:'medium', description:'', estimatedMinutes:45, subtasks:[] }],
  sessions:[{ id:'recovery-session', title:'Recovery A event', date:day, dayIndex:1, subjectId:'recovery-subject',
    startHour:13, durationHours:1, status:'upcoming', blockType:'study' }],
  goals:[{ id:'recovery-goal', title:'Recovery A goal', category:'tasks', subjectId:'recovery-subject',
    current:0, target:1, unit:'tasks', deadline:day,
    milestones:[{ id:'recovery-milestone', label:'Exact task link', taskId:'recovery-task', done:false, date:day }] }],
  folders:[{ id:'notes', name:'Notes' }], notes:[], decks:[], flashcards:[], exams:[], quizzes:[],
  focusHistory:[], challenges:[], notifications:[], xpPoints:0,
  preferences:{
    name:'Recovery fixture name', email:'recovery@example.invalid', major:'', onboarding:'complete',
    pomodoroFocusMin:25, pomodoroBreakMin:5, breaksEnabled:true, ambientSound:'None', autoStartBreaks:false,
    desktopNotifications:false, examReminders:false, weeklyDigest:false, reducedMotion:true,
    highContrastText:false, showFocusStreak:false, localBackupAuto:false,
    pipMemoryEnabled:true, pipMemory:{general:'Fixture preference A'}, goalsPrefs:DEFAULT_GOAL_VIEW_PREFERENCES,
    googleAccount:{id:'placeholder-account',name:'Fixture Account',email:'fixture@example.invalid'},
    googleCalendarSyncByAccount:{},
  },
};
const documentWithOldExport: WorkspaceSnapshot = {
  ...seed,
  previousWorkspace: { ...seed, tasks: seed.tasks.map(row => ({ ...row, title:'Existing legacy export marker' })) },
};

function Surface() {
  const app = useApp();
  const updateTask = app.updateTask;
  useEffect(() => {
    const onBackgroundEdit = () => updateTask('recovery-task',{title:'Same-tab background edit'});
    window.addEventListener('fixture-recovery-background-edit',onBackgroundEdit);
    return () => window.removeEventListener('fixture-recovery-background-edit',onBackgroundEdit);
  }, [updateTask]);
  useEffect(() => {
    const start = () => app.toggleFocusRunning();
    window.addEventListener('fixture-recovery-background-focus',start);
    return () => window.removeEventListener('fixture-recovery-background-focus',start);
  }, [app.toggleFocusRunning]);
  function makeWeeklyExceptions() {
    const weeklySeries = app.sessions.filter(row=>row.title==='Recovery Tuesday weekly');
    const original = weeklySeries.find(row=>row.date===day);
    const later = weeklySeries.find(row=>row.date==='2028-03-07');
    if (original && later) {
      app.updateSession(original.id,{startHour:16});
      app.deleteSession(later.id);
    }
  }
  function editToB() {
    app.updateTask('recovery-task', {title:'Recovery B task', dueDate:'2028-03-02',dueLabel:'2028-03-02'});
    app.toggleTaskStatus('recovery-task');
    app.updateSession('recovery-session',{title:'Recovery B event',startHour:14});
    app.updateGoal('recovery-goal',{title:'Recovery B goal'});
    app.setTheme('dark');
    app.updatePreferences({
      pipMemory:{general:'Fixture preference B'}, pomodoroFocusMin:30,
      googleCalendarSyncByAccount:{'placeholder-account':{
        enabled:false, accountSub:'placeholder-account', calendarId:'fixture-id',
        calendarName:'Synthetic current metadata', timeZone:'UTC', categories:DEFAULT_CALENDAR_SYNC_CATEGORIES,
        syncedItems:{}, lastSyncedAt:null, lastError:null,
      }},
    });
  }

  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable test navigation" className="flex flex-wrap gap-2">
      <button onClick={()=>app.setRoute('settings')}>Fixture settings</button>
      <button onClick={()=>app.setRoute('tasks')}>Fixture tasks</button>
      <button onClick={()=>app.setRoute('planner')}>Fixture planner</button>
      <button onClick={()=>app.setRoute('goals')}>Fixture goals</button>
      <button onClick={editToB}>Fixture make B edits</button>
      <button onClick={()=>app.updateTask('recovery-task',{title:'Other-tab committed task'})}>Fixture other-tab edit</button>
      <button onClick={()=>app.addTask({...seed.tasks[0],title:'New workspace task'})}>Fixture start new workspace</button>
      <button onClick={makeWeeklyExceptions}>Fixture move and remove weekly occurrences</button>
      <button onClick={app.toggleFocusRunning}>Fixture toggle focus</button>
      <button onClick={()=>app.takeFocusBreak(5)}>Fixture take focus break</button>
      <button onClick={app.endFocusBreak}>Fixture return to paused focus</button>
      <button onClick={app.resetFocusTimer}>Fixture reset focus</button>
    </nav>
    <output hidden data-testid="fixture-state">{JSON.stringify({
      tasks:app.tasks, sessions:app.savedSessions, projectedCalendar:app.sessions, goals:app.goals, preferences:app.preferences,
      focus:{running:app.focusTimer.running, phase:app.focusTimer.phase, paused:Boolean(app.focusTimer.pausedFocus), started:app.focusTimer.startedAtMs !== undefined},
      browserWipeAvailable:Boolean(app.wipeData),
    })}</output>
    <Suspense fallback={<p>Loading fixture screen</p>}>
      <div className="h-[calc(100vh-2rem)]">
        {app.route === 'tasks' ? <TasksView /> : app.route === 'planner' ? <PlannerView /> :
          app.route === 'goals' ? <GoalsView /> : <><SettingsView /><LocalRecoverySettings controls={app.localRecovery} /></>}
      </div>
    </Suspense>
  </div>;
}

async function start() {
  const workspace = query.get('runtime') === 'demo' ? undefined : await openBrowserWorkspace(uid);
  if (workspace && !workspace.initial && query.get('empty') !== '1') {
    await workspace.writer.save(documentWithOldExport);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={workspace ? uid : undefined} demo={!workspace}>
      <AuthProvider>
        <AssistantProvider browserScope={uid}>
          <Surface />
        </AssistantProvider>
      </AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error => { document.body.textContent = String(error); });
