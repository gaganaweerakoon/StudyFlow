import {usePhone} from '../shell/usePhone'
import {useLayoutEffect,useRef,type CSSProperties} from 'react'
import {AlertCircle,Bell,CheckCircle2,Clock,Coffee,Edit3,Moon,Play,Plus,Repeat,RotateCcw,Search,X} from 'lucide-react'
import {Badge} from '../ui/badge'
import {Button} from '../ui/button'
import {Progress} from '../ui/progress'
import {Tabs,TabsList,TabsTrigger} from '../ui/tabs'
import type {StudySession,Subject} from '../../types/studyflow'
import {formatHourLabel} from '../../utils/studyLogic'
import {layoutCalendarDay} from '../../utils/calendarLayout'
import {addDays,formatDurationCompact,formatFullDate,getWeekStart,isStudyBlock,parseIso,WEEKDAY_SHORT,type AgendaStatusFilter} from './plannerHelpers'

type Group={date:string;sessions:StudySession[];studyHours:number}
type CalendarProps={
  anchor:string;today:string;subjects:Subject[];selected:string|null
  inspect:(id:string)=>void;create:(date:string)=>void
}
function statusMark(session:StudySession){
  if(session.status==='completed') return <CheckCircle2/>
  if(session.status==='missed') return <AlertCircle/>
  if(session.blockType==='sleep') return <Moon/>
  if(!isStudyBlock(session)) return <Coffee/>
  return <Clock/>
}
function Status({session}:{session:StudySession}){
  return <Badge className="pv-status" variant="secondary" data-status={session.status}>
    {statusMark(session)}{session.status}
  </Badge>
}
function courseStyle(session:StudySession,subject?:Subject){
  return {'--pv-color':isStudyBlock(session)?subject?.color||'var(--accent)':'var(--text-secondary)'} as CSSProperties
}
function subjectName(session:StudySession,subject?:Subject){
  return isStudyBlock(session)?subject?.name||'Unassigned':session.blockType==='sleep'?'Sleep':'Free time'
}

export function DaySummary({planned,completed,count,add,label}:{planned:number;completed:number;count:number;add:()=>void;label:string}){
  const pct=planned?Math.min(100,Math.round(completed/planned*100)):0
  return <div className="pv-summary">
    <div><b>{formatDurationCompact(planned)}</b> planned <span>·</span> {count} {count===1?'block':'blocks'}</div>
    <div className="pv-completion">
      <Progress value={pct} aria-label="Daily study completion"/>
      <b>{pct}%</b> complete
    </div>
    <Button size="icon-sm" variant="ghost" onClick={add} aria-label={label} title={label}><Plus/></Button>
  </div>
}

export function DayEvent({session,subject,from,to,continued,height,alarm}:{
  session:StudySession;subject?:Subject;from:number;to:number;continued:boolean;height:number;alarm:boolean
}){
  return <div aria-hidden="true" className="pv-event pointer-events-none" data-size={height<38?'xs':height<74?'sm':'lg'}>
    <div className="pv-event-body">
      <strong>{session.title}</strong>
      <span className="pv-time">{formatHourLabel(from)} – {formatHourLabel(to%24)}{continued?' · Continued':''}<small> · {subject?.code||subjectName(session,subject)}</small></span>
      <span className="pv-context">{[subjectName(session,subject),formatDurationCompact(to-from),session.location].filter(Boolean).join(' · ')}</span>
    </div>
    <div className="pv-marks">{alarm&&<Bell size={14}/>}{session.recurring&&<Repeat size={14}/>}<Status session={session}/></div>
  </div>
}

export function BlockDots({blocks,subjects}:{blocks:ReturnType<typeof layoutCalendarDay>;subjects:Subject[]}){
  return <i aria-hidden="true">{blocks.slice(0,3).map(({session},index)=>
    <span key={index} style={{background:subjects.find(s=>s.id===session.subjectId)?.color || 'currentColor'}}/>
  )}</i>
}

