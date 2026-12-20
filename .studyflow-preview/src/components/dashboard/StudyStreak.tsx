import {Flame} from 'lucide-react'
import {useMemo} from 'react'
import {focusCredits} from '../../utils/focusCredits'
import {localDay} from '../../domain/dateTime'
import type {FocusHistoryItem} from '../../types/studyflow'

export function StudyStreak({today,history,zone,active}:{today:string,history:FocusHistoryItem[],zone:string,active:boolean}){
  const {count,days}=useMemo(()=>{
    const seen=new Set(history.flatMap(log=>focusCredits(log,zone).filter(c=>c.seconds>0).map(c=>c.day)))
    if(active)seen.add(today)
    const date=new Date(today+'T12:00:00')
    const back=(n:number)=>new Date(date.getFullYear(),date.getMonth(),date.getDate()-n,12)
    let count=0
    const offset=seen.has(today)?0:1
    while(seen.has(localDay(back(offset+count))))count++
    const days=Array.from({length:7},(_,i)=>{
      const day=back(6-i)
      return {label:day.toLocaleDateString(undefined,{weekday:'narrow'}),full:day.toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'}),studied:seen.has(localDay(day))}
    })
    return {count,days}
  },[history,today,zone,active])
  return <><div className="metric-caption"><Flame/>Current study streak</div>
    <div className="metric-number">{count} <small>{count===1?'day':'days'}</small></div>
    <div className="metric-foot streak-week" aria-label="Last seven days">{days.map(d=><span key={d.full}
     title={d.full+(d.studied?' · Studied':' · No focus time')} data-studied={d.studied}>{d.label}</span>)}</div></>
}
