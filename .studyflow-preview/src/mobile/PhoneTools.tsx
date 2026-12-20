import {pendingFocusReviews} from '../companion/offlineFocus';
import {SharedStudy} from '../sync/SharedStudy';
import React, {useEffect, useState} from 'react';
import {Check, Play, Plus, X, CalendarClock, CircleCheck, Pause, Timer, ChevronRight} from 'lucide-react';
import {useCompanion} from './CompanionContext';
import {readPlan, isSystemEntry, type PhoneEntry} from './phonePlan';

export const PLAN_KEY='studyflow.phone.plan.v1';
const SAVER_KEY='studyflow.phone.saver';
const styles=['Minimal','Flip','Breathing','AMOLED'];
export function saverStyle(){
  try {
    const saved=localStorage.getItem(SAVER_KEY);
    if(saved && styles.includes(saved)) return saved;
  } catch { /* Storage can be unavailable in a restricted WebView. */ }
  return styles[0];
}
export function LocalBoard({date,calendar=false}:{date:string;calendar?:boolean}){
  const {study,reviewOwner,focus,startCustomFocus,setActiveTab,connection}=useCompanion();
  const [plan,setPlan]=useState<PhoneEntry[]|null>(()=>{try{return readPlan(localStorage.getItem(PLAN_KEY))}catch{return null}});
  const [draft,edit]=useState<PhoneEntry|null>(null);
  const [task,input]=useState('');
  const [error,warn]=useState('');
  const [duration,choose]=useState(25);
  const idle=['idle','completed'].includes(focus.phase);
  let reviews: ReturnType<typeof pendingFocusReviews> | undefined;
  try { reviews = reviewOwner ? pendingFocusReviews(reviewOwner) : [] } catch { /* preserve unreadable records */ }
  if (!plan) return <p role="alert">Unable to read the phone plan. Saved data was left intact.</p>;
  const save=(next:PhoneEntry[])=>{
    try { localStorage.setItem(PLAN_KEY,JSON.stringify(next));setPlan(next);warn('');window.dispatchEvent(new Event('phone-plan'));return true }
    catch {warn('Could not save. Check available device storage.');return false}
  };
  const fresh=(label:string,time:string)=>({label,time,id:crypto.randomUUID(),done:false,date,minutes:duration});
  const sessions=plan.filter(p=>p.time && (calendar?p.date===date:p.date>=date))
    .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
  const tasks=plan.filter(p=>!p.time);
  function row(p:PhoneEntry){
    return <div className="sf-row sf-entry" key={p.id}>
      <button className="sf-icon" aria-label={(p.done?'Reopen ':'Complete ')+p.label} aria-pressed={p.done}
        onClick={()=>save(plan!.map(v=>v.id===p.id?{...v,done:!v.done}:v))}>
        <span className="sf-box">{p.done&&<Check size={15}/>}</span></button>
      <button className="sf-label" aria-label={'Edit '+p.label} onClick={()=>edit(p)}><span style={{textDecoration:p.done?'line-through':'none'}}>{p.label}</span>
      {p.time&&<small>{p.date!==date?p.date+' · ':''}{p.time} · {p.minutes} min</small>}</button>
      {!p.done&&<button className="sf-icon" disabled={!idle} aria-label={'Start '+p.label} onClick={()=>startCustomFocus(p.label,p.time?p.minutes:duration)}><Play size={17}/></button>}
    </div>
  }
  return <div className="sf-board">
    {!calendar && !reviews && <p role="alert">Phone Focus records need storage recovery.</p>}
    {!calendar && !!reviews?.length && <details className="sf-panel">
      <summary>Review phone Focus sessions ({reviews.length})</summary>
      <p>Windows kept control. These phone records are saved separately and have no automatic credit.
        Compare them with Windows History before correcting any missing time.</p>
      {reviews.map(row => <p key={row.id}>{row.title} · {new Date(row.startedAt).toLocaleString()}
        {' – '}{new Date(row.endedAt).toLocaleString()} · {row.elapsedSeconds} active seconds</p>)}
    </details>}
    {!calendar&&study&&<SharedStudy client={study}/>}
    {!calendar&&idle&&<section className="sf-panel sf-quick">
      <div className="sf-row"><Timer size={17}/><strong>Quick focus</strong></div>

      <div className="sf-tabs">{[15,25,45,60].map(m=><button key={m} aria-pressed={m===duration} onClick={()=>choose(m)}>{m}m</button>)}</div>
      <button className="sf-primary" aria-label="Start focus" onClick={()=>startCustomFocus('Focus',duration)}><Play size={17}/> Start {duration}m focus</button>
    </section>}
    {!calendar&&!idle&&<button className="sf-primary" onClick={()=>setActiveTab('focus')}>Return to {focus.sessionTitle}<ChevronRight size={18}/></button>}
    <section className="sf-list">
      <div className="sf-row sf-heading"><strong>{calendar?'Phone sessions':'Upcoming sessions'}</strong>
        {sessions.length>0&&<button style={{marginLeft:'auto'}} className="sf-icon" aria-label="Plan a session" onClick={()=>edit(fresh('','09:00'))}><Plus size={21}/></button>}</div>
      {sessions.length===0?<button className="sf-empty" aria-label="Plan a session" onClick={()=>edit(fresh('','09:00'))}>
        <CalendarClock size={18}/><span>{calendar?'Nothing scheduled':'No upcoming sessions'}</span>
        <b>Plan a session</b></button>:sessions.slice(0,calendar?undefined:3).map(row)}
      {!calendar&&sessions.length>3&&<details><summary>More sessions ({sessions.length-3})</summary>{sessions.slice(3).map(row)}</details>}
    </section>
    {!calendar&&<section className="sf-list">
      <div className="sf-row sf-heading"><strong>Tasks</strong>{tasks.length>0&&<span>· {tasks.filter(p=>!p.done).length} left</span>}</div>
      <form className="sf-row sf-add" onSubmit={e=>{e.preventDefault();if(task.trim()&&save([...plan,fresh(task.trim(),'')]))input('')}}>
        <input aria-label="New task" maxLength={100} placeholder="Add a task" value={task} onChange={e=>input(e.target.value)}/>
        <button className="sf-icon" aria-label="Save task" disabled={!task.trim()}><Plus size={21}/></button></form>
      {tasks.length===0&&<div className="sf-empty"><CircleCheck size={18}/>All clear for today</div>}
      {tasks.filter(p=>!p.done).map(row)}
      {tasks.some(p=>p.done)&&<details><summary>Completed ({tasks.filter(p=>p.done).length})</summary>{tasks.filter(p=>p.done).map(row)}</details>}
    </section>}
    {!calendar&&<small>Tasks and planned sessions stay on this phone.{connection.isPaired?' Your PC schedule is separate.':''}</small>}
    {draft&&<div className="sf-veil"><form role="dialog" aria-modal="true" aria-label="Edit plan" className="sf-sheet" onSubmit={e=>{
      e.preventDefault();if(!draft.label.trim())return;
      const value={...draft,label:draft.label.trim()};
      if(save([...plan.filter(v=>v.id!==draft.id),value]))edit(null);
    }}>
      <div className="sf-row"><strong>{draft.time?'Plan a session':'Edit task'}</strong><button type="button" className="sf-icon" style={{marginLeft:'auto'}} aria-label="Close" onClick={()=>edit(null)}><X/></button></div>
      <input autoFocus aria-label="Title" placeholder="What will you study?" required maxLength={100} value={draft.label} onChange={e=>edit({...draft,label:e.target.value})}/>
      {draft.time&&<><label>Date<input type="date" required value={draft.date} onChange={e=>edit({...draft,date:e.target.value})}/></label>
      <label>Start<input type="time" required value={draft.time} onChange={e=>{if(e.target.value)edit({...draft,time:e.target.value})}}/></label>
      <label>Minutes<input type="number" min={1} max={600} required value={draft.minutes||''} onChange={e=>edit({...draft,minutes:Number(e.target.value)})}/></label></>}
      <button className="sf-primary" disabled={!draft.label.trim()}>Save</button>
      {plan.some(v=>v.id===draft.id)&&<button type="button" className="sf-link" onClick={()=>{if(save(plan.filter(p=>p.id!==draft.id)))edit(null)}}>Delete</button>}
      {error&&<p role="alert">{error}</p>}
    </form></div>}
    {!draft&&error&&<p role="alert">{error}</p>}
  </div>
}

