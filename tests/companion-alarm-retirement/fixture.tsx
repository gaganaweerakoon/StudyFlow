// Actual desktop Planner and watched calendar publisher, with a disposable
// synthetic revision/CAS data source. Native IPC is supplied by acceptance.cjs.
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { PlannerView } from '../../src/components/views/PlannerView';
import { PublishCompanionCalendar } from '../../src/companion/DesktopPairing';
import { snapshotWriter, type StoredSnapshot } from '../../src/desktop/storage';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { StudySession } from '../../src/types/studyflow';
import '../../src/index.css';

const store='synthetic-companion-alarm-workspace';
const day='2028-02-29';
const lesson=new URLSearchParams(location.search).has('lesson');
const studyAlarms={advanceNoticeMin:15,ringAtStart:true,remindAtBedtime:false,wakeAtEnd:false} as const;
const base: StudySession={id:'recent-study',title:lesson?'Physics 10:00 lesson':'Planned study with alerts',subjectId:'fixture-physics',date:day,
  dayIndex:1,startHour:lesson?10:13.25,durationHours:lesson?1:.5,status:'upcoming',blockType:'study',alarms:studyAlarms};
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:'fixture-physics',name:'Fixture Physics',code:'PHY',units:[],chapters:[]},
    ...(lesson?[{...INITIAL_SUBJECTS[0],id:'fixture-chemistry',name:'Fixture Chemistry',code:'CHEM',units:[],chapters:[]}]:[])],
  sessions:lesson?[base,{...base,id:'other-study',title:'Chemistry 11:30 lesson',subjectId:'fixture-chemistry',startHour:11.5,
    alarms:{advanceNoticeMin:0,ringAtStart:false,remindAtBedtime:false,wakeAtEnd:false}}]:[base,
    {...base,id:'other-study',title:'Other upcoming study',startHour:15},
    {...base,id:'sleep',title:'Synthetic sleep',subjectId:'',blockType:'sleep',status:'completed',startHour:22,durationHours:8,
      alarms:{advanceNoticeMin:0,ringAtStart:false,remindAtBedtime:true,wakeAtEnd:true}},
    {...base,id:'free',title:'Free legacy block',subjectId:'',blockType:undefined,status:'missed',startHour:17,countsTowardStudy:false},
    {...base,id:'legacy-missed',title:'Missed legacy study',blockType:undefined,status:'missed',startHour:18},
  ],
  tasks:[],goals:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],challenges:[],notifications:[],xpPoints:0,
  focusHistory:[{id:'unrelated-study-history',subjectId:'fixture-physics',taskTitle:'Existing completed work',
    durationMinutes:22,completedAt:'2028-02-28',mode:'Custom',qualityRating:4}],
  preferences:{name:'Fixture learner',email:'',major:'',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};
const read=():StoredSnapshot<WorkspaceSnapshot>=>JSON.parse(localStorage.getItem(store)!);
if(!localStorage.getItem(store))localStorage.setItem(store,JSON.stringify({revision:1,data:initial}));
const opened=read();
const writer=snapshotWriter<WorkspaceSnapshot>('workspace',opened.revision,{
  async load(){return read();},
  async save(_document,revision,data){
    if(read().revision!==revision)throw Error('Disposable desktop revision conflict');
    localStorage.setItem(store,JSON.stringify({revision:revision+1,data}));
    return revision+1;
  },
});
function Surface(){
  const app=useApp();
  return <main className="h-screen overflow-auto">
    <button onClick={()=>app.updateSession('recent-study',{status:'missed'})}>Fixture set existing study record missed</button>
    <PlannerView />
    <PublishCompanionCalendar />
  </main>;
}
createRoot(document.getElementById('root')!).render(<AppProvider workspace={{initial:opened.data,writer}}><Surface /></AppProvider>);
