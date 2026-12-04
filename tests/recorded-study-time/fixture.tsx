import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { DashboardView } from '../../src/components/views/DashboardView';
import { AnalyticsView } from '../../src/components/views/AnalyticsView';
import { PlannerView } from '../../src/components/views/PlannerView';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_DASHBOARD_WIDGETS, INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid='synthetic-actual-study-hours';
const day='2028-02-29';
const chem='synthetic-chemistry';
const phys='synthetic-physics';
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',
  dashboardWidgets:INITIAL_DASHBOARD_WIDGETS.map(widget=>({...widget,visible:true})),
  subjects:[
    {...INITIAL_SUBJECTS[0],id:chem,name:'Chemistry',code:'CHEM',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:phys,name:'Physics',code:'PHYS',units:[],chapters:[]},
  ],
  sessions:[
    {id:'synthetic-designated-chemistry',subjectId:chem,title:'Chemistry planned block',date:day,dayIndex:1,
      startHour:9,durationHours:1.5,status:'upcoming',blockType:'study'},
    {id:'synthetic-designated-physics',subjectId:phys,title:'Physics missed block',date:day,dayIndex:1,
      startHour:6,durationHours:2,status:'missed',blockType:'study'},
  ],
  tasks:[],goals:[],folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  focusClock:{at:Date.now(),timer:{
    phase:'focus',mode:'Pomodoro',totalSeconds:1500,secondsLeft:1500,elapsedSeconds:0,running:false,
    subjectId:chem,taskTitle:'Chemistry measured focus',cycleCount:0,miniVisible:false,
    completionModalOpen:false,lastCompletedMinutes:0,
  }},
  preferences:{
    name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,breaksEnabled:true,
    autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false,
  },
};
function Fixture(){
  const app=useApp();
  return <div className="h-screen overflow-auto">
    <nav className="flex gap-3" aria-label="Disposable study-time test routes">
      <button onClick={()=>app.setRoute('planner')}>Fixture Planner</button>
      <button onClick={()=>app.setRoute('focus')}>Fixture Focus</button>
      <button onClick={()=>app.setRoute('dashboard')}>Fixture Dashboard</button>
      <button onClick={()=>app.setRoute('analytics')}>Fixture Analytics</button>
    </nav>
    <output hidden data-testid="fixture-timer">{JSON.stringify(app.focusTimer)}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route==='planner'?<PlannerView/>:app.route==='focus'?<FocusTimerView/>:
        app.route==='analytics'?<AnalyticsView/>:<DashboardView/>}
    </div>
    <QuickModals/>
  </div>;
}
async function start(){
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Fixture/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
