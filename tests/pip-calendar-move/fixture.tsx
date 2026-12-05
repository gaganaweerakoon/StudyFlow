import { startTransition, useRef, useState } from "react";
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { PlannerView } from '../../src/components/views/PlannerView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-pip-calendar-move';
const date = '2028-02-29';
const initial: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:'physics',name:'Physics',code:'PHY',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'chemistry',name:'Chemistry',code:'CHEM',units:[],chapters:[]}],
  sessions:[{id:'old-session',title:'Synthetic revision session',date,dayIndex:1,subjectId:'chemistry',
    startHour:9,durationHours:1,status:'upcoming',blockType:'study',countsTowardStudy:false,location:'Original room',notes:'Keep this note'},
    {id:'other-session',title:'Synthetic revision session',date,dayIndex:1,subjectId:'physics',
    startHour:9,durationHours:1,status:'upcoming',blockType:'study'}],
  tasks:[],notes:[],folders:[],goals:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};
function Surface() {
  const app=useApp();
  const assistant=useAssistant();
  const [fenced,setFenced]=useState(false);
  const releaseFence=useRef<(() => void) | undefined>(undefined);
  return <div className="h-screen overflow-auto">
    <button style={{position:'fixed',right:0,top:48,zIndex:20000,width:200,height:34,padding:4}} onClick={()=>{
      if (releaseFence.current) { releaseFence.current(); return; }
      void app.withGoogleWorkspaceSnapshot(async ()=>{
        await new Promise<void>(resolve=>{releaseFence.current=resolve;setFenced(true);});
      }).finally(()=>{releaseFence.current=undefined;setFenced(false);});
    }}>{fenced?'Release fixture save fence':'Hold fixture save fence'}</button>
    <nav style={{position:"absolute",top:0,left:0,zIndex:10000,display:"flex",gap:12}} aria-label="Synthetic calendar controls">
      <button onClick={()=>app.setRoute("assistant")}>Fixture Pip</button>
      <button onClick={()=>void assistant.setKey('gemini','synthetic-disposable-test-value')}>Configure synthetic transport</button>
      <button onClick={()=>assistant.setIncludeContext(!assistant.includeContext)}>Toggle calendar context</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>app.updateSession('old-session',{date:'2028-03-01',dayIndex:2,startHour:14})}>Move reviewed session</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>{
        startTransition(()=>app.updateSession('old-session',{date:'2028-03-01',dayIndex:2,startHour:14}));
        Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Confirm & Apply')?.click();
      }}>Queue move and confirm</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>app.applyPhoneFocusAction({action:'start',sessionId:'old-session'})}>Start fixture focus</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>{
        startTransition(()=>app.applyPhoneFocusAction({action:'start',sessionId:'old-session'}));
        Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Confirm & Apply')?.click();
      }}>Queue focus and confirm</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>{
        startTransition(()=>app.updateSubject('chemistry',{archived:true}));
        Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Confirm & Apply')?.click();
      }}>Queue archive and confirm</button>
      <button style={{width:180,height:32,padding:4}} onClick={()=>{
        startTransition(()=>app.toggleArchiveSubject('chemistry'));
        Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()==='Confirm & Apply')?.click();
      }}>Queue toggle and confirm</button>
    </nav>
    <output hidden data-testid="subject-state">{JSON.stringify(app.subjects.map(s=>[s.id,Boolean(s.archived)]))}</output>
    <output hidden data-testid="focus-state">{JSON.stringify(app.focusTimer)}</output>
    <output hidden data-testid="calendar-state">{JSON.stringify(app.sessions)}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route==='planner'?<PlannerView />:<AssistantChat />}</div>
  </div>;
}
async function start() {
  const workspace=await openBrowserWorkspace(uid);
  if (!workspace.initial) {
    const duplicate=new URLSearchParams(location.search).get('fixtureSave')==='duplicate';
    const focus=new URLSearchParams(location.search).get('fixtureSave')==='focus';
    await workspace.writer.save(duplicate
      ? {...initial,sessions:[...initial.sessions,{...initial.sessions[0],id:'same-subject-twin'}]}
      : focus ? {...initial,sessions:[{...initial.sessions[0],countsTowardStudy:true},initial.sessions[1]]} : initial);
    workspace.close();
    location.reload();
    return;
  }
  const durable = new URLSearchParams(location.search).get('fixtureSave') === 'discard'
    ? {...workspace,writer:{...workspace.writer,save:(snapshot: WorkspaceSnapshot)=>
      snapshot.sessions.some(row=>row.id==='old-session'&&row.startHour===14) ? Promise.resolve() : workspace.writer.save(snapshot)}}
    : workspace;
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={durable} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(e=>{document.body.textContent=String(e);});
