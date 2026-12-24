import { setExamSubjects } from './examSubjects';
import type { Data, Task } from './model';

export const resetGroups=['Study data','Subjects','Tasks','Calendar'] as const;
export type ResetGroup=typeof resetGroups[number];
const group=(task:Task)=>task.id.startsWith('event:')?'Calendar':'Tasks';
export function resetCounts(data:Data):Record<ResetGroup,number>{
  const calendar=data.tasks.filter(t=>group(t)==='Calendar').length;
  return {
    'Study data':data.logs.length+data.notes.length+data.goals.length+data.exams.length+
      data.decks.length+data.cards.length+data.quizzes.length+data.attempts.length+
      Number(!!data.timer)+Number(!!data.draft),
    Subjects:data.subjects.length,Tasks:data.tasks.length-calendar,Calendar:calendar
  };
}
export function resetSelected(data:Data,selected:ResetGroup[]):Data{
  const next=structuredClone(data);
  if(selected.includes('Study data')){
    Object.assign(next,{logs:[],timer:null,notes:[],draft:null,goals:[],exams:[],decks:[],cards:[],
      reviews:{},quizzes:[],attempts:[],pinnedBadge:''});
    for(const task of next.tasks)task.goal='';
  }
  if(selected.includes('Subjects')){
    next.subjects=[];
    next.exams=next.exams.map(exam=>setExamSubjects(exam, []));
    for(const record of [...next.tasks,...next.logs,...next.goals,...next.notes,
      ...next.decks,...next.quizzes,...next.attempts,next.draft,next.timer])if(record)record.subject='';
  }
  next.tasks=next.tasks.filter(t=>!selected.includes(group(t)));
  const remaining=new Set(next.tasks.map(t=>t.id));
  for(const row of [...next.logs,next.timer])if(row&&!remaining.has(row.task))row.task='';
  return next;
}
