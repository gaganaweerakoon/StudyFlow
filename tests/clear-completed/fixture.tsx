import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { TasksView } from '../../src/components/views/TasksView';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { TaskItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-pip-clear-completed';
const date='2028-02-29';
const PHYS='fixture-physics', MATH='fixture-maths';
const task=(id:string, subjectId:string, title:string, status:TaskItem['status']='done'):TaskItem=>({
  id,subjectId,title, status, dueDate:date,dueLabel:date,priority:'medium',estimatedMinutes:10,
  description:'Synthetic detail '+id,subtasks:[],
});
const tasks=[
  task('phys-shared',PHYS,'Shared assignment'),
  task('phys-review',PHYS,'Reviewed Physics worksheet'),
  task('phys-late',PHYS,'Completed after review','todo'),
  task('math-decoy',MATH,'Shared assignment'),
  task('without-subject','','Unassigned finished task'),
];
const initial:WorkspaceSnapshot={
  theme:'light', accentColor:'#4f46e5',density:'comfortable', dashboardWidgets:[],
  subjects:[
    {...INITIAL_SUBJECTS[0],id:PHYS,name:'Physics',code:'PHYS',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:MATH,name:'Maths',code:'MATH',units:[],chapters:[]},
  ],tasks,
  sessions:[{
    id:'session-physics',subjectId:PHYS,title:'Linked Planner block',date, dayIndex:1,linkedTaskId:'phys-shared',
    startHour:17,durationHours:1,status:'upcoming',blockType:'study',
  },{
    id:'session-maths',subjectId:MATH,title:'Other Planner block',date, dayIndex:1,linkedTaskId:'math-decoy',
    startHour:19,durationHours:1,status:'upcoming',blockType:'study',
  }],
  goals:[{
    id:'linked-goal',title:'Study goal',subjectId:PHYS,category:'tasks',current:2,
    target:2,unit:'tasks',deadline:date,milestones:[
      {id:'phys-linked',label:'Physics reference',date,done:true,taskId:'phys-shared'},
      {id:'other-linked',label:'Other reference',date,done:true,taskId:'math-decoy'},
    ],
  }],
  folders:[],notes:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],xpPoints:3,
  challenges:[],notifications:[],
  preferences:{
    name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false,
  },
};
function Surface() {
  const app=useApp(), pip=useAssistant();
  const reopen=()=>app.updateTask('phys-shared',{status:'todo'});
  const confirm=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .find(button=>button.textContent==='Confirm & Delete')?.click();
  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable completed-task controls">
      <button onClick={()=>app.setRoute('assistant')}>Fixture Pip</button>
      <button onClick={()=>app.setRoute('tasks')}>Fixture Tasks</button>
      <button onClick={reopen}>Reopen reviewed task</button>
      <button onClick={()=>app.updateTask('phys-shared',{subjectId:MATH})}>Move reviewed task</button>
      <button onClick={()=>app.deleteTasks(['phys-shared'])}>Delete reviewed task elsewhere</button>
      <button onClick={()=>app.updateTask('phys-late',{status:'done'})}>Finish task after review</button>
      <button onClick={()=>{
        for(let i=1;i<=7;i++) {
          const {id: _id,...row}=task('large-'+i,PHYS,'Additional completed '+i);
          app.addTask(row);
        }
      }}>Add seven finished tasks</button>
      <button onClick={()=>app.updateSubject(PHYS,{archived:true})}>Archive reviewed subject</button>
      <button onClick={()=>pip.setIncludeContext(!pip.includeContext)}>Toggle fixture Workspace</button>
      <button onClick={()=>{startTransition(reopen);confirm();}}>Queued reopen and confirm</button>
      <button onClick={()=>{confirm();queueMicrotask(()=>startTransition(reopen));}}>Confirm and microtask reopen</button>
      <button onClick={()=>{confirm();confirm();}}>Double confirm</button>
      <button onClick={()=>void (async()=>{
        if(!app.localRecovery) throw new Error('Recovery not available');
        await app.localRecovery.capture();
        await app.localRecovery.restore(await app.localRecovery.prepareRestore());
        sessionStorage.setItem('qa-clear-recovered','yes');
      })().catch(error=>sessionStorage.setItem('qa-clear-recovered',String(error)))}>Replace workspace identically</button>
    </nav>
    <output hidden data-testid="clear-tasks-state">{JSON.stringify({
      tasks:app.tasks,goals:app.goals,sessions:app.savedSessions, subjects:app.subjects,
    })}</output>
    <div className="h-[calc(100vh-2rem)]">
      {app.route==='tasks'?<TasksView/>:<AssistantChat/>}
    </div>
  </div>;
}
async function start(){
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){await workspace.writer.save(initial);workspace.close();location.reload();return;}
  const save=workspace.writer.save;
  workspace.writer.save=async snapshot=>{
    const selected=['phys-shared','phys-review'];
    const removed=selected.filter(id=>!snapshot.tasks.some(row=>row.id===id));
    if (removed.length) {
      const offered=JSON.parse(sessionStorage.getItem('qa-clear-offered')||'[]') as object[];
      offered.push({removed,
        danglingGoal:snapshot.goals.some(goal=>goal.milestones.some(step=>step.taskId && removed.includes(step.taskId))),
        danglingSession:snapshot.sessions.some(row=>row.linkedTaskId && removed.includes(row.linkedTaskId)),
      });
      sessionStorage.setItem('qa-clear-offered',JSON.stringify(offered));
    }
    if (removed.includes('phys-review')) {
      const count=Number(sessionStorage.getItem('qa-clear-writes')||'0');
      sessionStorage.setItem('qa-clear-writes',String(count+1));
      const fault=sessionStorage.getItem('qa-clear-fault');
      if(fault==='throw') throw new Error('Synthetic write failure');
      if(fault==='no-write') return;
    }
    return save(snapshot);
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface/></AssistantProvider></AuthProvider>
    </AppProvider>,
  );
}
void start().catch(error=>{document.body.textContent=String(error);});
