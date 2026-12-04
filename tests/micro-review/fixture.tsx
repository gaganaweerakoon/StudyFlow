import { createRoot } from 'react-dom/client';
import { startTransition } from 'react';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { FlashcardsView } from '../../src/components/views/FlashcardsView';
import { PlannerView } from '../../src/components/views/PlannerView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid='flashcard-micro-review-fixture';
const day='2026-12-05';
const subjectId='fixture-physics';
const seed: WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:subjectId,name:'Fixture Physics',units:[],chapters:[]}],
  sessions:[{id:'fixture-adjacent',date:day,dayIndex:5,subjectId,title:'Adjacent baseline ending 20:45',
    startHour:20.5,durationHours:0.25,status:'upcoming',blockType:'study'}],
  decks:['Alpha','Beta'].map(title=>({id:'fixture-deck-'+title,title:'Deck '+title,subjectId,description:'',
    lastReviewed:'',retentionRate:0})),
  flashcards:['Alpha','Beta'].map(title=>({id:'fixture-card-'+title,deckId:'fixture-deck-'+title,front:'Synthetic fact '+title,
    back:'Synthetic answer',easeFactor:2.5,intervalDays:1,dueToday:true,mastery:'learning',nextReviewDate:day})),
  tasks:[],notes:[],goals:[],folders:[],exams:[],focusHistory:[],quizzes:[],challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};

function Surface(){
  const app=useApp();
  const protectedBlock=(startHour:number,durationHours:number,recurring:boolean=false)=>app.addSession({
    title:recurring?'Protected recurring sleep':'Protected late block',date:day,dayIndex:5,subjectId:'',
    startHour,durationHours,status:'upcoming',blockType:'sleep',countsTowardStudy:false,
  },recurring?[5]:[]);
  const earlierTransition = (work: () => void) => {
    startTransition(work);
    // Exercise the actual visible approval in the same JS event, before the
    // already-issued low-priority UI update is guaranteed to have committed.
    const approve = [...document.querySelectorAll('button')].find(btn=>btn.textContent?.includes('Approve Selected'));
    if(!approve)throw Error('Missing actual Flashcards approval button');
    approve.click();
  };
  return <main className="h-screen overflow-auto">
    <nav aria-label="Fixture routes" className="flex flex-wrap gap-2">
      <button onClick={()=>app.setRoute('flashcards')}>Fixture Flashcards</button>
      <button onClick={()=>app.setRoute('planner')}>Fixture Planner</button>
      <button onClick={()=>protectedBlock(21,0.5)}>Add protected overlap</button>
      <button onClick={()=>protectedBlock(20.5,0.75,true)}>Add protected recurring overlap</button>
      <button onClick={()=>app.updateDeckLinks('fixture-deck-Alpha','',undefined)}>Move reviewed deck</button>
      <button onClick={()=>earlierTransition(()=>protectedBlock(21,0.5))}>Earlier protected one-off then Approve</button>
      <button onClick={()=>earlierTransition(()=>protectedBlock(20.5,0.75,true))}>Earlier recurrence then Approve</button>
      <button onClick={()=>earlierTransition(()=>app.updateDeckLinks('fixture-deck-Alpha','',undefined))}>Earlier deck move then Approve</button>
    </nav>
    <output hidden data-testid="micro-review-state">{JSON.stringify({sessions:app.sessions,decks:app.decks,toasts:app.toasts})}</output>
    {app.route==='planner'?<PlannerView />:<FlashcardsView />}
  </main>;
}

async function start(){
  let workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(seed);
    workspace.close();
    workspace=await openBrowserWorkspace(uid);
  }
  const save=workspace.writer.save.bind(workspace.writer);
  let offeredReviewBatches=0;
  Object.assign(window,{fixtureOfferedReviewBatches:()=>offeredReviewBatches});
  workspace.writer.save=async data=>{
    const includesMicroReview=data.sessions.some(row=>row.title.startsWith('Micro-Review:'));
    if(includesMicroReview)offeredReviewBatches++;
    if(sessionStorage.getItem('fixture-reject-micro')==='true'&&includesMicroReview){
      throw Error('Synthetic workspace writer rejected this change.');
    }
    return save(data);
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface /></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
