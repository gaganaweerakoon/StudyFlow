import React, {useEffect, useState} from 'react';
import {Check, Play, Plus, X, Pencil, Pause, BellOff, Timer, ChevronRight} from 'lucide-react';
import {useCompanion} from './CompanionContext';
import {readPlan, isSystemEntry, type PhoneEntry} from './phonePlan';

export const PLAN_KEY='studyflow.phone.plan.v1';
const SAVER_KEY='studyflow.phone.saver';
const styles=['Minimal','Flip','Breathing'];
type AppRow={id:string;name:string};
type QuietState={granted:boolean;enabled:boolean;allowed:string[]};
interface Quiet {state():string;apps():string;enable(value:boolean):void;request():void;exception(id:string,on:boolean):void;keepAwake(on:boolean):void}
const bridge=()=> (window as Window & {StudyFlowQuiet?:Quiet}).StudyFlowQuiet;
const readQuiet=():QuietState=>JSON.parse(bridge()?.state()||'{"enabled":false,"granted":false,"allowed":[]}');

export function LocalBoard({date,calendar=false}:{date:string;calendar?:boolean}){
  const {focus,startCustomFocus,setActiveTab,connection}=useCompanion();
  const [plan,setPlan]=useState<PhoneEntry[]|null>(()=>{try{return readPlan(localStorage.getItem(PLAN_KEY))}catch{return null}});
  const [draft,edit]=useState<PhoneEntry|null>(null);
  const [task,input]=useState('');
  const [error,warn]=useState('');
  const [duration,choose]=useState(25);
  const idle=['idle','completed'].includes(focus.phase);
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
    return <div className="sf-row" key={p.id}>
      <button className="sf-icon" aria-label={(p.done?'Reopen ':'Complete ')+p.label} aria-pressed={p.done}
        onClick={()=>save(plan!.map(v=>v.id===p.id?{...v,done:!v.done}:v))}>
        <span className="sf-box">{p.done&&<Check size={15}/>}</span></button>
      <button className="sf-label" onClick={()=>edit(p)}><span style={{textDecoration:p.done?'line-through':'none'}}>{p.label}</span>
      {p.time&&<small>{p.date!==date?p.date+' · ':''}{p.time} · {p.minutes} min</small>}</button>
      <button className="sf-icon" aria-label={'Edit '+p.label} onClick={()=>edit(p)}><Pencil size={15}/></button>
      {!p.done&&<button className="sf-icon" disabled={!idle} aria-label={'Start '+p.label} onClick={()=>startCustomFocus(p.label,p.time?p.minutes:duration)}><Play size={17}/></button>}
    </div>
  }
  return <div className="sf-board">
    {!calendar&&idle&&<section className="sf-panel sf-quick">
      <div className="sf-row"><Timer size={19}/><strong>Quick timer</strong><span style={{marginLeft:'auto'}}>On device</span></div>
      <div className="sf-digits">{duration}:00</div>
      <div className="sf-tabs">{[15,25,45,60].map(m=><button key={m} aria-pressed={m===duration} onClick={()=>choose(m)}>{m}m</button>)}</div>
      <button className="sf-primary" onClick={()=>startCustomFocus('Focus',duration)}><Play size={17}/> Start focus</button>
    </section>}
    {!calendar&&!idle&&<button className="sf-primary" onClick={()=>setActiveTab('focus')}>Return to {focus.sessionTitle}<ChevronRight size={18}/></button>}
    <section className="sf-panel">
      <div className="sf-row"><strong>{calendar?'Phone sessions':'Upcoming sessions'}</strong>
        <button style={{marginLeft:'auto'}} className="sf-icon" aria-label="Plan a session" onClick={()=>edit(fresh('','09:00'))}><Plus size={21}/></button></div>
      {sessions.length===0?<button className="sf-link" onClick={()=>edit(fresh('','09:00'))}>Plan a session</button>:sessions.slice(0,calendar?undefined:3).map(row)}
      {!calendar&&sessions.length>3&&<details><summary>More sessions ({sessions.length-3})</summary>{sessions.slice(3).map(row)}</details>}
    </section>
    {!calendar&&<section className="sf-panel">
      <div className="sf-row"><strong>Tasks</strong><small>{tasks.filter(p=>p.done).length} / {tasks.length}</small></div>
      <form className="sf-row" onSubmit={e=>{e.preventDefault();if(task.trim()&&save([...plan,fresh(task.trim(),'')]))input('')}}>
        <input aria-label="New task" maxLength={100} placeholder="Add a task" value={task} onChange={e=>input(e.target.value)}/>
        <button className="sf-icon" aria-label="Save task" disabled={!task.trim()}><Plus size={21}/></button></form>
      {tasks.filter(p=>!p.done).map(row)}
      {tasks.some(p=>p.done)&&<details><summary>Completed</summary>{tasks.filter(p=>p.done).map(row)}</details>}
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

export function QuietSettings(){
  const {setPermission,permissions}=useCompanion();
  const [state,set]=useState(readQuiet);
  const [apps,show]=useState<AppRow[]>([]);
  const [query,search]=useState('');
  const refresh=()=>set(readQuiet());
  useEffect(()=>{window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
    return ()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)}},[]);
  if (!bridge() && permissions.notifications) return null;
  return <section className="sf-panel">
    {bridge() && <>
    <div className="sf-row"><BellOff size={18}/><strong>Quiet focus</strong></div>
    <small>During timed focus, Android snoozes new dismissible alerts until the planned end. Calls and alarms stay available. A banner may appear before snoozing. Earlier snoozes can last past a pause or early finish.</small>
    {!state.granted?<><small>Notification access is optional. StudyFlow checks app and category locally without storing message text.</small><button className="sf-link" onClick={()=>bridge()?.request()}>Allow notification access</button></>:
      <label className="sf-row">Quiet notifications<input type="checkbox" checked={state.enabled} onChange={e=>{bridge()?.enable(e.target.checked);refresh()}}/></label>}
    <details onToggle={e=>{if(e.currentTarget.open)show((JSON.parse(bridge()?.apps()||'[]') as AppRow[]).sort((a,b)=>a.name.localeCompare(b.name)))}}>
      <summary>Allowed apps</summary><input type="search" value={query} placeholder="Find an app" aria-label="Find an app" onChange={e=>search(e.target.value)}/>
      {apps.filter(a=>(a.name+' '+a.id).toLowerCase().includes(query.trim().toLowerCase())).map(a=>
        <label className="sf-row" key={a.id}><span className="sf-label">{a.name}</span><input type="checkbox" checked={state.allowed.includes(a.id)}
          onChange={e=>{bridge()?.exception(a.id,e.target.checked);refresh()}}/></label>)}
    </details>
    </>}
    {!permissions.notifications&&<button className="sf-link" onClick={()=>setPermission('notifications',true)}>Enable live timer notifications</button>}
  </section>
}

