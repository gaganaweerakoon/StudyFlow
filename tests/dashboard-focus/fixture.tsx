import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot, type FocusTimerState } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { DashboardView } from '../../src/components/views/DashboardView';
import { PlannerView } from '../../src/components/views/PlannerView';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_DASHBOARD_WIDGETS, INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-dashboard-focus-browser';
const scenario = new URLSearchParams(location.search).get('case');
const day = '2028-02-29';
const sharedTitle = 'Shared study block';
const otherTimer: FocusTimerState = {
  mode:'Countdown',phase:'focus',running:true,startedAtMs:Date.parse('2028-02-29T09:59:45Z'),
  calendarSessionId:'maths-event',subjectId:'synthetic-maths',taskTitle:sharedTitle,
  secondsLeft:1780,totalSeconds:1800,elapsedSeconds:20,completionModalOpen:false,lastCompletedMinutes:0,
  cycleCount:0,miniVisible:false,manualDurationOverride:true,
};
const clock: Record<string,FocusTimerState> = {
  running:otherTimer,
  paused:{...otherTimer,running:false,secondsLeft:1800,elapsedSeconds:0},
  break:{...otherTimer,phase:'break',secondsLeft:280,totalSeconds:300,
    pausedFocus:{mode:'Countdown',secondsLeft:1780,totalSeconds:1800,elapsedSeconds:20}},
  rating:{...otherTimer,running:false,completionModalOpen:true,lastCompletedMinutes:20/60},
};
const initial: WorkspaceSnapshot = {
  theme:'dark', accentColor:'#818cf8', density:'comfortable', dashboardWidgets:INITIAL_DASHBOARD_WIDGETS,
  subjects:[
    {...INITIAL_SUBJECTS[0],id:'synthetic-physics',name:'Physics',code:'PHY',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'synthetic-maths',name:'Maths',code:'MAT',units:[],chapters:[]},
  ],
  ...(scenario && Object.hasOwn(clock,scenario) ? {focusClock:{at:Date.now(),timer:clock[scenario]}} : {}),
  ...(scenario==='recurring' ? {legacyArchive:{recurring_events:[{
    id:42,title:'Exact recurring Physics',weekdays:'1',valid_from:day,valid_until:day,
    start_time:'09:45',end_time:'11:00',studyflowSubjectId:'synthetic-physics',
    blockType:'study',countsTowardStudy:true,
  }],recurrence_exceptions:[],recurrence_overrides:[],tasks:[]}} : {}),
  sessions:[
    {id:'physics-event',subjectId:'synthetic-physics',title:sharedTitle,date:day,dayIndex:1,
      startHour:9.5,durationHours:1.75,status:'upcoming',blockType:'study'},
    {id:'maths-event',subjectId:'synthetic-maths',title:sharedTitle,date:day,dayIndex:1,
      startHour:9+50/60,durationHours:1,status:'upcoming',blockType:'study'},
    {id:'future-event',subjectId:'synthetic-physics',title:'Later study block',date:day,dayIndex:1,
      startHour:15,durationHours:1,status:'upcoming',blockType:'study'},
    {id:'past-event',subjectId:'synthetic-physics',title:'Earlier study block',date:day,dayIndex:1,
      startHour:7,durationHours:1,status:'upcoming',blockType:'study'},
    {id:'protected-sleep',subjectId:'',title:'Protected sleep row',date:day,dayIndex:1,
      startHour:9,durationHours:3,status:'upcoming',blockType:'sleep',countsTowardStudy:true},
    {id:'noncounting',subjectId:'',title:'Noncounting row',date:day,dayIndex:1,
      startHour:9,durationHours:3,status:'upcoming',blockType:'free',countsTowardStudy:false},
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
      <button type="button" onClick={()=>app.setRoute('dashboard')}>Fixture dashboard</button>
      <button type="button" onClick={()=>{
        startTransition(()=>app.toggleFocusRunning());
        [...document.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Focus' &&
          button.parentElement?.textContent?.includes('PHY · 105 min'))?.click();
      }}>Fixture queue original timer, click Physics</button>
      <button type="button" onClick={()=>app.setRoute('planner')}>Fixture planner</button>
      <button type="button" onClick={()=>app.setRoute('focus')}>Fixture focus</button>
    </nav>
    <output hidden data-testid="focus-fixture-state">{JSON.stringify({
      route:app.route, timer:app.focusTimer, history:app.focusHistory,
      tasks:app.tasks, goals:app.goals, calendar:app.savedSessions, toasts:app.toasts,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route === 'focus' ? <FocusTimerView /> : app.route === 'planner' ? <PlannerView /> : <DashboardView />}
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
  const offered: Array<string | null | undefined> = [];
  const save = opened.writer.save.bind(opened.writer);
  opened.writer.save = async snapshot => {
    offered.push(snapshot.focusClock?.timer.calendarSessionId);
    return save(snapshot);
  };
  Object.assign(window,{fixtureOfferedFocusEvents:()=>offered.slice()});
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={opened} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
