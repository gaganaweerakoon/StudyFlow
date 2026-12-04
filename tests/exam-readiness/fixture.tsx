import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AnalyticsView } from '../../src/components/views/AnalyticsView';
import { FlashcardsView } from '../../src/components/views/FlashcardsView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { ExamItem, FlashcardDeck, FlashcardItem } from '../../src/types/studyflow';
import '../../src/index.css';

const scenario=new URLSearchParams(location.search).get('scenario');
const ids={chem:'synthetic-chem',math:'synthetic-math',phys:'synthetic-phys',archived:'synthetic-archived'};
const subject=(id:string,name:string,code:string,archived=false)=>({
  ...INITIAL_SUBJECTS[0],id,name,code,archived,units:[],chapters:[],
});
const deck=(id:string,title:string,subjectId:string):FlashcardDeck=>({
  id,title,subjectId,description:'',lastReviewed:'',retentionRate:0,
});
const decks=[
  deck('chem-long','Chemistry long interval',ids.chem),
  deck('chem-short','Chemistry short interval',ids.chem),
  deck('chem-empty','Chemistry empty deck',ids.chem),
  deck('math-long','Maths proofs',ids.math),
  deck('phys-long','Physics vectors',ids.phys),
  deck('no-subject','Unassigned canary',''),
  deck('archived-cards','Archived Biology deck',ids.archived),
  ...(scenario==='ambiguous' ? [
    deck('duplicate-deck','Duplicate Chemistry owner',ids.chem),
    deck('duplicate-deck','Duplicate Maths owner',ids.math),
  ] : []),
];
const card=(id:string, deckId:string, mastery:FlashcardItem['mastery']='mature', intervalDays=12):FlashcardItem=>({
  id,deckId,front:'Question '+id,back:'Synthetic answer '+id,mastery,intervalDays,
  easeFactor:2.2,dueToday:false,lastReviewedAt:'2028-02-25T10:00:00Z',
});
const cards=[
  card('c-long','chem-long'),card('c-short','chem-short','new',.5),card('m-long','math-long'),
  card('p-long','phys-long'),card('none','no-subject'),card('archived','archived-cards'),
  ...(scenario==='ambiguous' ? [card('ambiguous-card','duplicate-deck')] : []),
];
const exam=(id:string,title:string,subjectId:string,date:string):ExamItem=>({
  id,title,subjectId,date,time:'10:00',room:'',weightPercent:100,prepProgress:0,targetGrade:'',
  syllabusTopics:[],mockHistory:[],
});
const exams=scenario==='none'?[]:[
  exam('maths-exam','Maths Paper Exact',ids.math,'2028-03-02'),
  ...(scenario==='far'||scenario==='ambiguous'?[
    exam('chem-earlier-past','Chemistry Past Canary',ids.chem,'2028-02-28'),
    exam('chem-distant','Chemistry June Exact',ids.chem,'2028-06-28'),
    exam('chem-later','Chemistry July Later',ids.chem,'2028-07-20'),
    exam('archived-exam','Archived Exam Canary',ids.archived,'2028-03-01'),
  ]:[]),
];
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[
    subject(ids.chem,'Chemistry','CHEM'), subject(ids.math,'Maths','MATH'),
    subject(ids.phys,'Physics','PHYS'), subject(ids.archived,'Biology','BIO',true),
  ],decks,flashcards:cards,exams,tasks:[],sessions:[],goals:[],notes:[],folders:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{
    name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false,
  },
};
let writes=0;
Object.assign(window,{examReadinessFixtureWrites:()=>writes});
const workspace={initial,writer:{async save(){writes++;}, async flush(){}}};

function Surface(){
  const app=useApp();
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable forecast test routes">
      <button onClick={()=>app.setRoute('analytics')}>Fixture Analytics</button>
      <button onClick={()=>app.setRoute('flashcards')}>Fixture Flashcards</button>
    </nav>
    <div className="h-[calc(100vh-2rem)]">{app.route==='flashcards'?<FlashcardsView/>:<AnalyticsView/>}</div>
  </div>;
}
createRoot(document.getElementById('root')!).render(
  <AppProvider workspace={workspace}>
    <AuthProvider><AssistantProvider browserScope="exam-readiness-fixture"><Surface/></AssistantProvider></AuthProvider>
  </AppProvider>,
);
