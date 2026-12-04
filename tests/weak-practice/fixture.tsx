import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { FloatingAssistant } from '../../src/assistant/FloatingAssistant';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { PracticeTestsView } from '../../src/components/views/PracticeTestsView';
import { DashboardAiOverviewCard } from '../../src/components/dashboard/DashboardAiOverviewCard';
import { computeWorkspaceDiagnostics } from '../../src/assistant/workspaceDiagnostics';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { PracticeQuiz, QuizQuestion } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-weak-practice';
const hour='2028-03-01T10:00:00.000Z';
const chem='fixture-chem',physics='fixture-physics';
const objective=(id:string,topic:string,prompt:string,first:string,second:string):QuizQuestion=>({
  id,topic,prompt,options:[first,second],correctAnswer:first,type:'mcq',explanation:'Synthetic explanation '+id,
});
const multi:QuizQuestion={
  id:'matter',topic:'Atomic symbols',prompt:'Select symbols from the sample.',type:'multi',
  options:['Cu','Fe','synthetic-invalid-choice'],correctAnswer:'Cu\nFe',explanation:'Only two choices are symbols.',
};
const floatingAttempt=new URLSearchParams(location.search).get('floating-attempt');
const short:QuizQuestion={id:'matter',topic:'Atomic symbols',type:'short',prompt:'Name the sample symbol.',
  correctAnswer:'Fe',rubric:'One mark for Fe.',explanation:'Fe is the example.'};
const q=[objective('cobalt','Chemical notation','Pick cobalt.','Co','PRIVATE_CHEM_SELECTED'),
  floatingAttempt==='grading'?short:multi];
const phyQ=objective('physics-q','PRIVATE_PHYSICS_WEAK','PRIVATE_PHYSICS_QUESTION','PRIVATE_PHYSICS_KEY','PRIVATE_PHYSICS_SELECTED');
const make=(id:string,title:string,subjectId:string,questions:QuizQuestion[], syllabusLinks?:PracticeQuiz['syllabusLinks']):PracticeQuiz=>({
  id,title,subjectId,questions,difficulty:'Standard',durationMinutes:10,syllabusLinks,
});
const storedQuizLinks={
  chapterIds:['chem-notation','PRIVATE_QUARANTINED_CHAPTER'],
  unitIds:['PRIVATE_QUARANTINED_UNIT'],
  answers:{extra:'PRIVATE_NESTED_QUIZ'},
};
const rootQuiz=make('chem-target','Synthetic Chemistry assessment',chem,q,storedQuizLinks);
const alternate=make('chem-other','Chemistry OTHER_CHAPTER canary',chem,
  [objective('other','OTHER_CHAPTER_TOPIC','Other chemistry question','original','decoy')],{chapterIds:['chem-organic']});
const unlinked=make('chem-unlinked','Chemistry UNLINKED canary',chem,
  [objective('unlinked','UNLINKED_TOPIC','Unlinked chemistry question','original','decoy')]);
const phy:PracticeQuiz={...make('physics-canary','PRIVATE_PHYSICS_QUIZ',physics,[phyQ]),lastScore:0,attempts:[{
  id:'physics-attempt',at:hour,score:0,
  review:{questions:[phyQ],answers:{'physics-q':'PRIVATE_PHYSICS_SELECTED'},
    marks:{'physics-q':{correct:false,feedback:'PRIVATE_PHYSICS_MARK'}}},
}]};
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:chem,name:'Chemistry',code:'CHEM',units:[{id:'chem-physical',title:'Physical'},
      {id:'chem-organic-unit',title:'Organic'}],
     chapters:[{id:'chem-notation',unitId:'chem-physical',title:'Notation',topics:[]},
       {id:'chem-organic',unitId:'chem-organic-unit',title:'Bonds',topics:[]}]},
    {...INITIAL_SUBJECTS[0],id:physics,name:'Physics',code:'PHYS',units:[],chapters:[]},
  ],
  quizzes:[rootQuiz,phy,alternate,unlinked],
  tasks:[],notes:[],goals:[],folders:[],decks:[],flashcards:[],exams:[],sessions:[],
  focusHistory:[],challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
};
function Fixture(){
  const app=useApp(), assistant=useAssistant();
  const diag=computeWorkspaceDiagnostics(app,'2028-03-01',9);
  return <main className="h-screen flex flex-col">
    <nav aria-label="Disposable weak practice controls">
      <button onClick={()=>app.setRoute('assistant')}>Fixture Pip</button>
      <button onClick={()=>app.setRoute('practice')}>Fixture Practice Tests</button>
      <button onClick={()=>{app.setRoute('practice');app.setStudyResourceToOpen({route:'practice',id:'chem-target'});}}>
        Fixture Open Exact Chemistry Test
      </button>
      <button onClick={()=>app.setRoute('dashboard')}>Fixture Dashboard</button>
      <button onClick={()=>assistant.newChat()}>Fixture New Chat</button>
      <button onClick={()=>{
        const saved=assistant.conversations.find(chat=>chat.messages.some(message=>message.role==='user' &&
          message.text.includes('selected practice test')));
        if(saved) assistant.switchChat(saved.id);
      }}>Fixture Resume Saved Coaching</button>
      <button onClick={()=>assistant.setIncludeContext(!assistant.includeContext)}>Fixture Toggle Workspace</button>
    </nav>
    <output hidden data-testid="practice-local">{JSON.stringify({
      weak:diag.weakQuizTopics,recent:diag.recentQuizzes, quizzes:app.quizzes,
    })}</output>
    <section className="min-h-0 grow overflow-auto">
      {app.route==='assistant'?<AssistantChat/>:app.route==='practice'?<PracticeTestsView/>:
        app.route==='dashboard'?<DashboardAiOverviewCard/>:null}
    </section>
    {floatingAttempt && <>
      <output hidden data-testid="practice-link-state">{JSON.stringify({ route:app.route, queued:app.studyResourceToOpen })}</output>
      <FloatingAssistant />
      <QuickModals />
    </>}
  </main>;
}
async function start(){
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){await workspace.writer.save(initial);workspace.close();location.reload();return;}
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Fixture/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