export function UsageList(){
  const {screenTimeTab,todayScreenTimeApps,sessionScreenTimeApps}=useCompanion();
  const list=[...(screenTimeTab==='today'?todayScreenTimeApps:sessionScreenTimeApps)].sort((a,b)=>b.minutes-a.minutes);
  const other=(a:typeof list[number])=>isSystemEntry(a)||a.minutes<1;
  const total=list.reduce((n,a)=>n+a.minutes,0);
  const duration=(n:number)=>n<1?'<1m':(n>=60?Math.floor(n/60)+'h ':'')+Math.floor(n%60)+'m';
  const row=(a:typeof list[number])=><div key={a.id} className="sf-row"><div className="sf-label">{a.name}
    <div className="sf-meter"><i style={{width:(100*a.minutes/Math.max(1,total))+'%'}}/></div></div><small>{duration(a.minutes)}</small></div>;
  return <div><div className="sf-digits">{duration(total)}</div>{list.filter(a=>!other(a)).map(row)}
    {list.some(other)&&<details><summary>Other · {duration(list.filter(other).reduce((n,a)=>n+a.minutes,0))}</summary>{list.filter(other).map(row)}</details>}</div>
}

export function TimerNotifications(){
  const {setPermission,permissions}=useCompanion();
  if (permissions.notifications) return null;
  return <button className="sf-link" onClick={()=>setPermission('notifications',true)}>Enable live timer notifications</button>
}

