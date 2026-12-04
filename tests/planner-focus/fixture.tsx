import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { PlannerView } from '../../src/components/views/PlannerView';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-planner-focus-browser';
const day = '2028-02-29';
const sharedTitle = 'Shared study block';
const initial: WorkspaceSnapshot = {
  theme:'dark', accentColor:'#818cf8', density:'comfortable', dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:'synthetic-physics',name:'Physics',code:'PHY',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'synthetic-maths',name:'Maths',code:'MAT',units:[],chapters:[]},
  ],
  sessions:[
    {id:'physics-event',subjectId:'synthetic-physics',title:sharedTitle,date:day,dayIndex:1,
      startHour:9.5,durationHours:1.75,status:'upcoming',blockType:'study'},
    {id:'maths-event',subjectId:'synthetic-maths',title:sharedTitle,date:day,dayIndex:1,
      startHour:9+50/60,durationHours:1,status:'upcoming',blockType:'study'},
    {id:'future-event',subjectId:'synthetic-physics',title:'Later study block',date:day,dayIndex:1,
      startHour:15,durationHours:1,status:'upcoming',blockType:'study'},
    {id:'past-event',subjectId:'synthetic-physics',title:'Earlier study block',date:day,dayIndex:1,
      startHour:7,durationHours:1,status:'upcoming',blockType:'study'},
  ],
  tasks:[{id:'untouched-task', title:'Untouched practice',subjectId:'synthetic-physics',dueDate:day,dueLabel:day,
    status:'todo',priority:'medium',estimatedMinutes:10,description:'',subtasks:[]}],
  goals:[{id:'untouched-goal', title:'Untouched milestone',subjectId:'synthetic-physics',category:'tasks',current:0,
    target:1,unit:'tasks',deadline:day,milestones:[{id:'untouched-link',label:'Synthetic reference',date:day,done:false,taskId:'untouched-task'}]}],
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
  return <div className="h-screen overflow-auto">
    <nav className="flex gap-3" aria-label="Disposable fixture navigation">
      <button type="button" onClick={()=>app.setRoute('planner')}>Fixture planner</button>
      <button type="button" onClick={()=>app.setRoute('focus')}>Fixture focus</button>
    </nav>
    <output hidden data-testid="focus-fixture-state">{JSON.stringify({
      route:app.route, timer:app.focusTimer, history:app.focusHistory,
      tasks:app.tasks, goals:app.goals, calendar:app.savedSessions,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route === 'focus' ? <FocusTimerView /> : <PlannerView />}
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
