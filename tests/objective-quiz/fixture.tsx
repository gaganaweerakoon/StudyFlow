import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { PracticeTestsView } from '../../src/components/views/PracticeTestsView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { QuizQuestion } from '../../src/types/studyflow';
import '../../src/index.css';

const uid = 'synthetic-objective-quiz';
const legacy: QuizQuestion = { id:'qa-legacy-question', type:'mcq', topic:'Elements',
  prompt:'Legacy cobalt question', options:['Co','CO'], correctAnswer:'Co', explanation:'Cobalt is Co.' };
const initial = {
  theme:'light', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[{ ...INITIAL_SUBJECTS[0], id:'qa-chem', name:'Chemistry', code:'CHEM',color:'#2599eb',units:[],chapters:[] }],
  tasks:[],notes:[],goals:[],folders:[],decks:[],flashcards:[],exams:[],sessions:[],
  focusHistory:[],challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
  quizzes:[{id:'qa-legacy-quiz', title:'Legacy objective history', subjectId:'qa-chem',
    durationMinutes:5, difficulty:'Standard', questions:[legacy], lastScore:100,
    attempts:[{id:'qa-legacy-attempt',at:'2026-11-30T06:00:00Z',score:100,
      review:{questions:[legacy],answers:{[legacy.id]:'CO'},marks:{}}}],
  }],
} satisfies WorkspaceSnapshot;

function Fixture(){
  const app = useApp();
  return <main className="h-screen flex flex-col">
    <nav aria-label="Disposable objective quiz controls">
      <button type="button" onClick={()=>app.setRoute('assistant')}>Fixture Pip</button>
      <button type="button" onClick={()=>app.setRoute('practice')}>Fixture Practice Tests</button>
    </nav>
    <output hidden data-testid="quiz-state">{JSON.stringify(app.quizzes)}</output>
    <section className="min-h-0 grow overflow-auto">
      {app.route==='assistant' ? <AssistantChat /> : app.route==='practice' ? <PracticeTestsView /> : null}
    </section>
  </main>;
}

async function start(){
  const workspace = await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Fixture /></AssistantProvider></AuthProvider>
    </AppProvider>
  );
}
void start().catch(error=>{ document.body.textContent=String(error); });
