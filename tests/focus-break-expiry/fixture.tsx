import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { DashboardView } from '../../src/components/views/DashboardView';
import { FloatingMiniTimer } from '../../src/components/shell/FloatingMiniTimer';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_DASHBOARD_WIDGETS, INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const account='synthetic-pomodoro-break';
const scenario=new URLSearchParams(location.search).get('scenario');
const focusMin=scenario==='default'||scenario==='calendar'?25:40;
const breakMin=scenario==='default'||scenario==='calendar'?5:3;
const chemistry='synthetic-chemistry';
const physics='synthetic-physics';
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:INITIAL_DASHBOARD_WIDGETS,
  subjects:[{...INITIAL_SUBJECTS[0],id:chemistry,name:'Fixture Chemistry',code:'CHEM',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:physics,name:'Fixture Physics',code:'PHYS',units:[],chapters:[]}],
  focusClock:{at:Date.now(),timer:{
    phase:'focus',mode:'Pomodoro',running:false,elapsedSeconds:0,totalSeconds:focusMin*60,secondsLeft:focusMin*60,
    subjectId:chemistry,taskTitle:'Measured synthetic focus',cycleCount:0,miniVisible:false,completionModalOpen:false,lastCompletedMinutes:0,
  }},
  sessions:scenario==='calendar'?[{id:'synthetic-current-calendar',subjectId:physics,title:'Exact upcoming Physics block',
    date:'2028-02-29',dayIndex:1,startHour:10.05,durationHours:0.5,blockType:'study',status:'upcoming'}]:[],
  tasks:[],goals:[],folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{
    name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:focusMin,pomodoroBreakMin:breakMin,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false,
  },
};
function Fixture(){
  const app=useApp();
  return <div className="h-screen overflow-auto">
    <nav className="flex gap-3" aria-label="Disposable focus break routes">
      <button onClick={()=>app.setRoute('focus')}>Fixture Focus</button>
      <button onClick={()=>app.setRoute('dashboard')}>Fixture Dashboard</button>
    </nav>
    <output hidden data-testid="fixture-clock">{JSON.stringify(app.focusTimer)}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route==='dashboard'?<DashboardView/>:<FocusTimerView/>}</div>
    {scenario==='dismiss' && <FloatingMiniTimer/>}
    <QuickModals/>
  </div>;
}
async function start(){
  const workspace=await openBrowserWorkspace(account);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={account}>
      <AuthProvider><AssistantProvider browserScope={account}><Fixture/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
