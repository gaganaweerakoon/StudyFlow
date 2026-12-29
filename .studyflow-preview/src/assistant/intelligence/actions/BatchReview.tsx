import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import type { PipWriteReceipt, StudySession } from '../../../domain/workspaceTypes';
import type { CommandLink } from '../../commands';
import type { Proposal } from '../contracts';
import type { ScopedEntry } from '../memory/scoped';
import { eligibleSelection, type Batch, type BatchHost } from './batch';
import { batchHandle } from './reconcile';

type Props = {
  batch:Batch;
  host:BatchHost;
  onCancel():void;
  onSaved(receipt:PipWriteReceipt):void;
  onOpen?(link:CommandLink):void;
  onReconcile?(handle:ReturnType<typeof batchHandle>):void;
  onSubmitting?(handle:ReturnType<typeof batchHandle>):void;
};
type Row = {id:string; label:string; route:CommandLink['route']; target:string; before:unknown; after:unknown};
type Diff = {subjectName:string; changes:Row[]};
const names = {card:'Flashcard',note:'Note',taskDate:'Task due date',block:'Study block',
  scopedMemory:'Memory',undoBlock:'Remove block'};
const time=(minutes:number)=>[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':');

function memory(value:ScopedEntry | {unavailable:true}) {
  if ('unavailable' in value) return 'Saved entry · details hidden';
  const expiry=value.expiresAt ? ' · expires '+new Date(value.expiresAt).toLocaleString() : ' · no expiry';
  const source=value.source.kind==='user' ? '' : ' · '+value.source.edition+' · revision '+value.source.revision;
  return describeRule(value.rule)+source+expiry;
}
function describeRule(rule:ScopedEntry['rule']) {
  switch (rule.kind) {
    case 'language': return 'Reply in '+({en:'English',si:'Sinhala',singlish:'Singlish'})[rule.language];
    case 'hints': return 'Give hints first';
    case 'protectedTime': return 'Keep '+time(rule.start)+'–'+time(rule.end)+' free';
    case 'checkpoint': return 'Resume at page '+(rule.pageIndex+1)+(rule.cue?' · '+rule.cue:'');
  }
}

function describe(row:Row,side:'before'|'after') {
  const value=row[side];
  if (value===null) return side==='after'?'Removed':'New';
  switch (row.route) {
    case 'tasks': return (value as {dueDate:string}).dueDate || 'No date';
    case 'planner': {
      const session=value as StudySession;
      const start=Math.round(session.startHour*60);
      return session.title+' · '+session.date+' · '+time(start)+'–'+time(start+Math.round(session.durationHours*60))+
        (session.linkedTaskId?' · Linked task '+session.linkedTaskId:'');
    }
    case 'notes': {
      const note=value as {title:string;content:string};
      return note.title+'\n'+note.content;
    }
    case 'flashcards': {
      const card=value as {front:string;back:string};
      return 'Front · '+card.front+'\nBack · '+card.back;
    }
    case 'settings': return memory(value as ScopedEntry);
    default: return '';
  }
}
function link(row:Row,subject:string):CommandLink {
  const {route,target,after}=row;
  switch (route) {
    case 'flashcards': return {route,itemId:(after as {deckId:string}).deckId,label:'Open card deck'};
    case 'planner': return after ? {route,itemId:target,calendarDate:(after as StudySession).date,label:'Open block'}
      : {route,label:'Open calendar'};
    case 'notes': return {route,itemId:target,label:'Open note'};
    case 'tasks': return {route,itemId:target,subjectId:subject,label:'Open task'};
    default: return {route:'settings',label:'Open settings'};
  }
}

