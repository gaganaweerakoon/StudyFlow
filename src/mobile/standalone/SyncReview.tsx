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
  const counts=new Map<string,number>();
  for(const row of plan.rows)counts.set(row.kind,(counts.get(row.kind)??0)+1);
  useEffect(()=>{
    const sheet=dialog.current!;
    const dismissed=sessionStorage.getItem('sync.deferred')===plan.id;
    if(auto&&!dismissed&&!document.querySelector('dialog[open], [data-dirty=true]'))sheet.showModal();
    return ()=>sheet.close();
  },[auto,plan.id]);
  function defer(){
    sessionStorage.setItem('sync.deferred',plan.id);
    confirm(false);
    dialog.current?.close();
  }
  return <>
    <button onClick={()=>dialog.current?.showModal()}>{initial?'Import from Windows':`Review sync · ${plan.rows.length}`}</button>
    <dialog ref={dialog} className="phone-sheet" data-sync-review="" aria-label={initial?"Import from Windows":first?"Import study data":"Review sync"}
      onCancel={event=>{event.preventDefault();defer()}} style={{overflowWrap:'anywhere'}}>
      {initial?<div className="stack">
        <h2>Import from Windows</h2>
        <p>Windows stays unchanged. Study data on this phone will be replaced after a recovery copy is verified.</p>
        <p>{Object.entries(initial.counts).map(([k,n])=>n+' '+k).join(' · ')||'The Windows workspace is empty.'}</p>
        {!!initial.existingMissingLinks&&<p role="status">
          {initial.existingMissingLinks} existing links on Windows point to records that are missing. The links will be preserved unchanged.
        </p>}
        <button type="button" className="primary first-sync-apply" disabled={busy}
          onClick={()=>submit({plan,choices:{[pcImportChoice]:'pc'}})}>Back up and import</button>
        <button type="button" disabled={busy} onClick={defer}>Not now</button>
      </div>:first?<FirstSyncSummary plan={plan} busy={busy} defer={defer} details={()=>setShowDetails(true)}
        apply={selected=>submit({plan,choices:selected})}/>:<>
      <h2>{confirming?'Confirm selected changes':'Review sync'}</h2>
      <p>This phone ↔ {peer}</p>
      <small>Last sync · {last?new Date(last).toLocaleString(locale):'Never'}</small>
      <p>{[...counts].map(([kind,n])=>kind+' '+n).join(' · ')}</p>
      <p>{selected} selected · {plan.rows.length-selected} deferred</p>
      {confirming?<><p>Apply only these choices on both devices? Selected deletions will remove records.</p>
        {plan.rows.filter(row=>Object.hasOwn(choices,row.id)).map(row=>
          <p key={row.id}>{row.key} · {row.kind} · {outcome(row,choices[row.id])}</p>)}
        <button disabled={busy} onClick={()=>{submit({plan,choices});confirm(false)}}>Confirm and apply</button>
        <button onClick={()=>confirm(false)}>Edit selection</button>
      </>:<>
        {plan.rows.slice(0,limit).map(row=><section key={row.id}>
          <strong>{row.kind} · {String(row.phone?.title??row.pc?.title??row.key)}</strong>
          <small>{row.key}</small>
          <p>{row.source==='phone'?'Phone → Windows':row.source==='pc'?'Windows → phone':
            row.source==='merge'?'Changes on both devices':'Choose which version to keep'}</p>
          {row.reason&&<p>{row.reason}</p>}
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
        <button disabled={!selected||busy} onClick={()=>{confirm(true);dialog.current?.scrollTo(0,0)}}>Review selection</button>
      </>}
      <button onClick={defer}>Decide later</button>
      <button onClick={()=>{set({});defer()}}>Cancel selection</button>
      </>}
    </dialog>
  </>;
}
