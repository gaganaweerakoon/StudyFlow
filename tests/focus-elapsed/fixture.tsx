import { startTransition } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type FocusTimerState, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { FocusTimerView } from '../../src/components/views/FocusTimerView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { PublishCompanionCalendar } from '../../src/companion/DesktopPairing';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import '../../src/index.css';

const uid='synthetic-focus-elapsed';
const kind=new URL(location.href).searchParams.get('scenario');
const physics='fixture-physics';
const title=kind==='stopwatch'?'Fixture Stopwatch':'Fixture timed focus';
const mode=kind==='stopwatch'?'Stopwatch':kind==='timed'?'Countdown':'Pomodoro';
const ratingRace=kind?.startsWith('race-') ?? false;
const elapsed=kind==='pending-valid'||ratingRace?10:0;
const timer: FocusTimerState = {
  mode,phase:'focus',running:false,elapsedSeconds:elapsed,totalSeconds:1500,
  secondsLeft:mode==='Stopwatch'?0:1500-elapsed,subjectId:physics,taskTitle:title,
  cycleCount:0,miniVisible:false,manualDurationOverride:kind!=='scheduled',
  completionModalOpen:kind==='phantom'||kind==='pending-valid'||ratingRace,lastCompletedMinutes:25,
  ...(kind==='break-idle'?{phase:'break',secondsLeft:299,totalSeconds:300,elapsedSeconds:17}:{}),
};
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:physics,name:'Fixture Physics',code:'PHY',units:[],chapters:[]}],
  tasks:[],notes:[],goals:[],folders:[],exams:[],quizzes:[],decks:[],flashcards:[],challenges:[],notifications:[],
  sessions:kind==='scheduled'?[{id:'fixture-scheduled',subjectId:physics,title:'Exact scheduled synthetic session',
    date:'2028-02-29',dayIndex:1,startHour:9+59/60,durationHours:1/30,blockType:'study',status:'upcoming'}]:[],
  focusHistory:[{id:'preserve-old-history',mode:'Custom',completedAt:'2028-02-28',durationMinutes:25,qualityRating:4,
    subjectId:physics,taskTitle:'Existing history row'}],
  xpPoints:4,focusClock:{at:Date.now(),timer},
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
};

function Fixture(){
  const app=useApp();
  const exerciseMixedLane = () => {
    if (kind === 'race-later-reset') {
      app.submitFocusCompletion(4);
      startTransition(() => app.resetFocusTimer());
      return;
    }
    startTransition(() => app.resetFocusTimer());
    // No-op while rating. It commits on the urgent lane before the older
    // Reset, proving a maximum-sequence comparison is unsafe.
    if (kind === 'race-gap') flushSync(() => app.toggleFocusRunning());
    app.submitFocusCompletion(4);
  };
  return <main className="h-screen overflow-auto">
    {ratingRace && <button type="button" onClick={exerciseMixedLane}>Fixture mixed-lane rating</button>}
    <output hidden data-testid="focus-elapsed-state">{JSON.stringify({
      timer:app.focusTimer,history:app.focusHistory,xp:app.xpPoints,sessions:app.savedSessions,
    })}</output>
    <FocusTimerView />
    <QuickModals />
    {kind==='pc' && <PublishCompanionCalendar />}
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
  if (kind === 'stopwatch' || ratingRace) {
    const writes: Array<{phase:FocusTimerState['phase']; pending:boolean; history:WorkspaceSnapshot['focusHistory']; xp:number}> = [];
    let armed = false;
    let gate: (() => void) | undefined;
    let held = false;
    let holdEnabled = true;
    const save = workspace.writer.save.bind(workspace.writer);
    workspace.writer.save = async snapshot => {
      const clock = snapshot.focusClock?.timer;
      if (armed && clock) {
        writes.push({phase:clock.phase,pending:clock.completionModalOpen,history:snapshot.focusHistory,xp:snapshot.xpPoints});
        if (!clock.completionModalOpen && holdEnabled && !held) {
          held = true;
          await new Promise<void>(resolve => { gate = resolve; });
          throw new Error('Fixture first completion write failed before persistence');
        }
      }
      return save(snapshot);
    };
    Object.assign(window,{ fixtureFocusWriter:{
      arm(hold = true){ armed = true; holdEnabled = hold; },
      writes:()=>writes,
      failHeld(){ if(!gate)throw Error('Fixture write was not held'); gate(); },
    }});
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}><Fixture /></AppProvider>,
  );
}
void start().catch(error=>{ document.body.textContent=String(error); });
