import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { DashboardView } from '../../src/components/views/DashboardView';
import { PlannerView } from '../../src/components/views/PlannerView';
import { INITIAL_DASHBOARD_WIDGETS, INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { StudySession } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-dashboard-upcoming';
const scenario=new URLSearchParams(location.search).get('scenario')??'past';
const today='2028-02-29',tomorrow='2028-03-01',end='2028-03-13',outside='2028-03-14';
const subject='synthetic-chemistry';
const block=(id:string,title:string,date:string,startHour:number,extra:Partial<StudySession>={}):StudySession=>({
  id,title,date,startHour,subjectId:subject,durationHours:.5,blockType:'study',status:'upcoming',
  dayIndex:(new Date(date+'T12:00:00').getDay()+6)%7,...extra,
});
const set={
  past:[block('past','Stale past study','2028-02-26',9),
    block('earlier','Earlier today finished slot',today,0,{durationHours:5/60})],
  overnight:[block('overnight','Active overnight study','2028-02-28',23.5,{durationHours:1.5})],
  exact:[block('exact','Active at the exact start',today,10/60)],
  far:[block('far','Far scheduled study',outside,13)],
  transition:[block('transition','Becomes active in one minute',today,11/60)],
  mixed:[
    block('further','Too far to show',outside,6),
    block('today','Later today crosses midnight',today,23.5,{durationHours:1.5}),
    block('tomorrow','Tomorrow morning study',tomorrow,8),
    block('tomorrow-second','Tomorrow midday study',tomorrow,12),
    block('final','Last eligible date',end,9),
    block('fifth','Fifth eligible study',end,10),
    block('complete','Completed non-upcoming',today,5,{status:'completed'}),
    block('missed','Missed non-upcoming',today,5,{status:'missed'}),
    block('sleep','Sleep non-study',today,5,{blockType:'sleep',countsTowardStudy:true}),
    block('free','Free non-study',today,5,{blockType:'free',countsTowardStudy:true}),
    block('noncounting','Study count switched off',today,5,{countsTowardStudy:false}),
  ],
  desktop:[block('legacy-series-1-'+today,'Saved recurrence override',today,3),
    block('far-legacy','Desktop row outside window',outside,13)],
};
const recurring=(id:number,title:string,start_time:string)=>({
  id,title,start_time,end_time:'08:30',weekdays:'1',valid_from:today,valid_until:today,
  blockType:'study',studyflowSubjectId:subject,
});
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:INITIAL_DASHBOARD_WIDGETS,
  subjects:[{...INITIAL_SUBJECTS[0],id:subject,name:'Fixture Chemistry',code:'CHEM',units:[],chapters:[]}],
  sessions:set[scenario as keyof typeof set]??set.past,
  ...(scenario==='desktop'?{legacyArchive:{recurring_events:[
    recurring(1,'Hidden original recurrence','02:00'),recurring(2,'One normalized recurrence','08:00'),
  ],recurrence_exceptions:[],recurrence_overrides:[],tasks:[]}}:{}),
  tasks:[],goals:[],folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{
    onboarding:'complete',name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false,
  },
};
function Fixture(){
  const app=useApp();
  return <main className="h-screen overflow-auto">
    <output hidden data-testid="fixture-upcoming-state">{JSON.stringify({
      route:app.route, legacy:Boolean(app.legacyCalendar), ids:app.sessions.map(row=>row.id), timer:app.focusTimer,
    })}</output>
    {app.route==='planner'?<PlannerView/>:<DashboardView/>}
  </main>;
}
async function start(){
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  let writes=0;
  const save=workspace.writer.save.bind(workspace.writer);
  workspace.writer.save=async data=>{writes++;return save(data);};
  Object.assign(window,{fixtureDashboardWrites:()=>writes});
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={scenario==='desktop'?undefined:uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Fixture/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