// The chat supplies one stable trusted host per operation. Only a button click
// can mint an approval. Any changed selection requires a newly rendered diff.
export default function BatchReview({batch,host,onCancel,onSaved,onOpen,onSubmitting,onReconcile}:Props) {
  const app=useApp();
  const title=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const submitting=useRef(false);
  const [requested,setRequested]=useState(batch.selected);
  const [busy,setBusy]=useState(false);
  const [closed,setClosed]=useState(false);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState<Diff>();
  const [,refresh]=useState(0);
  useEffect(()=>{
    const el=dialog.current;
    el?.showModal();
    return ()=>el?.close();
  },[]);
  useEffect(()=>{
    if (closed || error || busy) return;
    const invalidate=()=>refresh(n=>n+1);
    const interval=setInterval(invalidate,500);
    host.turn.signal.addEventListener('abort',invalidate);
    return ()=>{
      clearInterval(interval);
      host.turn.signal.removeEventListener('abort',invalidate);
    };
  },[host,busy,error,closed]);
  if (closed) return null;

  let review:Proposal|undefined, diff:Diff|undefined;
  let selected:string[]=[];
  let message=error;
  let active=false;
  if (!busy && !message) {
    try {
      host.turn.check();
      if (host.valid?.()===false || host.workspace()!==batch.workspace || host.now()>=batch.expiresAt)
        throw Error();
      if (!app.previewPipBatch || !app.commitPipBatch) message='This workspace cannot save a group atomically.';
      else if (saved) diff=saved;
      else {
        selected=eligibleSelection(batch.rows,requested);
        active=true;
        if (selected.length) {
          review=app.previewPipBatch({...batch,selected},host);
          diff=JSON.parse(review.diff);
        } else message='Select a change to review.';
      }
    } catch {
      review=undefined;
      message=batch.rows.some(row=>row.change.kind==='undoBlock')
        ? 'This block changed or is no longer available. Your edits are preserved.'
        : 'The selection, access or calendar changed. Check the records and review again.';
    }
  }
  const cancel=()=>{
    if (submitting.current) return;
    setClosed(true);
    host.turn.stop();
    onCancel();
  };
  async function apply() {
    if (submitting.current || !review || !diff || !app.commitPipBatch) return;
    submitting.current=true;
    setBusy(true);
    const op=structuredClone({...batch,selected});
    let receipt:PipWriteReceipt;
    let dispatched=false;
    try {
      const token=host.turn.approve(review,review.expiresAt);
      onSubmitting?.(batchHandle(op));
      dispatched=true;
      receipt=await app.commitPipBatch(op,host,token);
      host.turn.check();
      if (host.valid?.()===false || !dialog.current?.isConnected) throw Error('Review invalidated.');
    } catch (reason) {
      const absent=reason instanceof Error && reason.message==='No commit. Review again.';
      setError(absent || !dispatched ? 'Nothing was saved. Start a fresh review.'
        : 'Save could not be verified. Check the records after reopening before trying again.');
      // A successful publication may itself invalidate the selection. Pass
      // only the fingerprint, never a stale result, to a fresh host lookup.
      if (dispatched && !absent) onReconcile?.(batchHandle(op));
      return;
    } finally {
      submitting.current=false;
      setBusy(false);
    }
    setSaved(diff);
    onSaved(receipt);
  }
  const number=(id:string)=>batch.rows.findIndex(row=>row.id===id)+1;
  return <dialog ref={dialog} className="pip-review" aria-labelledby={title}
    onCancel={event=>{event.preventDefault();cancel();}}>
    <header>
      <h2 id={title}>{saved && diff?'Saved changes':'Review changes'}</h2>
      {diff && <p>{diff.subjectName} · {diff.changes.length} {saved?'saved':'selected'} · Local dates and times</p>}
    </header>
    <section aria-busy={busy}>
      {busy && <p role="status">Checking the saved records…</p>}
      {message && <p role="alert">{message}</p>}
      {(active || diff) && batch.rows.map(({id,change,requires},index)=>{
        const row=diff?.changes.find(c=>c.id===id);
        if (saved && !row) return null;
        const disabled=requires.some(r=>!selected.includes(r));
        const destination=row && link(row,batch.subject);
        return <div key={id} style={{paddingBlock:10,overflowWrap:'anywhere',borderBottom:'1px solid var(--border-subtle, #8886)'}}>
          <label>
            {!saved && <input type="checkbox" checked={selected.includes(id)} disabled={disabled}
              onChange={event=>setRequested(eligibleSelection(batch.rows,event.target.checked
                ? [...selected,id] : selected.filter(x=>x!==id)))}/>}
            <b>{index+1}. {change.kind==='block' && change.move?'Move block':names[change.kind]}</b>
          </label>
          {!!requires.length && <p>Requires {requires.map(r=>'#'+number(r)).join(', ')}</p>}
          {row && <>
            <p>{row.label}</p>
            {saved && row.route==='settings' ? <p>Memory updated</p> :
              <pre>Before · {describe(row,'before')}{'\n'}After · {describe(row,'after')}</pre>}
            <details style={{borderBottom:0}}><summary>Record details</summary>
              <pre>{row.target}{change.kind==='card'?'\nDeck · '+change.deckId:''}</pre>
            </details>
            {saved && onOpen && destination && <button type="button" onClick={()=>{
              host.turn.check();
              if (host.valid?.()!==false) onOpen(destination);
            }}>{destination.label}</button>}
          </>}
        </div>;
      })}
    </section>
    <footer>
      <button type="button" disabled={busy} onClick={cancel}>{saved?'Done':'Cancel'}</button>
      {!saved && <button type="button" disabled={!review || busy} onClick={apply}>Apply selected</button>}
    </footer>
  </dialog>;
}
