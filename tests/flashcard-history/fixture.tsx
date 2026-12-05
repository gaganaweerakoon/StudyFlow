import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { FlashcardsView } from '../../src/components/views/FlashcardsView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { FlashcardItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-flashcard-history';
const mode=new URLSearchParams(location.search).get('mode');
const row=(id:string,deckId='fixture-deck'):FlashcardItem=>({id,deckId,front:'Prompt '+id,back:'Answer '+id,
  intervalDays:1,easeFactor:2.5,mastery:'new',dueToday:true});
const initial={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:'fixture-chemistry',name:'Synthetic Chemistry',code:'CHEM',units:[],chapters:[]}],
  tasks:[],notes:[],goals:[],folders:[],exams:[],sessions:[],focusHistory:[],quizzes:[],
  challenges:[],notifications:[],xpPoints:3,cardReviews:{'2028-02-21':2},
  decks:[
    {id:'fixture-deck',title:'Exact deck',description:'Synthetic study deck',subjectId:'fixture-chemistry',lastReviewed:'',retentionRate:0},
    {id:'other-deck',title:'Decoy deck',description:'Synthetic unrelated deck',subjectId:'fixture-chemistry',lastReviewed:'',retentionRate:0},
  ],
  flashcards:[row('a'),row('b'),row('c'),row('d'),row(mode==='duplicate'?'a':'unrelated','other-deck')],
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
} satisfies WorkspaceSnapshot;

function Surface(){
  const app = useApp();
  return <main className="min-h-screen overflow-auto">
    <button type="button" onClick={()=>{
      startTransition(()=>app.deleteFlashcard('a'));
      const grade=[...document.querySelectorAll('button')].find(el=>el.textContent?.startsWith('Good'));
      grade?.click();
    }}>Fixture queue exact card removal then old rating</button>
    <button type="button" onClick={()=>{
      const review = app.reviewFlashcard as unknown as (card: FlashcardItem, rating: string, epoch: number | undefined) => unknown;
      review(app.flashcards[0],'untrusted-grade',app.getTaskWorkspaceEpoch());
    }}>Fixture malformed grade</button>
    <output data-testid="flashcard-history-state" hidden>{JSON.stringify({cards:app.flashcards,counts:app.cardReviews,toasts:app.toasts})}</output>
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
  const offered: unknown[]=[];
  const save=workspace.writer.save.bind(workspace.writer);
  workspace.writer.save=async snapshot=>{
    offered.push({cards:snapshot.flashcards.map(card=>[card.id,card.reviewCount??0]),counts:snapshot.cardReviews});
    return save(snapshot);
  };
  Object.assign(window,{fixtureFlashcardOffers:()=>offered.slice()});
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} demo={mode==='demo'} browserUserId={mode==='desktop'?undefined:uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{ document.body.textContent=String(error); });