export function Saver({digits,progress}:{digits:string;progress:number}){
  const {focus,pauseFocus,resumeFocus,setFocusFullScreen,pcMirrorReadOnly}=useCompanion();
  const [style,select]=useState(saverStyle);
  useEffect(()=>{
    const display=(window as Window & {StudyFlowDisplay?:{keepAwake(on:boolean):void}}).StudyFlowDisplay;
    display?.keepAwake(true);
    return ()=>display?.keepAwake(false);
  },[]);
  function choose(next:string){
    select(next);
    try { localStorage.setItem(SAVER_KEY,next) } catch { /* Keep the active selection in memory. */ }
  }
  const canPause=focus.phase==='focus'||focus.phase==='paused';
  return <section className={'sf-saver sf-'+style} role="dialog" aria-label="Focus screensaver">
    <button className="sf-link sf-exit" aria-label="Exit screensaver" onClick={()=>setFocusFullScreen(false)}>
      <X size={18}/> Exit
    </button>
    <div className="sf-readout">
      <p>{focus.sessionTitle}</p>
      <div className="sf-clock" data-long={digits.length>6}>
        {digits.split(':').map((d,i)=><React.Fragment key={i}>{i>0&&':'}<span key={d}>{d}</span></React.Fragment>)}
      </div>
      {style==='AMOLED'&&<div className="sf-meter"><i style={{width:progress*100+'%'}}/></div>}
    </div>
    <div className="sf-saver-controls">
      {canPause ? <button disabled={pcMirrorReadOnly} className="sf-link"
        onClick={focus.phase==='focus'?pauseFocus:resumeFocus}>
        {focus.phase==='focus'?<><Pause size={18}/> Pause</>:<><Play size={18}/> Resume</>}
      </button> : <button className="sf-link" onClick={()=>setFocusFullScreen(false)}>Timer controls</button>}
      <div className="sf-tabs" role="group" aria-label="Screensaver style">
        {styles.map(s=><button key={s} aria-pressed={s===style} onClick={()=>choose(s)}>{s}</button>)}
      </div>
    </div>
  </section>
}
