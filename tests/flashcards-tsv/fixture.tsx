import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { FlashcardsView } from '../../src/components/views/FlashcardsView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid = 'synthetic-flashcards-tsv';
const review = { intervalDays:6, easeFactor:2.7, dueToday:false, mastery:'mature' as const,
  lastReviewedAt:'2028-03-02T07:00:00Z', nextReviewDate:'2028-03-08', reviewCount:4, lapses:1 };
const initial = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:'fixture-chemistry',name:'Synthetic Chemistry',code:'CHEM',units:[],chapters:[]}],
  tasks:[],notes:[],goals:[],folders:[],exams:[],sessions:[],focusHistory:[],quizzes:[],
  challenges:[],notifications:[],xpPoints:0,
  decks:[{id:'fixture-source',title:'Synthetic source deck',description:'Existing deck',subjectId:'fixture-chemistry',
    lastReviewed:'Mar 2',retentionRate:83}],
  flashcards:[
    {id:'fixture-hash',deckId:'fixture-source',front:'# Oxidation',back:'  ඔක්සිකරණය\nඉලෙක්ට්‍රෝන\tහුවමාරුව  ',
      hint:'  "redox"\r\nපියවර\t1  ',...review},
    {id:'fixture-quote',deckId:'fixture-source',front:'Which is "Co" and which is "CO"?',
      back:'Co\tකෝබෝල්ට්\r\nCO\tකාබන් මොනොක්සයිඩ්',hint:'',...review},
    {id:'fixture-repeated-front',deckId:'fixture-source',front:'# Oxidation',back:'A different back on the same front',...review},
    {id:'fixture-literal-header',deckId:'fixture-source',front:'Front',back:'Back',...review},
  ],
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
} satisfies WorkspaceSnapshot;

function Surface(){
  const app = useApp();
  return <main className="min-h-screen overflow-auto">
    <output data-testid="flashcards-tsv-state" hidden>{JSON.stringify({decks:app.decks,cards:app.flashcards})}</output>
    <FlashcardsView />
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
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{ document.body.textContent=String(error); });
