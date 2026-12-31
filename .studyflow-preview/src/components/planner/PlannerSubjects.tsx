import type {CSSProperties} from 'react'
import type {Subject} from '../../types/studyflow'
import {Checkbox} from '../ui/checkbox'
import {Button} from '../ui/button'
import {Card} from '../ui/card'
import {Progress} from '../ui/progress'
import {ChevronDown} from 'lucide-react'

type FiltersProps={
  subjects:Subject[]
  hidden:Set<string>
  change:(hidden:Set<string>)=>void
  studyOnly:boolean
  setStudyOnly:(value:boolean)=>void
  progress:number
  summary:{
    subjectBreakdown:{subject:Subject,hours:number}[]
    totalStudyHours:number
    completedHours:number
  }
}

export function PlannerSubjects({subjects,hidden,change,studyOnly,setStudyOnly,progress,summary}:FiltersProps){
  const all=hidden.size===0
  const hours=new Map(summary.subjectBreakdown.map(row=>[row.subject.id,row.hours]))
  function isolate(id:string) {
    change(!hidden.has(id) && hidden.size===subjects.length-1 ? new Set() :
      new Set(subjects.filter(s=>s.id!==id).map(s=>s.id)))
  }
  return <Card className="pl-subjects" role="region" aria-label="Filter by subject">
    <div className="pl-subject-heading">
      <h2>Subjects</h2>
      <Button size="sm" variant="ghost" onClick={()=>change(all?new Set(subjects.map(s=>s.id)):new Set())}
        disabled={!subjects.length}>{all?'Clear all':'Show all'}</Button>
    </div>
    <div className="pl-subject-list">
      {subjects.map(sub=><div key={sub.id} className="pl-subject" style={{'--course':sub.color||'var(--accent)'} as CSSProperties}>
        <label title={sub.name}>
          <Checkbox checked={!hidden.has(sub.id)} aria-label={sub.name} onCheckedChange={checked=>{
            const next=new Set(hidden)
            if(checked) next.delete(sub.id)
            else next.add(sub.id)
            change(next)
          }}/>
          <span>{sub.name}</span>
        </label>
        <Button size="sm" variant="ghost" title={hidden.size===subjects.length-1&&!hidden.has(sub.id)?'Show all subjects':'Show only '+sub.name}
          aria-label={'Solo '+sub.name} aria-pressed={subjects.length>1 && !hidden.has(sub.id) && hidden.size===subjects.length-1}
          onClick={()=>isolate(sub.id)}>{hours.get(sub.id)??0}h</Button>
      </div>)}
    </div>
    <label className="pl-only"><Checkbox aria-label="Study blocks only" checked={studyOnly} onCheckedChange={value=>setStudyOnly(value===true)}/>Study blocks only</label>
    <details className="pl-load">
      <summary>
        <span>All study blocks <b>{progress}%</b><ChevronDown size={14}/></span>
        <Progress value={progress} aria-label="Weekly study completion"/>
        <small>{summary.completedHours}h marked done <span>{summary.totalStudyHours}h planned</span></small>
      </summary>
      {summary.subjectBreakdown.map(({subject,hours})=>{
        const pct=Math.round(hours/summary.totalStudyHours*100)
        return <button key={subject.id} onClick={()=>isolate(subject.id)} title={'Toggle solo for '+subject.name}
          style={{'--meter':subject.color} as CSSProperties}>
          <span>{subject.code}<b>{hours}h · {pct}%</b></span>
          <Progress value={pct} aria-label={subject.name+' allocation'}/>
        </button>
      })}
      {!summary.subjectBreakdown.length && <p>No study blocks scheduled for this week yet.</p>}
    </details>
  </Card>
}
