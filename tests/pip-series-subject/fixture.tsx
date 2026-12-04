import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { PlannerView } from '../../src/components/views/PlannerView';
import { isSitesBuild } from '../../src/siteMode';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid='synthetic-pip-recurring-subject';
const current='2028-02-29';
const ids={physics:'qa-series-physics', maths:'qa-series-maths', other:'qa-series-other'};
const seriesTitle='Synthetic weekly revision';
const series = {
  id:12,title:seriesTitle,studyflowSubjectId:ids.physics,subject_id:null,blockType:'study',
  countsTowardStudy:true,weekdays:'1,4', valid_from:'2028-02-22',start_time:'09:00',end_time:'10:00',
};
const initial: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:Object.entries(ids).map(([name,id])=>({
    ...INITIAL_SUBJECTS[0],id,name:name[0].toUpperCase()+name.slice(1),code:name.toUpperCase(),units:[],chapters:[],
  })),
  sessions:[{id:'legacy-series-12-2028-03-03',date:'2028-03-03',dayIndex:4,recurring:true,
    title:'Saved individual adjustment',subjectId:ids.physics,startHour:14,durationHours:1.5,status:'upcoming',blockType:'study'}],
  legacyArchive:{
    recurring_events:[series,{...series,id:18,studyflowSubjectId:ids.other,start_time:'11:00',end_time:'12:00'}],
    recurrence_exceptions:[{series_id:12,date:'2028-03-07'}],
    recurrence_overrides:[{series_id:12,occurrence_date:'2028-03-10',scheduled_date:'2028-03-11',start_time:'17:00',end_time:'18:30'}],
  },
  tasks:[],notes:[],folders:[],goals:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
};

function Surface() {
  const app=useApp();
  const assistant=useAssistant();
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable recurring series controls">
      <button onClick={()=>app.setRoute('assistant')}>Fixture Pip</button>
      <button onClick={()=>assistant.setIncludeContext(!assistant.includeContext)}>Toggle series Workspace</button>
      {isSitesBuild && <button onClick={()=>void assistant.setKey('gemini','synthetic-disposable-test-value')}>
        Configure synthetic transport
      </button>}
      <button onClick={()=>app.openCalendarEvent('legacy-series-12-'+current,current)}>Inspect target in Planner</button>
      <button onClick={()=>app.updateSubject(ids.maths,{archived:true})}>Archive target subject</button>
    </nav>
    <output hidden data-testid="series-state">{JSON.stringify({
      route:app.route,sessions:app.sessions,subjects:app.subjects,rows:app.recurringSeries,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route==='planner'?<PlannerView />:<AssistantChat />}</div>
  </div>;
}

async function start() {
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial) {
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  const save=workspace.writer.save.bind(workspace.writer);
  workspace.writer.save=async snapshot=>{
    if (snapshot.legacyArchive?.recurring_events.some(row=>row.id===12 && row.studyflowSubjectId===ids.maths)) {
      const fault=sessionStorage.getItem('qa-series-writer-fault');
      if(fault==='throw') throw new Error('Synthetic recurring-series save failure');
      if(fault==='no-write') return; // Test that a fulfilled call isn't durable proof.
      if(fault==='hold') {
        const gate=new Promise<void>(resolve=>document.addEventListener('qa-release-series-writer',()=>resolve(),{once:true}));
        sessionStorage.setItem('qa-series-writer-held','yes');
        await gate;
      }
    }
    return save(snapshot);
  };
  const inspect=workspace.writer.inspectSavedRecurringWorkspace;
  if(inspect) workspace.writer.inspectSavedRecurringWorkspace=async()=>{
    if(sessionStorage.getItem('qa-series-writer-fault')==='read-fail')
      throw new Error('Synthetic durable read failure');
    return inspect();
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(e=>{document.body.textContent=String(e);});