export function Saver({digits}:{digits:string}){
  const {focus,pauseFocus,resumeFocus,setFocusFullScreen,pcMirrorReadOnly}=useCompanion();
  const [style,select]=useState(()=>localStorage.getItem(SAVER_KEY)||styles[0]);
  useEffect(()=>{
    const display=(window as Window & {StudyFlowDisplay?:Pick<Quiet,'keepAwake'>}).StudyFlowDisplay ?? bridge();
    display?.keepAwake(true);
    return ()=>display?.keepAwake(false);
  },[]);
  return <section className={'sf-saver sf-'+style} role="dialog" aria-label="Focus screensaver">
    <div className="sf-row"><div className="sf-tabs" style={{flex:1}}>{styles.map(s=><button key={s} aria-pressed={s===style} onClick={()=>{select(s);localStorage.setItem(SAVER_KEY,s)}}>{s}</button>)}</div>
    <button className="sf-icon" aria-label="Exit screensaver" onClick={()=>setFocusFullScreen(false)}><X/></button></div>
    <div style={{textAlign:'center'}}><p>{focus.sessionTitle}</p><div className="sf-clock">{digits.split(':').map((d,i)=><React.Fragment key={i}>{i>0&&':'}<span key={d}>{d}</span></React.Fragment>)}</div></div>
    <div className="sf-row" style={{justifyContent:'center'}}>{focus.phase==='focus'||focus.phase==='paused'?<button disabled={pcMirrorReadOnly} className="sf-link" onClick={focus.phase==='focus'?pauseFocus:resumeFocus}>{focus.phase==='focus'?<><Pause size={18}/> Pause</>:<><Play size={18}/> Resume</>}</button>:<button className="sf-link" onClick={()=>setFocusFullScreen(false)}>Timer controls</button>}</div>
  </section>
}
