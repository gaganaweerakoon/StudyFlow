import { createRoot } from 'react-dom/client';
import { useEffect } from 'react';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AppProvider, useApp, type FocusTimerState, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { SettingsView } from '../../src/components/views/SettingsView';
import { snapshotWriter, type SnapshotDocument, type StoredSnapshot } from '../../src/desktop/storage';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const phase = new URLSearchParams(location.search).get('phase') ?? 'idle';
const run = 'clock';
const day = '2028-02-29';
const stamp = Date.parse(day + 'T10:00:00.000Z');
const key = 'focus-reset-fixture.workspace.' + phase;
const receiptsKey = key + '.attempts';
const navKey = key + '.nav';
const noteId = 'fixture-study-note';
const taskId = 'fixture-unrelated-task';
const subjectId = 'fixture-subject';
const phoneRecordId = 'phone-33333333-3333-4333-8333-333333333333';
const completedPhoneRecord = {
  id:phoneRecordId,subjectId,subjectName:'Fixture Physics',title:'Offline phone canary',
  startedAt:stamp-300_000,endedAt:stamp-180_000,elapsedSeconds:120,
  totalSeconds:1500,remainingSeconds:1380,state:'completed' as const,
};
const initialIdle: FocusTimerState = {
  mode:'Custom', phase:'focus', running:false, secondsLeft:1500, totalSeconds:1500,
  elapsedSeconds:0, subjectId, taskTitle:'Original synthetic Focus', calendarSessionId:run,
  cycleCount:0, miniVisible:false, completionModalOpen:false, lastCompletedMinutes:25,
};
const timer: FocusTimerState = phase === 'running'
  ? { ...initialIdle, running:true, startedAtMs:stamp-60_000, elapsedSeconds:60, secondsLeft:1440 }
  : phase === 'rated-break'
    ? { ...initialIdle, phase:'break', cycleCount:1, totalSeconds:300, secondsLeft:300, breakDurationMin:5 }
    : initialIdle;
const seed: WorkspaceSnapshot = {
  theme:'light', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:subjectId,name:'Fixture Physics',units:[],chapters:[]}],
  tasks:[{id:taskId,title:'Unrelated fixture task',status:'todo',priority:'medium',estimatedMinutes:30,
    subjectId,dueDate:day,dueLabel:day,subtasks:[],description:''}],
  sessions:[{id:run,date:day,dayIndex:1,subjectId,title:'Original synthetic Focus',
    startHour:9.5,durationHours:1,status:'upcoming',blockType:'study'}],
  notes:[{id:noteId,title:'Fixture study note',subjectId,updatedAt:day,content:'synthetic note canary',
    folderId:'notes',pinned:false,tags:[],linkedResources:[],attachments:[],pdfHighlights:[]}],
  goals:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],
  focusHistory:[{id:'earlier-rated-session',subjectId,taskTitle:'Earlier rated session',
    durationMinutes:20,completedAt:day,mode:'Custom',qualityRating:4}],
  focusClock:{at:stamp,timer},challenges:[],notifications:[],xpPoints:0,
  preferences:{
    name:'Fixture learner',email:'',major:'Synthetic preference canary',onboarding:'complete',
    pomodoroFocusMin:25,pomodoroBreakMin:5,breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',
    desktopNotifications:false,examReminders:false,weeklyDigest:false,reducedMotion:true,
    highContrastText:false,showFocusStreak:false,localBackupAuto:false,
  },
};
const nested={...seed, notes:[{...seed.notes[0],title:'Pre-import study canary'}]};

