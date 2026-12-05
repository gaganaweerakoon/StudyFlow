import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { GoalsView } from '../../src/components/views/GoalsView';
import { createPortableStudyBackup, readPortableStudyBackup } from '../../src/portableStudyBackup';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { GoalItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid = 'synthetic-goal-civil-deadline';
const variant = new URLSearchParams(location.search).get('variant');
const example = (id: string, title: string, deadline: string): GoalItem => ({
  id, title, deadline, subjectId:'exact-chemistry', category:'weekly', unit:'hrs', target:4,
  current:0, milestones:[],
});
const initial: WorkspaceSnapshot = {
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:'exact-chemistry',name:'Chemistry',code:'CHEM',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:'decoy-physics',name:'Physics',code:'PHY',units:[],chapters:[]},
  ],
  goals:variant==='legacy' ? [
    example('legacy-opaque','Legacy opaque','2028 නවම් 28'),
    example('legacy-readable','Legacy readable','Feb 28, 2028'),
    example('legacy-invalid','Legacy impossible','Feb 31, 2028'),
    example('late-goal','Late deadline target','2028-03-02'),
  ] : variant==='duplicate' ? [
    example('duplicate','Duplicate identity original','2028-02-28'),
    example('duplicate','Duplicate identity decoy','2028-03-03'),
  ] : [
    {...example('phys-decoy','Exact civil goal','2028-03-03'),subjectId:'decoy-physics'},
  ],
  tasks:[],sessions:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};
function Surface() {
  const app=useApp();
  return <main className="h-screen overflow-auto">
    <button type="button" onClick={()=>app.updateGoal('late-goal',{deadline:'2028-03-09'})}>Fixture newer deadline</button>
    <output hidden data-testid="fixture-goal-state">{JSON.stringify({goals:app.goals,toasts:app.toasts})}</output>
    <GoalsView/>
    <QuickModals/>
  </main>;
}
async function mount() {
  let workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    workspace=await openBrowserWorkspace(uid);
  }
  // Exercise the real encoder and independent file reader on current IndexedDB
  // bytes, not a duplicate validator or a selected subset of the live rows.
  Object.assign(window,{async fixturePortableGoalRoundTrip(){
    try{
      const snapshot = await workspace.writer.inspectSavedRecurringWorkspace!();
      if(!snapshot)throw new Error('No persisted synthetic data');
      const json=createPortableStudyBackup(snapshot,Date.now());
      const result=await readPortableStudyBackup(new File([json],'synthetic.studyflow.json'));
      return {json,goals:result.items.goals};
    }catch(error){return {error:String(error)};}
  }});
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}><Surface/></AppProvider>,
  );
}
void mount().catch(error=>{document.body.textContent=String(error);});
