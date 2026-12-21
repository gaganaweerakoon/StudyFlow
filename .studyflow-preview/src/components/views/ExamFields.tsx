import {useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {Checkbox} from '../ui/checkbox';
import {Button} from '../ui/button';
import type {ExamItem,Subject} from '../../types/studyflow';
export function linked(e:ExamItem,subjects:Subject[]){
 return subjects.filter(s=>(e.subjectIds??[e.subjectId]).includes(s.id))
}
export function labelFor(a:Subject[],all:Subject[]){
 return !a.length?'Unassigned':a.length===all.length?'All Subjects':a.map(s=>s.name).join(' + ')
}
export function examFields(data:FormData){
 const subjectIds=data.getAll('subjects').map(String);
 const syllabusTopics=String(data.get('topics')??'').split('\n').map(x=>x.trim()).filter(Boolean);
 return {subjectIds,subjectId:subjectIds[0]??'',syllabusTopics}
}
export function ExamSubjects({subjects,initial}:{subjects:Subject[],initial:string[]}){
 const [ids,setIds]=useState(initial);
 const [open,setOpen]=useState(false);
 const chosen=subjects.filter(s=>ids.includes(s.id));
 return <div className="grid min-w-0 content-start gap-1">
  <label htmlFor="learning-exSubject" className="text-sm font-medium">Subject</label>
  {chosen.map(s=><input type="hidden" name="subjects" value={s.id} key={s.id}/>)}
  <Button type="button" variant="outline" id="learning-exSubject" aria-expanded={open} onClick={()=>setOpen(!open)} className="min-w-0 w-full justify-between">
    <span className="truncate">{labelFor(chosen,subjects)}</span><ChevronDown/>
  </Button>
  {open&&<div role="group" aria-label="Exam subjects" className="rounded-lg border border-[var(--border-subtle)] p-1 max-h-48 overflow-auto">
   {subjects.map(s=><div key={s.id} className="flex gap-2 items-center p-2 text-sm">
    <Checkbox id={'exam-choice-'+s.id} checked={ids.includes(s.id)} onCheckedChange={v=>setIds(old=>v?[...old,s.id]:old.filter(id=>id!==s.id))}/>
    <label htmlFor={'exam-choice-'+s.id} style={{display:'block',cursor:'pointer',flex:1}}>{s.name}</label>
   </div>)}
   {!subjects.length&&<span>No subjects yet</span>}
  </div>}
 </div>
}
export function Topics({topics=[]}:{topics?:string[]}){
 return <label className="grid gap-1 text-sm sm:col-span-2">Syllabus topics
  <textarea name="topics" rows={3} defaultValue={topics.join('\n')} placeholder="Enter one topic per line" className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-sm placeholder:text-[var(--text-muted)]"/>
 </label>
}
