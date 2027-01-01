import {APP_VERSION} from './updater/updateLogic'
import {syncGoalsForTaskStatusChange} from './utils/goalProgress'
import * as seed from './data/mockData'
import type {WorkspaceSnapshot, StudySession, FocusHistoryItem} from './domain/workspaceTypes'

// Disposable browser records, independent of the desktop database.
export function sample(): WorkspaceSnapshot {
 const now=new Date()
 const subjects=structuredClone(seed.INITIAL_SUBJECTS)
 const names=['Chemistry','Physics','Combined Mathematics']
 const topics=['Atomic structure','Laws of motion','Vectors and scalar products','Chemical bonding','Heat transfer','Trigonometric identities']
 subjects.forEach((s,i)=>{
   s.name=names[i]
   s.code=['CHEM','PHY','CM'][i]
   s.color=['#169573','#3181de','#9260e3'][i]
   const all=s.chapters.flatMap(c=>c.topics)
   all.forEach((t,j)=>{t.completed=j<Math.floor(all.length*[.56,.43,.69][i])})
 })
 const sessions:StudySession[]=[]
 const focusHistory:FocusHistoryItem[]=[]
 const hour=now.getHours()+now.getMinutes()/60
 const index=(now.getDay()+6)%7
 const current=Math.max(0,Math.floor(hour*2)/2-.5)
 const add=(day:number,startHour:number,durationHours:number,i:number,completed=false)=>{
  sessions.push({id:'preview-'+day+'-'+startHour,subjectId:subjects[i%3].id,title:topics[i],date:seed.offsetIso(day),dayIndex:(index+day+21)%7,startHour,durationHours,status:completed?'completed':'upcoming',location:'Workspace',blockType:'study',countsTowardStudy:true})
 }
 for(let day=-13;day<14;day++){
  const i=(index+day+21)%7
  if(day!==0){
   add(day,8,2,i%6,day<0)
   add(day,14,[3,2,4,2.5,3,3.5,3][i],(i+2)%6,day<0)
  }else{
   const duration=Math.min(2,24-current)
   add(0,current,duration,2)
   if(current<=19)add(0,current+2.5,1.5,3)
   if(current>=2)add(0,Math.min(8,current-2),1.5,1,true)
   else if(current<2)add(0,14,1.5,1)
  }
  if(day<=0){
    const durationMinutes=day===0?Math.min(80,Math.floor(hour*60)):[165,210,150,255,175,230,195][i]
    if(durationMinutes)focusHistory.push({id:'review-log-'+day,subjectId:subjects[i%3].id,taskTitle:topics[i%6],mode:'Custom',durationMinutes,completedAt:seed.offsetIso(day),qualityRating:4,source:'pc'})
  }
 }
 const tasks=seed.INITIAL_TASKS.slice(0,26).map((t,i)=>({...t,status:i<13?'done' as const:'todo' as const,dueDate:seed.offsetIso(i-13),dueLabel:i===13?'Today':i===14?'Tomorrow':seed.offsetIso(i-13)}))
 tasks[13].title='Complete the vectors worksheet'
 tasks[14].title='Review Newton’s laws'
 // A real repeating rule lets reviewers try scope changes immediately in the isolated Site.
 const legacyArchive = { recurring_events: [{ id:1,title:'Physics class',weekdays:String(index),
   valid_from:seed.offsetIso(-14),start_time:'18:30',end_time:'19:30',subject_id:null,
   studyflowSubjectId:subjects[1].id,blockType:'class',countsTowardStudy:true }],
   recurrence_exceptions:[],recurrence_overrides:[],tasks:[] }
 return {legacyArchive,theme:'light',accentColor:'#5146e5',density:'compact',dashboardWidgets:seed.INITIAL_DASHBOARD_WIDGETS,subjects,tasks,sessions,goals:seed.INITIAL_GOALS,folders:seed.INITIAL_FOLDERS,
 notes:seed.INITIAL_NOTES.map((n,i)=>({...n,subjectId:subjects[i%3].id,title:['Atomic structure','Laws of motion'][i]??n.title})),decks:seed.INITIAL_DECKS,flashcards:seed.INITIAL_FLASHCARDS,exams:seed.INITIAL_EXAMS.map(e=>({...e,title:e.title.replace("Advancel","Advanced")})),quizzes:seed.INITIAL_QUIZZES,focusHistory,challenges:seed.INITIAL_CHALLENGES,xpPoints:seed.INITIAL_XP_POINTS,
 notifications:seed.INITIAL_NOTIFICATIONS.map((n,i)=>i<2?{...n,title:topics[i+2],detail:'Review your study plan for today.'}:n),
 preferences:{name:'Student',email:'',major:'A/L 2027',onboarding:'complete',pomodoroFocusMin:25,pomodoroBreakMin:5,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,examReminders:true,weeklyDigest:true,reducedMotion:false,highContrastText:false,showFocusStreak:true,localBackupAuto:false,lastSeenReleaseVersion:APP_VERSION}}
}


// The first dashboard preview marked the first 13 sample recordings done
// without applying their completion to the seeded milestones. Only repair
// untouched examples. Preserve edited goals, manual credit and new tasks.
export function alignSampleLinks(snapshot:WorkspaceSnapshot) {
 if (!snapshot.focusHistory.some(row=>row.id?.startsWith('review-log-'))) return
 const examples=seed.INITIAL_TASKS.slice(0,13).filter(original=>
   snapshot.tasks.some(t=>t.id===original.id && t.title===original.title && t.status==='done'))
 snapshot.goals=snapshot.goals.map(goal=>{
   const original=seed.INITIAL_GOALS.find(g=>g.id===goal.id)
   if (!original || goal.current!==0 || goal.completedAt || goal.title!==original.title ||
       goal.deadline!==original.deadline || goal.unit!==original.unit || goal.category!==original.category || goal.subjectId!==original.subjectId ||
       goal.target!==original.target || goal.milestones.length!==original.milestones.length ||
       goal.milestones.some((m,i)=>m.done || m.id!==original.milestones[i].id ||
         m.date!==original.milestones[i].date || m.taskId!==original.milestones[i].taskId || m.label!==original.milestones[i].label)) return goal
   const updated=examples.reduce((items,t)=>syncGoalsForTaskStatusChange(items,t.id,true),[goal])[0]
   if(updated!==goal) delete updated.completedAt // the sample has no historical timestamps
   return updated
 })
}
