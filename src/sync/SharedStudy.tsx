import {useEffect,useState} from 'react'
import type {bindSync} from './runtime'
import type {StudyView} from './workspace'

export type StudyClient=ReturnType<typeof bindSync>['study']

export function SharedStudy({client}:{client:StudyClient}) {
  const [current,setCurrent]=useState<{client:StudyClient;view:StudyView}>()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let serial=0
    function refresh(){
      const request=++serial
      void client.view().then(view=>{
        if(request===serial && !client.signal.aborted){setCurrent({client,view});setFailed(false)}
      },()=>{if(request===serial){setCurrent(undefined);setFailed(true)}})
    }
    function clear(){serial++;setCurrent(undefined)}
    client.signal.addEventListener('abort',clear)
    client.changes.addEventListener('change',refresh)
    refresh()
    return ()=>{
      serial++
      client.signal.removeEventListener('abort',clear)
      client.changes.removeEventListener('change',refresh)
    }
  },[client])
  if(client.signal.aborted) return null
  if(failed) return <p role="alert">Shared records unavailable. <button onClick={client.retry}>Retry</button></p>
  if(!current || current.client!==client || current.view.mode==='independent') return null
  return <SharedRows key={current.view.activation} client={client} view={current.view}/>
}

function SharedRows({client,view}:{client:StudyClient;view:StudyView}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function save(work:()=>Promise<unknown>,form?:HTMLFormElement){
    if(busy || client.signal.aborted)return
    setBusy(true)
    setError('')
    try {await work();form?.reset()}
    catch {setError('Change could not be confirmed. Check the latest record, links and storage before retrying.');client.retry()}
    finally {setBusy(false)}
  }
  const edit=(change:Parameters<StudyClient['edit']>[1],row?:{id:string;revision:number},form?:HTMLFormElement)=>
    void save(()=>client.edit(view.activation,change,row),form)
  const title=(form:HTMLFormElement)=>String(new FormData(form).get('title')??'')
  const describe=(row:StudyView['reviews'][number]['mine'])=>!row?'Missing':row.deleted?'Deleted':
    [row.fields.title,row.fields.completed?'complete':'open',view.subjects.find(s=>s.id===row.fields.subjectId)?.fields.title].join(' · ')
  return <fieldset className="space-y-2 p-3 rounded-lg border text-sm" disabled={busy}>
    <legend>Shared study · {view.mode==='peer'?'Paired device':'Cloud'}</legend>
    <p role="status">{view.pending} pending · {view.reviews.length} to review {view.paused && ' · Paused ('+view.paused+')'}</p>
    {client.status()==='unavailable' && <p>Connection unavailable. Pending changes stay on this device.</p>}
    <button type="button" onClick={client.retry}>Check for changes</button>
    {error && <p role="alert">{error}</p>}
    {view.reviews.map(r=><section key={r.id}>
      {r.drafts[0].entityType==='task' && r.other ? <>
        <p>This device · {describe(r.mine)}</p><p>Shared · {describe(r.other)}</p>
        {r.mine && !r.other.deleted && <button onClick={()=>void save(()=>client.resolve(view.activation,r.id,'mine'))}>Keep this device’s version</button>}
        <button onClick={()=>void save(()=>client.resolve(view.activation,r.id,'other'))}>Discard local draft and use shared version</button>
      </>:<p>Review required for {r.drafts[0].entityType} · {r.reason}</p>}
    </section>)}
    <form className="flex flex-wrap gap-2" onSubmit={e=>{
      e.preventDefault()
      edit({kind:'subject',title:title(e.currentTarget)},undefined,e.currentTarget)
    }}>
      <input aria-label="Shared subject" name="title" placeholder="Subject" required maxLength={120}/>
      <button>Add shared subject</button>
    </form>
    {view.subjects.length>0 && <form className="flex flex-wrap gap-2" onSubmit={e=>{
      e.preventDefault()
      edit({kind:'task',title:title(e.currentTarget),subjectId:String(new FormData(e.currentTarget).get('subject'))},undefined,e.currentTarget)
    }}>
      <select name="subject" aria-label="Task subject" required>
        {view.subjects.map(s=><option key={s.id} value={s.id}>{s.fields.title}</option>)}
      </select>
      <input aria-label="Shared task" name="title" placeholder="Task title" required maxLength={120}/>
      <button>Add shared task</button>
    </form>}
    {view.tasks.map(row=><div key={row.id} className="flex flex-wrap gap-2">
      <label><input type="checkbox" checked={row.fields.completed}
        onChange={e=>edit({kind:'complete',completed:e.target.checked},row)}/> {row.fields.title}</label>
      <small>{view.subjects.find(s=>s.id===row.fields.subjectId)?.fields.title}</small>
      <details><summary>Edit</summary>
        <form key={row.revision} onSubmit={e=>{e.preventDefault();edit({kind:'rename',title:title(e.currentTarget)},row)}}>
          <input aria-label="New task title" name="title" defaultValue={row.fields.title} required maxLength={120}/>
          <button>Save title</button>
          <button type="button" onClick={()=>{if(window.confirm('Delete this task on all synced devices?'))edit({kind:'delete'},row)}}>Delete</button>
        </form>
      </details>
    </div>)}
    {view.subjects.length>0 && <details>
      <summary>Plan a shared session</summary>
      <form className="flex flex-wrap gap-2" onSubmit={e=>{
        e.preventDefault()
        const fields=new FormData(e.currentTarget)
        edit({kind:'schedule',title:title(e.currentTarget),subjectId:String(fields.get('subject')),
          date:String(fields.get('date')),wallTime:String(fields.get('time')),
          zone:Intl.DateTimeFormat().resolvedOptions().timeZone,durationMinutes:Number(fields.get('duration'))},
          undefined,e.currentTarget)
      }}>
        <select name="subject" aria-label="Session subject" required>
          {view.subjects.map(s=><option key={s.id} value={s.id}>{s.fields.title}</option>)}
        </select>
        <input name="title" aria-label="Session title" placeholder="Session title" required maxLength={120}/>
        <input name="date" aria-label="Planned date" type="date" required/>
        <input name="time" aria-label="Planned time" type="time" required/>
        <input name="duration" aria-label="Planned minutes" type="number" min={1} max={1440} required defaultValue={25}/>
        <button>Schedule session</button>
      </form>
    </details>}
    {view.actual===null ? <p role="alert">Recorded time needs review for overlapping or invalid intervals.</p> :
      view.actual.map(({day,seconds})=><p key={day}>{day} · {Math.floor(seconds/60)}m {Math.floor(seconds%60)}s recorded</p>)}
    {view.planner.map(row=><form key={row.id+':'+row.revision} onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      edit({kind:'move',date:String(fields.get('date')),wallTime:String(fields.get('time'))},row)
    }}>
      <p>{row.fields.title} · {row.fields.durationMinutes}m planned · {row.fields.zone}</p>
      <input aria-label="Session date" type="date" required name="date" defaultValue={row.fields.date}/>
      <input aria-label="Session time" type="time" required name="time" defaultValue={row.fields.wallTime}/>
      <button>Move this occurrence</button>
    </form>)}
  </fieldset>
}
