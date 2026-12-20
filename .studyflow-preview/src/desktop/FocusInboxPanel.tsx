import {useEffect,useState} from 'react';
import type {FocusSnapshot} from '../assistant/focusRepository';
import type {bindFocusInbox} from './focusInbox';
import type {Subject} from '../types/studyflow';

export function FocusInboxPanel({inbox,subjects}:{inbox:NonNullable<ReturnType<typeof bindFocusInbox>>;subjects:Subject[]}) {
  const [state,setState]=useState<FocusSnapshot>();
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const clock=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(clock);
  },[]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let live=true, version=0;
    function refresh(){
      const ticket=++version;
      void inbox.read().then(data=>{if(live && ticket===version) setState(data)})
        .catch(()=>{if(live && ticket===version) setError('Could not open requests. Reopen this workspace.');});
    }
    const stop=inbox.subscribe(refresh);
    refresh();
    return ()=>{live=false;stop();};
  },[inbox]);
  async function act(work:()=>Promise<unknown>){
    setError('');setBusy(true);
    try { await work(); }
    catch {setError('Could not verify the request. Check your connection and access before trying again.');}
    finally {setBusy(false);}
  }
  return <section className="space-y-3" aria-label="Pip requests">
    <h3 className="font-semibold">Pip requests</h3>
    <p>Approval adds one past Focus entry on this device. Calendar stays unchanged.</p>
    {error && <p role="alert">{error}</p>}
    {state && !state.reviews.length && <p>No requests.</p>}
    {state?.reviews.map(({request:c,state:decision,expires})=>{
      const effect=state.effects.find(e=>e.request.operationId===c.operationId);
      const cancelled=state.study.history.find(h=>h.id===c.entityId)?.versions.at(-1)===null;
      const expired=expires<=now;
      const failed=state.outcomes?.find(o=>o.operationId===c.operationId);
      const subject=subjects.find(subject=>subject.id===c.subjectId);
      const time=(ms:number)=>new Date(ms).toLocaleString(undefined,{timeZone:c.zone});
      return <article key={c.operationId} className="space-y-2 border-t pt-2">
        <h4>{subject?.name} ({c.subjectId}) · {c.principal}</h4>
        <p>{time(c.startMs)} – {time(c.endMs)} ({c.zone})</p>
        <p>Record {c.entityId} · Request {c.operationId}</p>
        {effect && cancelled ? <p>Focus entry cancelled</p> : effect ? <a className="underline" href={'#focus/history/'+c.entityId}>Saved on this device · Open History</a>
          : <div className="flex flex-wrap gap-3">
            <span>{expired?'Expired':failed?.state ?? decision} · Review expires {time(expires)}</span>
            {decision==='pending' && <>
              <button disabled={busy||!subject||expired} onClick={()=>void act(async()=>{
                await inbox.review(c,'approved');
                await inbox.apply(c,'independent');
              })}>Approve and save</button>
              <button disabled={busy} onClick={()=>void act(()=>inbox.review(c,'declined'))}>Decline</button>
            </>}
            {decision==='approved' && <>
              <button disabled={busy||!subject||expired} onClick={()=>void act(()=>inbox.apply(c,'independent'))}>Retry approved save</button>
              <button disabled={busy} onClick={()=>void act(()=>inbox.review(c,'cancelled'))}>Cancel</button>
            </>}
          </div>}
      </article>;
    })}
  </section>;
}
