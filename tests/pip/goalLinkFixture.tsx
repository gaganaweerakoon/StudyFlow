import { createRoot } from 'react-dom/client';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { AssistantProvider } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { GoalItem, TaskItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid = 'pip-goal-link-fixture';
const task = (id: string, subjectId: string): TaskItem => ({
  id, subjectId, title:'Read Motion', status:'done', priority:'medium',
  dueDate:'2028-03-01', dueLabel:'2028-03-01', estimatedMinutes:15, description:'', subtasks:[],
});
const goal = (id: string, subjectId: string): GoalItem => ({
  id, subjectId, title:'Mechanics review', category:'tasks', deadline:'2028-03-15',
  current:0,target:2,unit:'tasks',
  milestones:[{id:id+'-keep',label:'Existing standalone item',date:'2028-03-02',done:false}],
});
const seed: WorkspaceSnapshot = {
  theme:'light', accentColor:'#4f46e5', density:'comfortable', dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:'fixture-physics',name:'Physics',code:'PHY',chapters:[],units:[]},
    {...INITIAL_SUBJECTS[0],id:'fixture-maths',name:'Maths',code:'MAT',chapters:[],units:[]}],
  tasks:[task('phys-task','fixture-physics'),task('maths-task','fixture-maths'),
    {...task('literal-task','fixture-physics'),title:'Read #tasks  Acceleration'},
    {...task('collapsed-task','fixture-physics'),title:'Read Acceleration'}],
  goals:[goal('maths-goal','fixture-maths'),goal('phys-goal','fixture-physics'),
    {...goal('literal-goal','fixture-physics'),title:'Mechanics #goals  goals',target:1},
    {...goal('collapsed-goal','fixture-physics'),title:'Mechanics goals'}],
  preferences:{name:'Disposable student',email:'fixture@example.invalid',major:'',onboarding:'complete',
    pomodoroFocusMin:25,pomodoroBreakMin:5,autoStartBreaks:false,ambientSound:'None',
    desktopNotifications:false,examReminders:false,weeklyDigest:false,reducedMotion:true,
    highContrastText:false,showFocusStreak:false,localBackupAuto:false},
  sessions:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],challenges:[],notifications:[],xpPoints:0,
};

function Surface() {
  const app = useApp();
  return <main className="h-screen">
    <button onClick={()=>app.updateTask('phys-task',{title:'Renamed after review'})}>Fixture rename task</button>
    <button onClick={()=>app.toggleTaskStatus('phys-task')}>Fixture reopen task</button>
    <button onClick={()=>app.addTask(task('maths-duplicate','fixture-maths'))}>Fixture add duplicate</button>
    <button onClick={()=>app.updateGoal('maths-goal',{target:3})}>Fixture change goal target</button>
    <div className="h-[calc(100vh-2rem)]"><AssistantChat /></div>
  </main>;
}

async function start() {
  const workspace = await openBrowserWorkspace(uid);
  if (!workspace.initial) {
    await workspace.writer.save(seed);
    workspace.close();
    location.reload();
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}><AuthProvider>
      <AssistantProvider browserScope={uid}><Surface /></AssistantProvider>
    </AuthProvider></AppProvider>,
  );
}
void start().catch(error => { document.body.textContent = String(error); });
