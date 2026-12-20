import {useLayoutEffect, useMemo, useRef, useState} from 'react'
import {ChevronLeft, ChevronRight} from 'lucide-react'
import {Card} from '../ui/card'
import {Button} from '../ui/button'
import {addDays, addMonths, formatFullDate, formatMonthYear, getWeekdayIndex, getWeekStart, parseIso, WEEKDAY_SHORT} from './plannerHelpers'

type NavigatorProps = {
  anchor: string
  today: string
  showWeek: boolean
  pick: (iso:string)=>void
}

// Browsing months leaves the main planner alone until a date is chosen.
export function PlannerNavigator({anchor,today,showWeek,pick}:NavigatorProps) {
  const [cursor,setCursor]=useState(anchor)
  const grid=useRef<HTMLDivElement>(null)
  const pendingFocus=useRef(false)
  useLayoutEffect(()=>setCursor(anchor),[anchor])
  useLayoutEffect(()=>{
    if(pendingFocus.current){
      pendingFocus.current=false
      grid.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
    }
  },[cursor])
  const month=cursor.slice(0,7)
  const dates=useMemo(()=>{
    const first=getWeekStart(month+'-01')
    const count = addDays(first,35).startsWith(month) ? 42 : 35
    return Array.from({length:count},(_,i)=>{
      const iso=addDays(first,i)
      return {iso,num:parseIso(iso).getDate(),name:formatFullDate(iso)}
    })
  },[month])
  const start=getWeekStart(anchor)
  const end=addDays(start,6)
  return <Card role="region" aria-label="Calendar navigator" className="pl-nav">
    <div className="pl-month-bar">
      <h2 aria-live="polite">{formatMonthYear(cursor)}</h2>
      <Button variant="ghost" size="icon-sm" aria-label="Browse previous month" onClick={()=>setCursor(addMonths(cursor,-1))}><ChevronLeft/></Button>
      <Button variant="ghost" size="icon-sm" aria-label="Browse next month" onClick={()=>setCursor(addMonths(cursor,1))}><ChevronRight/></Button>
    </div>
    <div className="pl-dates" ref={grid} role="group" aria-label="Choose a date">
      {WEEKDAY_SHORT.map((day,i)=><span key={i} title={day}>{day.slice(0,2)}</span>)}
      {dates.map(({iso,num,name})=><Button key={iso} variant="ghost" size="sm"
        aria-label={name} aria-current={iso===today?'date':undefined}
        aria-pressed={anchor===iso} tabIndex={iso===cursor?0:-1}
        data-outside={!iso.startsWith(month)} data-range={showWeek && iso>=start && iso<=end}
        onClick={()=>{ setCursor(iso);pick(iso) }}
        onKeyDown={event=>{
          const offset:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-getWeekdayIndex(iso),End:6-getWeekdayIndex(iso)}
          let next:string
          if(event.key==='PageDown'||event.key==='PageUp') next=addMonths(iso,event.key==='PageUp'?-1:1)
          else if(Object.hasOwn(offset,event.key)) next=addDays(iso,offset[event.key])
          else return
          event.preventDefault()
          if(next!==iso){pendingFocus.current=true;setCursor(next)}
        }}>{num}</Button>)}
    </div>
  </Card>
}
