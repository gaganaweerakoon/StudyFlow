// Real Pip/composer/AppProvider and Planner with disposable account IndexedDB.
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { PlannerView } from '../../src/components/views/PlannerView';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { StudySession } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-pip-explicit-agenda';
const day='2028-06-05',next='2028-06-06',today='2028-02-29';
const calendarId=(number:number)=>'legacy-series-'+number+'-'+day;
const series=(id:number,title:string,start_time:string,studyflowSubjectId='chem')=>({
  id,title,weekdays:'0',valid_from:'2028-01-01',valid_until:'2028-12-31',start_time,end_time:'13:00',
  studyflowSubjectId,blockType:'study',
});
const event=(id:string,title:string,startHour:number,date=day,subjectId='chem'):StudySession=>({
  id,title,startHour,durationHours:.5,date,dayIndex:date===day?0:1,subjectId,status:'upcoming',blockType:'study',
});
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:'chem',name:'Chemistry',code:'CHEM',units:[{id:'redox',title:'Redox'}],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'physics',name:'Physics',code:'PHY',units:[],chapters:[]},
  ],
  legacyArchive:{
    recurring_events:[
      series(1,'Recurring June chemistry','09:00'),
      series(2,'Original overridden row','08:00'),
      series(3,'Original moved row','08:30'),
      series(4,'Deleted captured row','07:00'),
      series(5,'Cancelled captured row','07:30'),
      series(6,'Physics outside subject','08:00','physics'),
      series(7,'Archive same-day override','08:45'),
      series(8,'Archive other date move','09:30'),
    ],
    recurrence_exceptions:[{series_id:5,date:day}],
    recurrence_overrides:[
      {series_id:7,occurrence_date:day,scheduled_date:day,start_time:'12:00',end_time:'12:30'},
      {series_id:8,occurrence_date:day,scheduled_date:next,start_time:'12:30',end_time:'13:00'},
    ],
    tasks:[],
  },
  removedOccurrences:[calendarId(4)],
  sessions:[
    event(calendarId(2),'Persisted same-day override',10),
    event(calendarId(3),'Moved persisted override',8.5,next),
    event('plain-june','Plain June one-off',11),
    event('today-one-off','Current Tuesday chemistry',11,today),
    event('other-subject-june','Other subject June one-off',8,day,'physics'),
  ],
  tasks:[
    {id:'june-deadline',title:'June chemistry deadline',subjectId:'chem',status:'todo',priority:'medium',
      dueDate:day,dueLabel:day,description:'',estimatedMinutes:40,subtasks:[]},
    {id:'june-physics-deadline',title:'Other subject due',subjectId:'physics',status:'todo',priority:'medium',
      dueDate:day,dueLabel:day,description:'',estimatedMinutes:40,subtasks:[]},
  ],
  notes:[],goals:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],xpPoints:0,challenges:[],notifications:[],
  preferences:{name:'Fixture learner',email:'',major:'',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,weeklyDigest:false,
    highContrastText:false,showFocusStreak:false,localBackupAuto:false,reducedMotion:true},
};

function Surface(){
  const app=useApp();
  return <main className="h-screen overflow-auto">
    <nav aria-label="Fixture navigation" className="flex flex-wrap gap-2">
      <button onClick={()=>app.setRoute('assistant')}>Fixture back to Pip</button>
      <button onClick={()=>app.updateSession('plain-june',{date:next,dayIndex:1})}>Fixture move plain June row</button>
      <button onClick={()=>app.updateSession(calendarId(2),{title:'Renamed June override'})}>Fixture rename same-day override</button>
      <button onClick={()=>app.deleteSession(calendarId(7))}>Fixture delete virtual June row</button>
    </nav>
    <output data-testid="agenda-date-state" hidden>{JSON.stringify({
      route:app.route, projected:app.sessions.map(row=>[row.id,row.date]), toasts:app.toasts,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route==='planner'?<PlannerView />:<AssistantChat />}</div>
  </main>;
}

async function start(){
  let workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    workspace=await openBrowserWorkspace(uid);
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
