import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { GoalsView } from '../../src/components/views/GoalsView';
import { TasksView } from '../../src/components/views/TasksView';
import { INITIAL_SUBJECTS } from '../../src/data/mockData';
import type { TaskItem } from '../../src/types/studyflow';
import '../../src/index.css';

const uid='synthetic-linked-milestone-edit';
const physics='qa-linked-physics', maths='qa-linked-maths';
const target='qa-linked-task', decoy='qa-unrelated-same-title';
const title='Same synthetic worksheet';
const due='2028-02-28';
const task=(id:string, subjectId:string, dueDate:string, dueLabel:string):TaskItem=>({
  id,title,subjectId,dueDate,dueLabel,status:'done',priority:'medium',estimatedMinutes:35,
  description:id===target?'Linked course task canary':'Same-title decoy canary',subtasks:[],
});
const initial:WorkspaceSnapshot={
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[{...INITIAL_SUBJECTS[0],id:physics,name:'Fixture Physics',code:'PHY',units:[],chapters:[]},
    {...INITIAL_SUBJECTS[0],id:maths,name:'Fixture Maths',code:'MAT',units:[],chapters:[]}],
  tasks:[task(decoy,maths,'2028-03-05','Mar 5'),task(target,physics,due,'Today')],
  goals:[{
    id:'qa-linked-goal',title:'Linked milestone fixture goal',subjectId:physics,category:'weekly',
    current:100,target:100,unit:'%',deadline:'2028-03-10',completedAt:'2028-02-28T09:00:00.000Z',
    milestones:[{id:'qa-milestone',label:title,done:true,date:'Today',taskId:target}],
  },{
    id:'qa-manual-goal',title:'Standalone fixture goal',subjectId:maths,category:'tasks',current:0,target:1,
    unit:'tasks',deadline:'2028-03-15',milestones:[{id:'qa-manual-milestone',label:'Manual fixture step',done:false,date:'Mar 12'}],
  }],
  sessions:[],notes:[],folders:[],decks:[],flashcards:[],exams:[],quizzes:[],focusHistory:[],
  challenges:[],notifications:[],xpPoints:14,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false},
};
function Surface(){
  const app=useApp();
  function schedulerRace(mode:string) {
    const goal=app.goals.find(row=>row.id==='qa-linked-goal')!;
    const milestone=goal.milestones[0];
    const original=app.tasks.find(row=>row.id===target)!;
    const workspaceEpoch=app.getTaskWorkspaceEpoch();
    if (workspaceEpoch===undefined) throw new Error('Fixture workspace not initialized');
    const anchor={goalId:goal.id,milestone,task:original,workspaceEpoch};
    const retarget=()=>app.updateGoal(goal.id,{milestones:[{...milestone,taskId:decoy}]});
    const changeTask=()=>app.updateTask(target,{title:'Queued legitimate Task edit'});
    const submit=()=>app.updateLinkedMilestoneTask(anchor,{
      title:mode==='unrelated' ? 'Accepted concurrent linked title' : 'Queued stale linked title',
      date:'2028-02-29',
    }).then(result=>{sessionStorage.setItem('qa-linked-result',result);});
    if(mode==='before-parent'){startTransition(retarget);void submit();}
    else if(mode==='after-parent'){void submit();startTransition(retarget);}
    else if(mode==='microtask-parent'){void submit();queueMicrotask(()=>startTransition(retarget));}
    else if(mode==='before-task'){startTransition(changeTask);void submit();}
    else if(mode==='after-task'){void submit();changeTask();}
    else if(mode==='unrelated'){
      startTransition(()=>app.updateTask(decoy,{title:'Independent Task edit'}));
      void submit();
      app.updateGoal('qa-manual-goal',{title:'Independent Goal edit'});
      app.updateGoal(goal.id,{milestones:[milestone,{id:'qa-unrelated-new-step',label:'Unrelated new step in same goal',
        date:'Mar 12',done:false}]});
    } else if(mode==='epoch'){
      void (async()=>{
        const recovery=app.localRecovery;
        if(!recovery) throw new Error('Fixture recovery unavailable');
        await recovery.capture();
        const preview=await recovery.prepareRestore();
        await recovery.restore(preview);
        await submit();
      })().catch(error=>sessionStorage.setItem('qa-linked-result','fixture error: '+String(error)));
    }
  }

  return <div className="h-screen overflow-auto">
    <nav aria-label="Disposable linked milestone controls">
      <button onClick={()=>app.setRoute('goals')}>Fixture Goals</button>
      <button onClick={()=>app.setRoute('tasks')}>Fixture Tasks</button>
      <button onClick={()=>app.updateTask(target,{title:'Changed outside the open editor'})}>Change linked task elsewhere</button>
      <button onClick={()=>app.updateGoal('qa-linked-goal',{milestones:[{id:'qa-milestone',label:title,done:true,date:'Mar 5',taskId:decoy}]})}>
        Retarget fixture milestone elsewhere
      </button>
      {['before-parent','after-parent','microtask-parent','before-task','after-task','unrelated','epoch'].map(mode=>
        <button key={mode} onClick={()=>schedulerRace(mode)}>Race {mode}</button>
      )}
    </nav>
    <output hidden data-testid="linked-milestone-state">{JSON.stringify({route:app.route,tasks:app.tasks,
      goals:app.goals,toasts:app.toasts})}</output>
    <div className="h-[calc(100vh-2rem)]">{app.route==='goals'?<GoalsView />:<TasksView />}</div>
  </div>;
}
async function start(){
  const workspace=await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(initial);
    workspace.close();
    location.reload();
    return;
  }
  const save=workspace.writer.save.bind(workspace.writer);
  workspace.writer.save=async snapshot=>{
    if(snapshot.tasks.some(row=>row.id===target && row.title==='Queued stale linked title')){
      sessionStorage.setItem('qa-forbidden-linked-autosave','yes');
    }
    return save(snapshot);
  };
  createRoot(document.getElementById('root')!).render(
    <AppProvider workspace={workspace} browserUserId={uid}><Surface /></AppProvider>,
  );
}
void start().catch(e=>{document.body.textContent=String(e);});
