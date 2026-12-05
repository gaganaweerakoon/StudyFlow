import { PublishCompanionCalendar } from '../../src/companion/DesktopPairing';
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { AppProvider, useApp, type FocusTimerState, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import { companionSwitchCalendarFingerprint } from '../../src/companion/focusSwitch';
import { snapshotWriter, type StoredSnapshot } from '../../src/desktop/storage';

const now = new Date(2028,1,29,14,3).getTime();
const oldStart = now-600_000;
const startAt = now-180_000;
const storeKey = 'synthetic-switch-workspace';
const timer: FocusTimerState = {
  mode:'Stopwatch',phase:'focus',startedAtMs:oldStart,calendarSessionId:'old',subjectId:'physics',
  taskTitle:'Synthetic outgoing',running:!location.search.includes('mode=paused'),
  secondsLeft:0,totalSeconds:0,elapsedSeconds:600,cycleCount:1,miniVisible:false,
  lastCompletedMinutes:0,completionModalOpen:false,
};
const initial: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:['physics','math'].map(id=>({...INITIAL_SUBJECTS[0],id,archived:false,name:id,code:id.toUpperCase(),units:[],chapters:[]})),
  sessions:[{id:'next',title:'Synthetic next',subjectId:'math',date:'2028-02-29',dayIndex:1,startHour:14,
    durationHours:1,status:'upcoming',blockType:'study'}],
  focusClock:{at:now,timer},
  tasks:[],notes:[],folders:[],goals:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:100,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};
const state=():StoredSnapshot<WorkspaceSnapshot>=>JSON.parse(localStorage.getItem(storeKey) ?? 'null');
if (!state()) localStorage.setItem(storeKey, JSON.stringify({revision:1,data:initial}));
const saved = state();
const fail = location.search.includes('mode=fail');
const writer=snapshotWriter<WorkspaceSnapshot>('workspace',saved.revision,{
  async load() { return state(); },
  async save(_doc,revision,data) {
    if (state().revision !== revision) throw new Error('Synthetic revision conflict.');
    if (data.companionSwitchReceipts?.length && /mode=held(?:Fail|Saved)/.test(location.search) &&
        !document.body.dataset.switchDelayPassed) {
      await new Promise<void>(resolve=>Object.assign(window,{fixtureSwitchAtWrite:true,fixtureReleaseSwitchWrite:resolve}));
      document.body.dataset.switchDelayPassed='yes';
      if(location.search.includes('heldFail')) throw new Error('Synthetic switch denied after latency.');
    }
    if(fail && data.companionSwitchReceipts?.length) throw new Error('Synthetic failure before commit.');
    localStorage.setItem(storeKey,JSON.stringify({revision:revision+1,data}));
    return revision+1;
  },
});
const request={
  id:'67759274-9aaa-443c-9779-c05ac66c914b',
  outgoing:{startedAtMs:oldStart,calendarSessionId:'old',phase:'focus',running:timer.running},
  target:{id:'next',startAtMs:startAt,durationMinutes:60,fingerprint:companionSwitchCalendarFingerprint(initial.sessions[0])!},
};
function Surface(){
  const app=useApp();
  const [outcome,setOutcome]=useState('');
  useEffect(()=>{
    const fixture=Object.assign(window,{syntheticFocusSwitch:{
      target:request.target, authority:app.phoneFocusSwitchAuthority, commit:app.commitPhoneFocusSwitch, inspect:state,
    }});
    return ()=>{delete (fixture as Partial<typeof fixture>).syntheticFocusSwitch;};
  },[app.commitPhoneFocusSwitch]);

  return <main>
    <PublishCompanionCalendar/>
    <button type="button" style={{width:220,height:34}} onClick={()=>void app.commitPhoneFocusSwitch({...request,authority:location.search.includes('mode=authority') ? 'a9e4fbf9-272c-4b78-9273-dbf0cd17f693:0' : app.phoneFocusSwitchAuthority}).then(setOutcome)}>Issue paired switch</button>
    <button type="button" style={{width:220,height:34}} onClick={()=>app.updateSession('next',{startHour:14.5})}>Move destination</button>
    <output data-testid="outcome">{outcome}</output>
    <output hidden data-testid="store">{JSON.stringify(state())}</output>
    <output hidden data-testid="focus">{JSON.stringify({enabled:app.canCommitPhoneFocusSwitch,timer:app.focusTimer,xp:app.xpPoints,history:app.focusHistory,receipts:app.companionSwitchReceipts})}</output>
  </main>;
}
createRoot(document.getElementById('root')!).render(<AppProvider workspace={{initial:saved.data,writer}}><Surface/></AppProvider>);
