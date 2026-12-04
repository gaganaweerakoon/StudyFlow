import { startTransition, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { TasksView } from '../../src/components/views/TasksView';
import { GoalsView } from '../../src/components/views/GoalsView';
import { PlannerView } from '../../src/components/views/PlannerView';
import { QuickModals } from '../../src/components/shell/QuickModals';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { TaskItem } from '../../src/types/studyflow';
import '../../src/index.css';

const ownerA='synthetic-task-delete-a', ownerB='synthetic-task-delete-b';
const day='2028-02-29';
const chemistry='synthetic-chemistry',maths='synthetic-maths';
const title='Same title worksheet';
const task=(id:string,subjectId:string,dueDate:string,status:TaskItem['status']):TaskItem=>({
  id,title,subjectId,dueDate,dueLabel:dueDate,status,priority:'medium',estimatedMinutes:25,description:id,subtasks:[],
});
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:chemistry,code:'CHEM',name:'Chemistry',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:maths,code:'MATH',name:'Maths',units:[],chapters:[]},
  ],
  tasks:[task('selected-chem',chemistry,day,'todo'),task('selected-math',maths,day,'done'),
    task('protected-decoy',maths,'2028-03-01','todo')],
  goals:[
    {id:'math-goal',title:'Maths linked goal',subjectId:maths,category:'tasks',current:1,target:2,unit:'tasks',deadline:'2028-03-15',
      milestones:[{id:'math-link',label:'Linked Maths step',date:day,done:true,taskId:'selected-math'},
        {id:'next-step',label:'Standalone step to keep',date:day,done:false}]},
    {id:'other-goal',title:'Unrelated linked goal',subjectId:maths,category:'tasks',current:0,target:1,unit:'tasks',deadline:'2028-03-15',
      milestones:[{id:'keep-link',label:'Protected same-title task link',date:day,done:false,taskId:'protected-decoy'}]},
  ],
  sessions:[
    {id:'kept-math-block',title:'Keep this linked Maths block',subjectId:maths,date:day,dayIndex:1,startHour:15,durationHours:1,
      blockType:'study',status:'upcoming',linkedTaskId:'selected-math'},
    {id:'other-block',title:'Unrelated linked block',subjectId:maths,date:day,dayIndex:1,startHour:17,durationHours:1,
      blockType:'study',status:'upcoming',linkedTaskId:'protected-decoy'},
  ],
  notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],notifications:[],challenges:[],xpPoints:0,
  preferences:{
    onboarding:'complete',name:'Synthetic learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false,
  },
};
function Surface({uid}:{uid:string}){
  const app=useApp();
  useLayoutEffect(()=>{
    Object.assign(window,{fixtureTaskDelete:{
      moveReviewedBlock:()=>app.updateSession('kept-math-block',{date:'2028-03-01',dayIndex:2}),
      rename:()=>app.updateTask('selected-math',{title:'Renamed hidden Maths task'}),
      replaceLink:()=>{
        const goal=app.goals.find(item=>item.id==='math-goal')!;
        startTransition(()=>app.updateGoal(goal.id,{milestones:goal.milestones.map(step=>step.id==='math-link'
          ? {...step,taskId:'protected-decoy'}:step)}));
      },
    }});
  },[app]);
  return <main className="h-screen overflow-auto">
    <nav className="flex gap-3" aria-label="Disposable fixture routes">
      <button onClick={()=>app.setRoute('tasks')}>Fixture Tasks</button>
      <button onClick={()=>app.setRoute('goals')}>Fixture Goals</button>
      <button onClick={()=>app.setRoute('planner')}>Fixture Planner</button>
    </nav>
    <output data-testid="fixture-delete-owner" hidden>{uid}</output>
    <output data-testid="fixture-delete-toasts" hidden>{JSON.stringify(app.toasts)}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route==='goals'?<GoalsView/>:app.route==='planner'?<PlannerView/>:<TasksView/>}
    </div>
    <QuickModals/>
  </main>;
}
type BrowserWorkspace=Awaited<ReturnType<typeof openBrowserWorkspace>>;
function Fixture({a,b}:{a:BrowserWorkspace;b:BrowserWorkspace}){
  const [uid,setUid]=useState(ownerA);
  useLayoutEffect(()=>{Object.assign(window,{fixtureSwitchDeleteOwner:()=>setUid(ownerB)});},[]);
  return <AppProvider key={uid} workspace={uid===ownerA?a:b} browserUserId={uid}><Surface uid={uid}/></AppProvider>;
}
async function load(uid:string){
  let workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    workspace=await openBrowserWorkspace(uid);
  }
  const save=workspace.writer.save.bind(workspace.writer);
  const snapshots:WorkspaceSnapshot[]=[];
  workspace.writer.save=async data=>{snapshots.push(data);return save(data);};
  Object.assign(window,{[uid]:()=>snapshots});
  return workspace;
}
async function start(){
  const a=await load(ownerA),b=await load(ownerB);
  createRoot(document.getElementById('root')!).render(<Fixture a={a} b={b}/>);
}
void start().catch(error=>{document.body.textContent=String(error);});
