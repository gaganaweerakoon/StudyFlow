import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { PlannerView } from '../../src/components/views/PlannerView';
import { TasksView } from '../../src/components/views/TasksView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const scenario = new URLSearchParams(location.search).get('scenario') === 'manual' ? 'manual' : 'default';
const uid = 'synthetic-task-planner-' + scenario;
const day = '2028-02-29';
const sharedTitle = 'Shared task title';
const allday = Array.from({ length: 7 }, (_, offset) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return {
    id: 'fixture-packed-' + offset, title: 'Synthetic full day', subjectId: '',
    date: date.toISOString().slice(0, 10), dayIndex: (date.getUTCDay() + 6) % 7,
    startHour: 8, durationHours: 14, status: 'upcoming' as const, blockType: 'free' as const,
  };
});
const initial: WorkspaceSnapshot = {
  theme:'dark', accentColor:'#818cf8', density:'comfortable', dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:'synthetic-physics',name:'Physics',code:'PHY',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'synthetic-maths',name:'Maths',code:'MAT',units:[],chapters:[]},
  ],
  sessions:[
    {id:'unrelated-calendar-same-title',subjectId:'synthetic-physics',title:sharedTitle,date:day,dayIndex:1,
      startHour:18,durationHours:1,status:'upcoming',blockType:'study'},
    ...(scenario === 'manual' ? allday : []),
  ],
  tasks:[
    {id:'maths-a', title:sharedTitle,subjectId:'synthetic-maths',dueDate:day,dueLabel:day,
      status:'todo',priority:'medium',estimatedMinutes:60,description:'Maths provenance canary',subtasks:[]},
    {id:'physics-b', title:sharedTitle,subjectId:'synthetic-physics',dueDate:day,dueLabel:day,
      status:'todo',priority:'medium',estimatedMinutes:30,description:'Physics provenance canary',subtasks:[]},
  ],
  goals:[{id:'untouched-goal', title:'Untouched milestone',subjectId:'synthetic-physics',category:'tasks',current:0,
    target:1,unit:'tasks',deadline:day,milestones:[{id:'untouched-link',label:'Synthetic reference',date:day,done:false,taskId:'physics-b'}]}],
  folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],xpPoints:0,
  challenges:[],notifications:[],
  preferences:{
    name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false,
  },
};

function Surface() {
  const app = useApp();
  useEffect(() => {
    Object.assign(window, { fixtureTaskPlanner: {
      renamePhysics: () => app.updateTask('physics-b', {title:'Renamed Physics'}),
      deletePhysics: () => app.deleteTasks(['physics-b']),
      openPlannerLinkedTask: app.openPlannerLinkedTask,
    } });
  }, [app.updateTask, app.deleteTasks, app.openPlannerLinkedTask]);
  return <div className="h-screen overflow-auto">
    <nav className="flex gap-3" aria-label="Disposable fixture navigation">
      <button type="button" onClick={()=>app.setRoute('planner')}>Fixture planner</button>
      <button type="button" onClick={()=>app.setRoute('tasks')}>Fixture tasks</button>
      <button type="button" onClick={()=>app.deleteTasks(['maths-a'])}>Fixture delete Maths</button>
      <button type="button" onClick={()=>app.updateTask('physics-b', {title:'Renamed Physics'})}>Fixture rename Physics</button>
      <button type="button" onClick={()=>app.updateTask('physics-b', {subjectId:'synthetic-maths'})}>Fixture move Physics task</button>
    </nav>
    <output hidden data-testid="task-planner-state">{JSON.stringify({
      route:app.route, tasks:app.tasks, goals:app.goals, sessions:app.savedSessions, toasts: app.toasts,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route === 'tasks' ? <TasksView /> : <PlannerView />}
    </div>
    <QuickModals />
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
void start().catch(error=>{document.body.textContent=String(error);});
