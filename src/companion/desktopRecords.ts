import type { WorkspaceSnapshot as Workspace } from '../domain/workspaceTypes';
import {empty,schema,today,type Data} from '../mobile/standalone/model';
import {decodeRecords,encodeRecords,marks,pick,type Records} from './records';
import {validDay} from '../study/intervals';
import type {QuizQuestion,PracticeAttempt,NoteItem} from '../types/studyflow';

type Extras={phoneGoal?:string;phoneSeries?:string;phoneTime?:string;phoneGrade?:string;phoneFolder?:string;phoneAssets?:WireAsset[];phoneInk?:Data['notes'][number]['ink'];phoneAttempts?:Data['attempts']};
type WireAsset={id:string;name:string;file:string;ink:Data['notes'][number]['ink']};
const extras=(item:unknown)=>(item??{}) as Extras;
const day=(s:string)=>validDay(s?.slice(0,10))?s.slice(0,10):'';
const minutes=(n:number)=>Math.min(600,Math.max(1,Math.round(n)||25));
const question=(q:QuizQuestion)=>({prompt:q.prompt,answer:q.correctAnswer,choices:q.options??[],reason:q.explanation??''});
function attempt(q:Workspace['quizzes'][number],a:PracticeAttempt,index:number){
  const qs=a.review?.questions??q.questions;
  return {id:a.id||q.id+'-'+a.at+'-'+index,quizId:q.id,date:day(a.at)||today(),subject:q.subjectId,title:q.title,
    questions:qs.map(question),answers:qs.map(v=>a.review?.answers[v.id]??''),score:Math.round(a.score*qs.length/100)};
}
export function files(note:NoteItem):WireAsset[]{
  const files=extras(note).phoneAssets??[];
  if(!note.pdf)return files;
  const id=files.find(f=>f.file.startsWith('data:application/pdf;'))?.id??'pdf-'+note.id;
  return [...files.filter(f=>f.id!==id),{id,name:note.pdf.name,file:'data:application/pdf;base64,'+note.pdf.data,ink:files.find(f=>f.id===id)?.ink??[]}];
}
export function toPhone(w:Workspace):Records{
  const d=empty();
  d.tasks=w.tasks.map(t=>({id:t.id,title:t.title,subject:t.subjectId||'',date:day(t.dueDate)||'1970-01-01',time:extras(t).phoneTime??'',minutes:minutes(t.estimatedMinutes),goal:extras(t).phoneGoal??'',done:t.status==='done',series:extras(t).phoneSeries??'',details:t.description??'',priority:t.priority==='high'?'High':t.priority==='low'?'Low':'Normal'}));
  for(const e of w.sessions){
    const n=Math.max(0,Math.min(1439,Math.round(e.startHour*60)));
    d.tasks.push({id:'event:'+e.id,title:e.title,subject:e.subjectId||'',date:e.date,time:[Math.floor(n/60),n%60].map(v=>String(v).padStart(2,'0')).join(':'),minutes:minutes(e.durationHours*60),goal:'',done:e.status==='completed',series:e.seriesId??'',details:e.notes??'',priority:'Normal'});
  }
  d.goals=w.goals.map(g=>({id:g.id,title:g.title,subject:g.subjectId??'',deadline:day(g.deadline)||'1970-01-01',milestones:g.milestones.map(m=>({id:m.id,title:m.label,done:m.done}))}));
  d.subjects=w.subjects.map(s=>({id:s.id,title:s.name,color:/^#[0-9a-f]{6}$/i.test(s.color)?s.color:'#5044d7',topics:s.chapters.flatMap(c=>c.topics.map(t=>({id:t.id,title:t.title,done:t.completed,confidence:t.confidence,unit:s.units?.find(u=>u.id===c.unitId)?.title,chapter:c.title})))}));
  d.decks=w.decks.map(v=>({id:v.id,title:v.title,subject:v.subjectId??''}));
  d.cards=w.flashcards;
  d.exams=w.exams.map(e=>({id:e.id,title:e.title,subject:e.subjectId??'',date:e.date,time:e.time?.slice(0,5)??'',room:e.room??'',grade:extras(e).phoneGrade??''}));
  d.logs=w.focusHistory.map(l=>({id:l.id,handoff:l.handoff,title:l.taskTitle||'Focus',subject:l.subjectId??'',task:l.taskId??'',date:day(l.completedAt),ms:Math.round(l.durationMinutes*60000),rating:l.qualityRating??0}));
  d.quizzes=w.quizzes.filter(q=>q.questions.length).map(q=>({id:q.id,title:q.title,subject:q.subjectId??'',questions:q.questions.map(question),answers:[]}));
  d.attempts=w.quizzes.flatMap(q=>(q.attempts??[]).map((a,i)=>extras(q).phoneAttempts?.find(t=>t.id===a.id)??attempt(q,a,i)));
  return decodeRecords(JSON.stringify({...d,notes:w.notes.map(n=>({id:n.id,title:n.title,body:n.content,folder:extras(n).phoneFolder??w.folders.find(f=>f.id===n.folderId)?.name??'',subject:n.subjectId??'',assets:files(n),ink:extras(n).phoneInk??[]}))}));
}

export async function fromPhone(w:Workspace,records:Records):Promise<Workspace>{
  const before=toPhone(w),old=await marks(before),next=await marks(records);
  const changed=(k:keyof Records,id:string)=>old[k+'/'+id]!==next[k+'/'+id];
  const d=pick(schema.parse({...empty(),...records}));
  const out={...w};
  function adapt<T extends {id:string},U extends {id:string}>(k:keyof Records,rows:T[],saved:U[],map:(t:T,existing?:U)=>U):U[]{
    const existing=new Map(saved.map(v=>[v.id,v]));
    return rows.map(v=>{
      const prev=existing.get(v.id);
      return prev&&!changed(k,v.id)?prev:map(v,prev);
    });
  }
  out.tasks=adapt('tasks',d.tasks.filter(t=>!t.id.startsWith('event:')),w.tasks,(t,p)=>({
    subtasks:[],...p,id:t.id,title:t.title,subjectId:t.subject,dueDate:t.date,dueLabel:t.date,estimatedMinutes:t.minutes,
    priority:t.priority==='Normal'?'medium':t.priority==='High'?'high':'low',status:t.done?'done':p&&p.status!=='done'?p.status:'todo',
    description:t.details,phoneGoal:t.goal,phoneSeries:t.series,phoneTime:t.time
  }));
  out.sessions=d.tasks.filter(t=>t.id.startsWith('event:')).map(t=>{
    const id=t.id.slice(6),p=w.sessions.find(v=>v.id===id);
    if(p&&!changed('tasks',t.id))return p;
    const [h,m]=(t.time||'09:00').split(':').map(Number);
    return {...p,id,title:t.title,subjectId:t.subject,dayIndex:(new Date(t.date+'T12:00').getDay()+6)%7,date:t.date,startHour:h+m/60,durationHours:t.minutes/60,status:t.done?'completed':p?.status==='missed'?'missed':'upcoming',notes:t.details};
  });
  out.subjects=adapt('subjects',d.subjects,w.subjects,(s,p)=>{
    const units=[...(p?.units??[])];
    const chapters=(p?.chapters??[]).map(c=>({...c,topics:c.topics.filter(()=>false)}));
    for(const t of s.topics){
      const original=p?.chapters.find(c=>c.topics.some(v=>v.id===t.id));
      const topic=original?.topics.find(v=>v.id===t.id);
      const unitName=t.unit?.trim();
      let unit=units.find(u=>u.title===unitName);
      if(unitName&&!unit){unit={id:crypto.randomUUID(),title:unitName};units.push(unit)}
      const title=t.chapter?.trim()||'Phone topics';
      let chapter=chapters.find(c=>c.id===original?.id&&c.unitId===unit?.id&&c.title===title)??chapters.find(c=>c.title===title&&c.unitId===unit?.id);
      if(!chapter){chapter={id:crypto.randomUUID(),title,unitId:unit?.id,topics:[]};chapters.push(chapter)}
      chapter.topics.push({difficulty:'medium',revisionStatus:t.done?'mastered':'not_started',...topic,id:t.id,title:t.title,completed:t.done,confidence:t.confidence??3});
    }
    return {code:s.title.slice(0,6),instructor:'',icon:'brain',totalHours:0,weeklyTargetHours:1,lastStudied:'',nextExamDate:'',nextExamTitle:'',currentGrade:'',targetGrade:'',...p,id:s.id,name:s.title,color:s.color,units,chapters};
  });
  out.goals=adapt('goals',d.goals,w.goals,(g,p)=>({category:'tasks',current:g.milestones.filter(m=>m.done).length,target:g.milestones.length||1,unit:'milestones',...p,id:g.id,title:g.title,subjectId:g.subject,deadline:g.deadline,milestones:g.milestones.map(m=>({date:g.deadline,...p?.milestones.find(v=>v.id===m.id),id:m.id,label:m.title,done:m.done}))}));
  out.exams=adapt('exams',d.exams,w.exams,(e,p)=>({weightPercent:0,prepProgress:0,targetGrade:'',syllabusTopics:[],mockHistory:[],...p,id:e.id,title:e.title,subjectId:e.subject,date:e.date,time:e.time,room:e.room,phoneGrade:e.grade}));
  out.decks=adapt('decks',d.decks,w.decks,(v,p)=>({description:'',lastReviewed:'',retentionRate:0,...p,id:v.id,title:v.title,subjectId:v.subject}));
  out.flashcards=d.cards;
  out.focusHistory=adapt('logs',d.logs,w.focusHistory,(l,p)=>({mode:'Custom',source:'phone',...p,id:l.id,handoff:l.handoff,taskTitle:l.title,taskId:l.task,subjectId:l.subject,durationMinutes:l.ms/60000,completedAt:p&&day(p.completedAt)===l.date?p.completedAt:l.date,qualityRating:l.rating}));
  const wire=JSON.parse(await encodeRecords(d));
  out.notes=adapt('notes',d.notes,w.notes,(n,p)=>{
    const assets:WireAsset[]=wire.notes.find((v:NoteItem)=>v.id===n.id).assets;
    const pdf=assets.find(a=>a.file.startsWith('data:application/pdf;'));
    const data=pdf?.file.split(',')[1];
    return {pinned:false,tags:[],linkedResources:[],attachments:[],pdfHighlights:[],...p,id:n.id,title:n.title,content:n.body,subjectId:n.subject,folderId:w.folders.find(f=>f.name===n.folder)?.id??p?.folderId??'notes',updatedAt:new Date().toISOString(),phoneFolder:n.folder,phoneAssets:assets,phoneInk:n.ink,
      pdf:pdf&&data?(data===p?.pdf?.data?p.pdf:{name:pdf.name,data,marks:[]}):undefined};
  });
  out.quizzes=d.quizzes.map(q=>{
    const p=w.quizzes.find(x=>x.id===q.id);
    const attempts=d.attempts.filter(t=>t.quizId===q.id);
    const questions:QuizQuestion[]=q.questions.map((v,i)=>({id:p?.questions[i]?.id??crypto.randomUUID(),type:v.choices.length?'mcq':'short',topic:p?.questions[i]?.topic??'',prompt:v.prompt,options:v.choices,correctAnswer:v.answer,explanation:v.reason}));
    return {durationMinutes:10,difficulty:'Standard',...p,id:q.id,title:q.title,subjectId:q.subject,questions:p&&!changed('quizzes',q.id)?p.questions:questions,phoneAttempts:attempts,attempts:attempts.map(t=>{
      const prior=p?.attempts?.find((v,i)=>(v.id||q.id+'-'+v.at+'-'+i)===t.id);
      return prior&&!changed('attempts',t.id)?prior:{id:t.id,at:t.date+'T12:00:00.000Z',score:Math.round(t.score*100/t.questions.length)};
    })};
  });
  out.quizzes.push(...w.quizzes.filter(q=>!q.questions.length));
  return out;
}