export function MonthGrid({anchor,today,subjects,selected,inspect,create,openDay,sessions,visible}:CalendarProps&{
  openDay:(date:string)=>void;sessions:StudySession[];visible:StudySession[]
}){
  const phone=usePhone()
  const month=anchor.slice(0,7)
  const start=getWeekStart(month+'-01')
  const count=addDays(start,35).startsWith(month)?42:35
  const region=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const grid=region.current
    const day=grid?.querySelector<HTMLElement>('[data-anchor=true]')
    if(!grid||!day)return
    const rect=day.getBoundingClientRect(), box=grid.getBoundingClientRect()
    if(rect.top<box.top+32||rect.bottom>box.bottom||rect.left<box.left||rect.right>box.right)
      day.scrollIntoView({block:'nearest',inline:'nearest'})
  },[anchor])
  return <div ref={region} tabIndex={0} role="region" aria-label="Month dates" className="planner-month">
    <div className="pv-weekdays">{WEEKDAY_SHORT.map(d=><span key={d}>{d}</span>)}</div>
    <div className="pv-month-grid" style={{gridTemplateRows:'repeat('+count/7+',minmax(102px,1fr))'}}>
      {Array.from({length:count},(_,index)=>{
        const date=addDays(start,index), name=formatFullDate(date),outside=!date.startsWith(month)
        const blocks=outside?[]:layoutCalendarDay(visible,date)
        const hours=outside?0:layoutCalendarDay(sessions,date).reduce((sum,b)=>sum+(isStudyBlock(b.session)?b.to-b.from:0),0)
        if(phone) return <button type="button" key={date} className="phone-date"
          data-anchor={anchor===date} data-outside={outside} aria-current={today===date?'date':undefined}
          aria-label={'Open '+name+' in Day view'+(blocks.length?' · '+blocks.length+(blocks.length===1?' block':' blocks'):'')}
          onClick={()=>openDay(date)}>
          <b>{parseIso(date).getDate()}</b>
          <BlockDots blocks={blocks} subjects={subjects}/>
        </button>
        return <div key={date} className="pv-cell" data-compact={blocks.length>2} data-outside={outside} data-anchor={anchor===date} data-today={today===date}>
          <div className="pv-cell-head">
            <button className="pv-date" aria-label={'Open '+name+' in Day view'} aria-current={today===date?'date':undefined}
              title={name} onClick={()=>openDay(date)}>{parseIso(date).getDate()}</button>
            {hours>0&&<span title="Total planned study time">{Number(hours.toFixed(1))}h</span>}
            {!outside&&<Button variant="ghost" size="icon-xs" className="pv-add" aria-label={'Schedule on '+date}
              title={'Schedule on '+name} onClick={()=>create(date)}><Plus/></Button>}
          </div>
          {blocks.slice(0,3).map(({session,from,to,continued})=>{
            const subject=subjects.find(s=>s.id===session.subjectId)
            const hint=[session.title,subjectName(session,subject),name,formatHourLabel(from)+' – '+formatHourLabel(to%24),session.status].join(' · ')
            return <button key={session.id+String(continued)} className="pv-chip" style={courseStyle(session,subject)}
              title={hint} aria-label={hint} aria-pressed={selected===session.id} onClick={()=>inspect(session.id)}>
              {session.status!=='upcoming'||!isStudyBlock(session)?statusMark(session):null}
              <span>{session.title}</span><small>{isStudyBlock(session)?subject?.code||'Study':session.blockType==='sleep'?'Sleep':'Free'}</small>
            </button>
          })}
          {blocks.length>3&&<button className="pv-more" onClick={()=>openDay(date)}>+{blocks.length-3} more</button>}
        </div>
      })}
    </div>
  </div>
}

type AgendaProps=CalendarProps&{
  groups:Group[];query:string;search:(value:string)=>void;scope:'all'|'week';setScope:(scope:'all'|'week')=>void
  status:AgendaStatusFilter;setStatus:(status:AgendaStatusFilter)=>void
  reset:()=>void;start:(id:string)=>void;edit:(session:StudySession)=>void
}
export function Agenda({anchor,today,subjects,selected,inspect,create,groups,query,search,scope,setScope,status,setStatus,reset,start,edit}:AgendaProps){
  const list=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{
    const region=list.current
    if(!region)return
    if(query||status!=='all'){region.scrollTop=0;return}
    const date=Array.from(region.querySelectorAll<HTMLElement>('[data-date]')).find(el=>(el.dataset.date??'')>=anchor)
    region.scrollTop=date?date.offsetTop:region.scrollHeight
  },[anchor,scope,query,status,groups])
  return <div className="pv-agenda">
    <div className="pv-filters">
      <div className="pv-search"><Search size={15}/>
        <input ref={input} type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Search sessions, subjects, rooms…" aria-label="Search scheduled sessions"/>
        {query&&<Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={()=>{search('');input.current?.focus()}}><X/></Button>}
      </div>
      <Tabs value={scope} onValueChange={v=>setScope(v as 'week'|'all')}>
        <TabsList aria-label="Agenda date range">
          <TabsTrigger value="all">All dates</TabsTrigger><TabsTrigger value="week">This week</TabsTrigger>
        </TabsList>
      </Tabs>
      <Tabs value={status} onValueChange={v=>setStatus(v as AgendaStatusFilter)}>
        <TabsList aria-label="Agenda status">
          {(['all','upcoming','completed','missed'] as const).map(key=><TabsTrigger key={key} value={key} className="capitalize">{key}</TabsTrigger>)}
        </TabsList>
      </Tabs>
    </div>
    {!groups.length?<div className="pv-empty">
      <h3>No matching sessions</h3><p>Try a different filter or schedule a new block.</p>
      <Button variant="outline" onClick={reset}><RotateCcw/> Reset filters</Button>
      <Button className="pl-create" onClick={()=>create(anchor)}><Plus/> Schedule Block</Button>
    </div>:<div ref={list} className="pv-list" role="region" tabIndex={0} aria-label="Agenda sessions">
      {groups.map(group=><div key={group.date} data-date={group.date}>
        <div className="pv-group" data-today={group.date===today}>
          <h3>{group.date===today&&'Today · '}{formatFullDate(group.date)}</h3>
          <span>{group.sessions.length} {group.sessions.length===1?'block':'blocks'} · {formatDurationCompact(group.studyHours)} study</span>
        </div>
        {group.sessions.map(s=>{
          const sub=subjects.find(x=>x.id===s.subjectId), end=s.startHour+s.durationHours
          return <div key={s.id} className="pv-row" data-selected={s.id===selected} style={courseStyle(s,sub)}>
            <button className="pv-inspect" onClick={()=>inspect(s.id)}>
              <span className="pv-when"><b>{formatHourLabel(s.startHour)}</b><span>{formatHourLabel(end%24)}{end>24?' (+1)':''}</span></span>
              <span className="pv-description"><strong>{s.title}</strong>
                <span>{[subjectName(s,sub),formatDurationCompact(s.durationHours),s.location].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
            <Status session={s}/>
            <div className="pv-actions">
              {isStudyBlock(s)&&s.status!=='completed'&&<Button variant="ghost" size="icon-sm" title="Start focus" aria-label={'Start focus for '+s.title} onClick={()=>start(s.id)}><Play/></Button>}
              <Button variant="ghost" size="icon-sm" title="Edit session" aria-label={'Edit '+s.title} onClick={()=>edit(s)}><Edit3/></Button>
            </div>
          </div>
        })}
      </div>)}
    </div>}
  </div>
}
