import React, {useState} from 'react';
import {CalendarDays,ChevronLeft,ChevronRight} from 'lucide-react';
import {Button} from '../ui/button';
import {localDay} from '../../domain/dateTime';

const format=(d:Date)=>d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
export function TaskDate({value,onChange}:{value:string,onChange:(date:string)=>void}){
  const selected=new Date(value+'T12:00:00');
  const [month,setMonth]=useState<Date|null>(null);
  const trigger=React.useRef<HTMLButtonElement>(null);
  const popup=React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(()=>{if(month&&!popup.current?.open) popup.current?.showModal()},[month]);
  function close(){popup.current?.close();setMonth(null);trigger.current?.focus()}
  function pick(d:Date){onChange(localDay(d));close()}
  function move(n:number){setMonth(new Date(month!.getFullYear(),month!.getMonth()+n,1,12))}
  const start=month?new Date(month.getFullYear(),month.getMonth(),1,12):new Date();
  const offset=(start.getDay()+6)%7;
  const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
  return <div onKeyDown={e=>{if(month&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}}}>
    <Button ref={trigger} id="work-taskDue" type="button" variant="outline" aria-haspopup="dialog" aria-expanded={!!month}
      className="w-full justify-between" style={{height:37,background:'var(--bg-surface-subtle)'}}
      onClick={()=>setMonth(selected)}>{format(selected)}<CalendarDays size={15}/></Button>
    <dialog ref={popup} className="task-date" aria-label="Choose due date"
      onCancel={e=>{e.preventDefault();e.stopPropagation();close()}}
      onClick={e=>{if(e.target===e.currentTarget)close()}}>
      {month&&<div>
      <div className="flex items-center justify-between">
        <button aria-label="Previous month" type="button" onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
        <strong aria-live="polite">{month.toLocaleDateString('en-US',{month:'long',year:'numeric'})}</strong>
        <button aria-label="Next month" type="button" onClick={()=>move(1)}><ChevronRight size={16}/></button>
      </div>
      <div className="grid grid-cols-7 text-center">
        {['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=><small key={day}>{day}</small>)}
        {Array.from({length:42},(_,i)=>{
          const d=new Date(start);d.setDate(1+i-offset);
          const key=localDay(d);
          return <button key={key} type="button" aria-label={format(d)} aria-pressed={key===value}
            aria-current={key===localDay()?'date':undefined} data-out={d.getMonth()!==month.getMonth()}
            onClick={()=>pick(d)}>{d.getDate()}</button>
        })}
      </div>
      <div className="flex gap-1 mt-1"><button type="button" onClick={()=>pick(new Date())}>Today</button>
        <button type="button" onClick={()=>pick(tomorrow)}>Tomorrow</button>
        <button type="button" className="ml-auto" onClick={close}>Close</button></div>
    </div>}
    </dialog>
  </div>
}