function read(): StoredSnapshot<WorkspaceSnapshot> {
  return JSON.parse(localStorage.getItem(key)!);
}
if (!localStorage.getItem(key)) {
  localStorage.setItem(key,JSON.stringify({revision:1,data:{...seed, previousWorkspace:nested}}));
  localStorage.setItem(receiptsKey,'[]');
}
sessionStorage.setItem(navKey,String(Number(sessionStorage.getItem(navKey)??0)+1));
let armed: 'ordinary'|'destructive'|undefined;
let held: { kind: 'ordinary'|'destructive'; release: (accepted?: boolean) => void } | undefined;
const initial=read();
const writer=snapshotWriter<WorkspaceSnapshot>('workspace',initial.revision,{
  async load(document) {
    if(document!=='workspace')throw Error('Fixture uses only workspace document');
    return read();
  },
  async save(document:SnapshotDocument,revision,data) {
    if(document!=='workspace')throw Error('Fixture uses only workspace document');
    const kind=data.notes.some(note=>note.id===noteId) ? 'ordinary' : 'destructive';
    const attempts=JSON.parse(localStorage.getItem(receiptsKey)!);
    attempts.push({kind,revision,running:data.focusClock?.timer.running??false});
    localStorage.setItem(receiptsKey,JSON.stringify(attempts));
    if(armed===kind){
      armed=undefined;
      const accepted=await new Promise<boolean>(resolve=>{held={kind,release:(allow=true)=>resolve(allow)};});
      held=undefined;
      if(!accepted) throw Error('Synthetic write rejected before commit');
    }
    if(read().revision!==revision)throw Error('Synthetic exact workspace revision conflict');
    localStorage.setItem(key,JSON.stringify({revision:revision+1,data}));
    return revision+1;
  },
});

Object.assign(window,{fixtureFocusReset:{
  read, attempts:()=>JSON.parse(localStorage.getItem(receiptsKey)!),
  nav:()=>Number(sessionStorage.getItem(navKey)), held:()=>held?.kind,
  hold:(kind:'ordinary'|'destructive')=>{armed=kind;},
  release:(accepted=true)=>held?.release(accepted),
}});

function Surface(){
  const app=useApp();
  useEffect(()=>{
    const start=()=>app.toggleFocusRunning();
    const edit=()=>{app.updatePreferences({major:'Legitimate queued ordinary edit'});};
    const phoneReplay=()=>app.applyPhoneFocusAction({action:'offline_sync',record:completedPhoneRecord});
    const phoneStart=()=>app.applyPhoneFocusAction({action:'start',sessionId:run});
    const staleRating=()=>app.submitFocusCompletion(5);
    const staleBreak=()=>{app.takeFocusBreak(5);app.endFocusBreak();};
    window.addEventListener('fixture-phone-record',phoneReplay);
    window.addEventListener('fixture-phone-start',phoneStart);
    window.addEventListener('fixture-stale-rating',staleRating);
    window.addEventListener('fixture-stale-break',staleBreak);
    window.addEventListener('fixture-focus-start',start);
    window.addEventListener('fixture-ordinary-edit',edit);
    return ()=>{
      window.removeEventListener('fixture-focus-start',start);
      window.removeEventListener('fixture-ordinary-edit',edit);
      window.removeEventListener('fixture-phone-record',phoneReplay);
      window.removeEventListener('fixture-phone-start',phoneStart);
      window.removeEventListener('fixture-stale-rating',staleRating);
      window.removeEventListener('fixture-stale-break',staleBreak);
    };
  },[app.toggleFocusRunning,app.updatePreferences,app.applyPhoneFocusAction,app.submitFocusCompletion,app.takeFocusBreak,app.endFocusBreak]);
  return <div className="h-screen overflow-auto">
    <div aria-label="Disposable fixture controls">
      <button type="button" onClick={app.toggleFocusRunning}>Fixture toggle Focus</button>
    </div>
    <output hidden data-testid="focus-reset-state">{JSON.stringify({
      settingsResetAvailable:Boolean(app.wipeData),
      timer:app.focusTimer,focusHistory:app.focusHistory,notes:app.notes,tasks:app.tasks,toasts:app.toasts,
      offlineFocusReceipts:app.preferences.offlineFocusReceipts??{},xpPoints:app.xpPoints,
    })}</output>
    <div className="h-[calc(100vh-2rem)]"><SettingsView /></div>
  </div>;
}
createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={{initial:initial.data,writer}}>
    <AuthProvider><AssistantProvider browserScope="focus-reset-fixture"><Surface /></AssistantProvider></AuthProvider>
  </AppProvider>
);
