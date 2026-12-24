import { ArrowLeftRight, Download, ShieldCheck, X } from 'lucide-react';
import { SyncRow, rowTitle } from '../../companion/SyncRow';
import { useDateLocale } from './dateLocale';
import { Picker } from './Picker';
import {useEffect,useRef,useState} from 'react';
import type {Choice,Plan} from './client';
import { pcImportChoice } from '../../companion/protocol';
import { FirstSyncSummary, firstSyncAdditions } from '../../companion/FirstSyncSummary';

const labels={phone:'Keep phone',pc:'Keep Windows',merge:'Merge fields',both:'Keep both'};
function outcome(row:Plan['rows'][number],choice:Choice){
  if(choice==='pc'&&!row.pc)return 'Delete on this phone';
  if(choice==='phone'&&!row.phone)return 'Delete on Windows';
  return labels[choice];
}
function describe(value:unknown):string{
  if(value===undefined)return 'Absent';
  if(typeof value==='string'&&value.startsWith('data:'))return value.split(';',1)[0]+' · '+value.length+' encoded characters';
  if(Array.isArray(value))return value.map(describe).join('\n');
  if(value&&typeof value==='object')return Object.entries(value).map(([key,item])=>key+' = '+describe(item)).join('\n');
  return JSON.stringify(value);
}
function Difference({row}:{row:Plan['rows'][number]}){
  const fields=new Set([...Object.keys(row.phone??{}),...Object.keys(row.pc??{})]);
  return <details>
    <summary>Compare fields</summary>
    <small>{row.key}</small>
    {[...fields].map(field=>{
      const a=row.phone?.[field],b=row.pc?.[field];
      if(JSON.stringify(a)===JSON.stringify(b))return null;
      return <div key={field} style={{whiteSpace:'pre-wrap'}}>
        <strong>{field}</strong>
        <p>Phone · {describe(a)}</p>
        <p>Windows · {describe(b)}</p>
      </div>;
    })}
  </details>;
}
export function SyncReview({plan,peer,last,busy,submit,auto}:{
  plan:Plan;peer:string;last?:number;busy:boolean;auto:boolean;
  submit:(decision:{plan:Plan;choices:Record<string,Choice>})=>void;
}){
  const locale = useDateLocale();
  const dialog=useRef<HTMLDialogElement>(null);
  const [choices,set]=useState<Record<string,Choice>>({});
  const [showDetails,setShowDetails]=useState(false);
  const initial=plan.pcImport;
  const first=!showDetails && Object.keys(firstSyncAdditions(plan).choices).length>0;
  const [confirming,confirm]=useState(false);
  const [limit,more]=useState(25);
  const selected=Object.keys(choices).length;
  const records=Object.entries(initial?.counts??{}).filter(([,count])=>count>0);
  const total=records.reduce((sum,[,count])=>sum+count,0);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{list.current?.scrollTo(0,0)},[confirming]);
  useEffect(()=>{
    const sheet=dialog.current!;
    const dismissed=sessionStorage.getItem('sync.deferred')===plan.id;
    if(auto&&!dismissed&&!document.querySelector('dialog[open], [data-dirty=true]')){
      sheet.showModal();
      sheet.querySelector<HTMLElement>('h2')?.focus({preventScroll:true});
    }
    return ()=>sheet.close();
  },[auto,plan.id]);
  function defer(){
    sessionStorage.setItem('sync.deferred',plan.id);
    confirm(false);
    dialog.current?.close();
  }
  return <>
    <button className="sf-open-review" onClick={()=>dialog.current?.showModal()}>{initial?'Import from Windows':`Review sync · ${plan.rows.length}`}</button>
    <dialog ref={dialog} className="phone-sheet sf-mobile-review" data-sync-review="" aria-label={initial?"Import from Windows":first?"Import study data":"Review sync"}
      onCancel={event=>{event.preventDefault();defer()}} style={{overflowWrap:'anywhere'}}>
      {initial?<div className="sf-import">
        <div className="sf-sheet-title"><span><Download size={21}/></span>
          <div><h2 tabIndex={-1}>Import from Windows</h2><small>{peer}</small></div></div>
        <p>Replace the study data on this phone with your Windows workspace. Your PC stays unchanged.</p>
        <details className="sf-import-counts">
          <summary>{total?total+' study record'+(total===1?'':'s'):'Empty Windows workspace'}</summary>
          {records.map(([key,count])=><div key={key}><span>{key==='logs'?'Focus sessions':key.replace(/([A-Z])/g,' $1')}</span><b>{count}</b></div>)}
        </details>
        <div className="sf-safe"><ShieldCheck size={20}/><p>StudyFlow will save and verify a recovery copy on this phone before importing.</p></div>
        {!!initial.existingMissingLinks&&<p role="status">
          {initial.existingMissingLinks} links to missing Windows records will be preserved.
        </p>}
        <button type="button" className="primary first-sync-apply" disabled={busy}
          onClick={()=>submit({plan,choices:{[pcImportChoice]:'pc'}})}>Back up and import</button>
        <button type="button" disabled={busy} onClick={defer}>Not now</button>
      </div>:first?<FirstSyncSummary plan={plan} busy={busy} defer={defer} details={()=>setShowDetails(true)}
        apply={selected=>submit({plan,choices:selected})}/>:<>
      <div className="sf-sheet-title"><span><ArrowLeftRight size={20}/></span>
        <div><h2 tabIndex={-1}>{confirming?'Confirm selected changes':'Review sync'}</h2>
          <small>{peer} · {last?'Last sync '+new Date(last).toLocaleString(locale):'Pending changes'}</small>
        </div>
        <button aria-label="Close review" onClick={defer}><X size={18}/></button>
      </div>
      <p className="sf-selection">{selected} selected · {plan.rows.length-selected} deferred</p>
      <div className="sf-mobile-list" ref={list}>
      {confirming?<><p>Only the changes below will apply to both devices.</p>
        {plan.rows.filter(row=>Object.hasOwn(choices,row.id)).map(row=>
          <section className="sf-change" key={row.id}>
            <h3>{rowTitle(row,choices[row.id])}</h3><strong>{outcome(row,choices[row.id])}</strong>
          </section>)}
      </>:<>
        {plan.rows.slice(0,limit).map(row=><section className="sf-change" key={row.id}>
          <SyncRow row={row}/>
          <Difference row={row}/>
          <label>Action
            <Picker value={Object.hasOwn(choices,row.id)?choices[row.id]:''} disabled={busy||row.kind==='unsupported'}
              onValueChange={picked=>{
                const next={...choices},value=picked as Choice;
                if(value)Object.defineProperty(next,row.id,{value,enumerable:true,configurable:true});
                else delete next[row.id];
                set(next);
              }}>
              <option value="">Defer</option>
              {row.options.map(option=><option key={option} value={option}>{labels[option]}
                {option==='phone'?(row.phone?' → Windows':' · delete on Windows'):
                 option==='pc'?(row.pc?' → phone':' · delete on phone'):' · both devices'}
              </option>)}
            </Picker>
          </label>
        </section>)}
        {limit<plan.rows.length&&<button onClick={()=>more(limit+25)}>Show more changes</button>}
      </>}
      </div>
      <div className="sf-mobile-actions">
        {confirming?<><button className="primary" disabled={busy} onClick={()=>{submit({plan,choices});confirm(false)}}>Confirm and apply</button>
          <button onClick={()=>confirm(false)}>Edit selection</button>
        </>:<>
          <button className="primary" disabled={!selected||busy} onClick={()=>confirm(true)}>Review selection</button>
          <button onClick={defer}>Decide later</button>
        </>}
        <button disabled={busy||!selected} onClick={()=>{set({});defer()}}>Cancel selection</button>
      </div>
      </>}
    </dialog>
  </>;
}
