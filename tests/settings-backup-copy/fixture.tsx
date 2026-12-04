import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { SettingsView } from '../../src/components/views/SettingsView';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { snapshotWriter, type StoredSnapshot } from '../../src/desktop/storage';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import '../../src/index.css';

const desktop = new URLSearchParams(location.search).has('desktop');
const uid = 'settings-backup-copy-fixture';
const desktopKey = 'settings-backup-copy-desktop-fixture';
const date = '2028-02-29';
const subjectId = 'fixture-backup-subject';
const seed: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:subjectId,name:'Settings fixture Physics',units:[],chapters:[]}],
  tasks:[{id:'settings-fixture-task',title:'Synthetic study record',status:'todo',priority:'medium',estimatedMinutes:20,
    subjectId,dueDate:date,dueLabel:date,subtasks:[],description:''}],
  sessions:[],notes:[],goals:[],folders:[],decks:[],flashcards:[],
  exams:[],quizzes:[],focusHistory:[],challenges:[],notifications:[],xpPoints:0,
  preferences:{
    name:'Fixture learner',email:'',major:'SYNTHETIC_LOCAL_SETTINGS_CANARY',onboarding:'complete',
    pomodoroFocusMin:25,pomodoroBreakMin:5,breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',
    desktopNotifications:false,examReminders:false,weeklyDigest:false,reducedMotion:true,
    highContrastText:false,showFocusStreak:false,localBackupAuto:!desktop,
    pipMemory:{feedback:'SYNTHETIC_LOCAL_MEMORY_CANARY'},
  },
};

function FixtureSettings(){
  const app = useApp();
  return <div className="h-screen overflow-auto">
    <output hidden data-testid="settings-fixture-preferences">{JSON.stringify(app.preferences)}</output>
    <SettingsView />
  </div>;
}

async function mount(){
  const root = createRoot(document.getElementById('root')!);
  if(desktop){
    const read=():StoredSnapshot<WorkspaceSnapshot>=>JSON.parse(localStorage.getItem(desktopKey)!);
    if(!localStorage.getItem(desktopKey))localStorage.setItem(desktopKey,JSON.stringify({revision:1,data:seed}));
    const initial=read();
    const writer=snapshotWriter<WorkspaceSnapshot>('workspace',initial.revision,{
      async load(){return read();},
      async save(_document,revision,data){
        if(read().revision!==revision)throw Error('Synthetic desktop revision conflict');
        localStorage.setItem(desktopKey,JSON.stringify({revision:revision+1,data}));
        return revision+1;
      },
    });
    root.render(<AppProvider workspace={{initial:initial.data,writer}}>
      <AuthProvider><AssistantProvider browserScope={uid}><FixtureSettings /></AssistantProvider></AuthProvider>
    </AppProvider>);
  } else {
    let workspace=await openBrowserWorkspace(uid);
    if(!workspace.initial){
      await workspace.writer.save(seed);
      workspace.close();
      workspace=await openBrowserWorkspace(uid);
    }
    root.render(<AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><FixtureSettings /></AssistantProvider></AuthProvider>
    </AppProvider>);
  }
}
void mount().catch(error=>{document.body.textContent=String(error);});
