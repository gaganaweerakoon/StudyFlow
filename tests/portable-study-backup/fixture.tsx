import { createRoot } from 'react-dom/client';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const Settings = lazy(() => import('../../src/components/views/SettingsView').then(m => ({ default:m.SettingsView })));
const Tasks = lazy(() => import('../../src/components/views/TasksView').then(m => ({ default:m.TasksView })));
const Goals = lazy(() => import('../../src/components/views/GoalsView').then(m => ({ default:m.GoalsView })));
const Planner = lazy(() => import('../../src/components/views/PlannerView').then(m => ({ default:m.PlannerView })));

const option = new URLSearchParams(location.search).get('account');
const profile = option === 'target' ? 'target' : option === 'blank' ? 'blank' : 'source';
const uid = 'portable-fixture-' + profile;
const day = '2028-02-29';
const label = profile === 'source' ? 'Source' : 'Target';
const subjectId = label + '-subject';
const taskId = label + '-task';
const sessionId = label + '-session';
const subject = { ...INITIAL_SUBJECTS[0], id:subjectId, name:label+' Physics', code:label, nextExamDate:'',
  units:[{id:'shared-unit',title:'චලිතය'}], chapters:[{id:'shared-chapter',unitId:'shared-unit',title:'Motion',topics:[]}] };
const oneTask = { id:taskId, title:label+' study task', dueDate:day, dueLabel:day, subjectId, status:'todo' as const,
  priority:'medium' as const, description:'Synthetic exact task description', estimatedMinutes:45,
  subtasks:[{id:label+'-step',title:'First step',done:false}] };
const seed: WorkspaceSnapshot = {
  theme:profile === 'source' ? 'light' : 'dark', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[subject],
  tasks:profile === 'source' ? [oneTask] : [oneTask,{...oneTask,id:'Target-unlinked',title:'Target extra task'}],
  sessions:[{id:sessionId,title:label+' study calendar',date:day,dayIndex:1,subjectId,linkedTaskId:taskId,
    startHour:13,durationHours:1,status:'upcoming',blockType:'study'}],
  goals:[{id:label+'-goal',title:label+' study goal',category:'tasks',subjectId,current:0,target:1,unit:'tasks',deadline:day,
    milestones:[{id:label+'-milestone',label:'Exact linked task',taskId,done:false,date:day}]}],
  folders:[{id:'notes',name:'Notes'}], notes:[], decks:[], flashcards:[], exams:[], quizzes:[],
  focusHistory:[], challenges:[], notifications:[], xpPoints:0,
  preferences:{
    name:label+' user profile marker', email:(label+'-profile@example.invalid').toLowerCase(), major:label+' local settings marker',
    pomodoroFocusMin:25, pomodoroBreakMin:5, breaksEnabled:true, autoStartBreaks:false, ambientSound:'None',
    desktopNotifications:false, examReminders:false, weeklyDigest:false, reducedMotion:true,
    highContrastText:false, showFocusStreak:false, localBackupAuto:false, onboarding:'complete',
    pipMemory:{general:label+' private Pip marker'}, googleAccount:{id:'private-id',name:label+' private account marker',email:'local@example.invalid'},
  },
};

function Surface() {
  const app = useApp();
  const [checkpointFixtureState,setCheckpointFixtureState] = useState('');
  useEffect(() => {
    const edit = () => app.updateTask(taskId,{title:label+' changed during review'});
    const focus = () => app.toggleFocusRunning();
    window.addEventListener('fixture-portable-edit', edit);
    window.addEventListener('fixture-portable-focus', focus);
    return () => {
      window.removeEventListener('fixture-portable-edit', edit);
      window.removeEventListener('fixture-portable-focus', focus);
    };
  }, [app.updateTask, app.toggleFocusRunning]);
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable test navigation" className="flex flex-wrap gap-2">
      <button onClick={() => void app.localRecovery?.capture().then(
        () => setCheckpointFixtureState('Fixture checkpoint saved'),
        error => setCheckpointFixtureState(String(error)),
      )}>Fixture seed legacy checkpoint</button>
      {checkpointFixtureState && <output>{checkpointFixtureState}</output>}
      <button onClick={() => app.setRoute('settings')}>Fixture settings</button>
      <button onClick={() => app.setRoute('tasks')}>Fixture tasks</button>
      <button onClick={() => app.setRoute('planner')}>Fixture planner</button>
      <button onClick={() => app.setRoute('goals')}>Fixture goals</button>
      <button onClick={() => app.toggleFocusRunning()}>Fixture start focus</button>
      <button onClick={() => app.resetFocusTimer()}>Fixture reset focus</button>
      <button onClick={() => app.setFocusContext('Source-subject','Source study calendar','Source-session')}>Fixture select imported Focus scope</button>
      <button onClick={() => app.triggerCompleteFocusSession()}>Fixture finish measured focus</button>
      <button onClick={() => app.submitFocusCompletion(4)}>Fixture record new study history</button>
    </nav>
    <output hidden data-testid="portable-fixture-state">
      {JSON.stringify({focus:app.focusTimer,tasks:app.tasks,focusHistory:app.focusHistory,prefs:app.preferences,toasts:app.toasts})}
    </output>
    <Suspense fallback={<p>Loading fixture surface…</p>}>
      <div className="h-[calc(100vh-2rem)]">
        {app.route === 'tasks' ? <Tasks /> : app.route === 'planner' ? <Planner /> : app.route === 'goals' ? <Goals /> : <Settings />}
      </div>
    </Suspense>
  </div>;
}

async function mount() {
  let workspace = await openBrowserWorkspace(uid);
  if (!workspace.initial && profile !== 'blank') {
    await workspace.writer.save(seed);
    workspace.close();
    workspace = await openBrowserWorkspace(uid);
  }
  const flush = workspace.writer.flush;
  let armFlush = false;
  let releaseFlush: (() => void) | undefined;
  workspace.writer.flush = async () => {
    await flush();
    if (!armFlush) return;
    armFlush = false;
    await new Promise<void>(resolve => { releaseFlush = resolve; });
    releaseFlush = undefined;
  };
  Object.assign(window, { fixturePortableFlush: {
    arm: () => { armFlush = true; },
    waiting: () => Boolean(releaseFlush),
    release: () => releaseFlush?.(),
  } });
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void mount();
