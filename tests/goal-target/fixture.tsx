import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { GoalsView } from '../../src/components/views/GoalsView';
import { TasksView } from '../../src/components/views/TasksView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { GoalItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-goal-target-lifecycle';
const subjectId='target-physics';
const day='2028-03-26';
const goal:GoalItem={id:'target-auto',title:'Hours from linked tasks',subjectId,category:'weekly',current:0,target:4,unit:'hrs',
  deadline:day,milestones:[
    {id:'target-ms-a',taskId:'target-task-a',label:'Study segment A',done:false,date:day},
    {id:'target-ms-b',taskId:'target-task-b',label:'Study segment B',done:false,date:day},
  ]};
const canaryMilestones=[
  {id:'canary-done',label:'One already done',done:true,date:day},
  {id:'canary-pending',label:'One still pending',done:false,date:day},
];
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:subjectId,name:'Fixture Physics',code:'PHY',units:[],chapters:[]}],
  tasks:['A','B'].map(name=>({
    id:'target-task-'+name.toLowerCase(),title:'Study segment '+name,subjectId,status:'todo',
    dueDate:day,dueLabel:day,priority:'medium',estimatedMinutes:60,description:'',subtasks:[],
  })),
  goals:[goal,
    {...goal,id:'target-manual',title:'Mixed manual credit',current:3,milestones:canaryMilestones},
    {...goal,id:'target-matching-manual',title:'Manually logged matching credit',current:1.5,milestones:canaryMilestones},
    {...goal,id:'target-discrete',title:'Discrete milestone count',current:1,target:2,unit:'tasks',category:'tasks',milestones:canaryMilestones},
    {...goal,id:'target-overdue',title:'Overdue proportional goal',current:2,deadline:'2028-02-27',milestones:canaryMilestones},
    {...goal,id:'target-unrelated',title:'Unrelated prior achievement',current:4,
      completedAt:'2028-02-27T10:00:00.000Z',milestones:[]},
  ],
  sessions:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:false,
    weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,localBackupAuto:false},
};

function Surface(){
  const app=useApp();
  return <main className="h-screen overflow-auto">
    <nav aria-label="Fixture navigation">
      <button onClick={()=>app.setRoute('tasks')}>Fixture Tasks</button>
      <button onClick={()=>app.setRoute('goals')}>Fixture Goals</button>
      <button onClick={()=>{
        startTransition(()=>{app.toggleTaskStatus('target-task-a');});
        const save=[...document.querySelectorAll('[role="dialog"] button')].find(el=>el.textContent?.trim()==='Save Changes');
        if(!(save instanceof HTMLButtonElement))throw Error('Missing actual Goals Save Changes button');
        save.click();
      }}>Fixture queue Task A then submit visible Goal</button>
    </nav>
    {app.route==='goals'?<GoalsView />:<TasksView />}
  </main>;
}
async function start(){
  let open=await openBrowserWorkspace(uid);
  if(!open.initial){
    await open.writer.save(initial);
    open.close();
    open=await openBrowserWorkspace(uid);
  }
  const save=open.writer.save.bind(open.writer);
  const offered: Array<{ current:number; target:number }>=[];
  Object.assign(window,{fixtureGoalCreditOffered:()=>offered.slice()});
  open.writer.save=async snapshot=>{
    const goal=snapshot.goals.find(row=>row.id==='target-auto');
    if(goal)offered.push({ current:goal.current,target:goal.target });
    return save(snapshot);
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={open} browserUserId={uid}><Surface /></AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
