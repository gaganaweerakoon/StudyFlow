import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {phoneAdapter} from './android.mjs'
import './panel.css'

const phone=Boolean(window.StudyFlowTestDevice)
function Pilot(){
  const api=useRef(),confirm=useRef()
  const [visible,show]=useState(false),[busy,wait]=useState(false),[view,display]=useState()
  const [message,say]=useState(''),[code,challenge]=useState(''),[setup,config]=useState('')
  const [credential,unlock]=useState(''),[address,setAddress]=useState(''),[key,setKey]=useState('')
  const [title,rename]=useState(''),[failure,fail]=useState('')
  function compare(v){
    return new Promise(resolve=>{
      challenge(v.code)
      confirm.current=accept=>{challenge('');resolve(accept?v.code:'')}
    })
  }
  function desktop(secret){
    return async(action,...args)=>{
      const response=await fetch('/pilot-command',{method:'POST',
        headers:{'Content-Type':'application/json','X-StudyFlow-Pilot':secret},body:JSON.stringify({action,args})})
      if(!response.ok)throw Error('Unavailable')
      return (await response.json()).value
    }
  }
  async function run(action,...args){
    if(busy)return
    wait(true)
    if(action!=='status'){fail('');say('')}
    try{
      if(!api.current)api.current=phone?phoneAdapter(compare):desktop(credential)
      const result=await api.current(action,...args)
      if(action==='close'){
        api.current=null;display(null);config('');unlock('');setKey('');rename('');challenge('');show(false);say('');fail('')
        return
      }
      if(action==='drop')say('Next accepted task completion will lose its reply.')
      if(action==='host')config(JSON.stringify(result))
      if(action==='revoke')config('')
      if(action==='sync' && result!=='synced')fail('Sync incomplete. Keep the saved changes and check the connection.')
      const state=action==='status'?result:await api.current('status')
      if(phone&&!key)setKey(await api.current('public'))
      if(!phone)challenge(state.code??'')
      display(state)
      if(['capture','timer','edit','resolve'].includes(action))say('Saved locally')
    }catch{
      if(!view)api.current=null
      if(!phone)challenge('')
      fail('Could not confirm this action. Check storage, the pairing details and the latest saved state before retrying.')
    }finally{wait(false)}
  }
  useEffect(()=>{
    if(!visible||!view||busy||code)return
    const timer=setInterval(()=>{if(!document.hidden)void run('status')},3000)
    return ()=>clearInterval(timer)
  },[visible,view,busy,code])
  if(!visible)return <button className="pilot-open" onClick={()=>{show(true);if(phone)void run('status')}}>Connect devices · Test</button>
  return <section className="sf-pilot" role="dialog" aria-label="Connect devices">
    <h2>Connect devices</h2>
    <p>Development only · Synthetic student C · Journey 1</p>
    {failure&&<p role="alert">{failure}</p>}
    {message&&<p role="status">{message}</p>}
    {code&&<div className="verify"><strong>Compare both devices · {code}</strong>
      <button onClick={()=>phone?confirm.current(true):run('confirm',code)}>Codes match</button>
      <button onClick={()=>phone?confirm.current(false):run('confirm','')}>Reject</button></div>}
    <fieldset disabled={busy}>
    {!view&&<>
      {!phone&&<label>Local console code<input type="password" value={credential} onChange={e=>unlock(e.target.value)}/></label>}
      <button onClick={()=>run('status')}>Open test profile</button>
      <button onClick={()=>{show(false);unlock('')}}>Back</button>
    </>}
    {view&&<>
      <p>{view.online?'Connected':view.mode==='linked'?'Offline':'On this device'} · {view.pending} pending · {view.unshared} local only · {view.reviews.length+view.overlaps.length} to review</p>
      <p>Last confirmed · {view.lastConfirmed?new Date(view.lastConfirmed).toLocaleString():'Never'} {view.paused&&' · Paused '+view.paused}</p>
      {phone&&!view.planned&&<button onClick={()=>run('capture')}>
        {view.task?'Finish saving the 90 min plan':'Create Physics task and 90 min plan'}
      </button>}
      {view.task&&<article><strong>{view.task.title}</strong>
        <p>Physics · {view.planned??0} min planned · {view.milestones.length} milestone complete</p>
        <label>New title<input value={title} onChange={e=>rename(e.target.value)} maxLength={120}/></label>
        <button disabled={!title.trim()} onClick={()=>run('edit',title.trim(),view.task.revision)}>Rename</button>
        <button disabled={view.task.completed} onClick={()=>run('edit',null,view.task.revision)}>{view.task.completed?'Completed':'Complete task'}</button>
        {phone&&Boolean(view.planned)&&(view.timer?.id?<div><p>{view.timer.paused?'On break':'Focusing'} · started {new Date(view.timer.wall).toLocaleTimeString()}</p>
          <button onClick={()=>run('timer',view.timer.paused?'resume':'pause')}>{view.timer.paused?'Resume':'Take break'}</button>
          <button onClick={()=>run('timer','finish')}>Finish</button></div>:<button onClick={()=>run('timer','start')}>Start subject timer</button>)}
      </article>}
      {Object.entries(view.daily).map(([day,n])=><p key={day}>{day} · {n} active seconds</p>)}
      {view.overlaps.map(r=><article key={r.start}>Time under review · {new Date(r.start).toLocaleString()} – {new Date(r.end).toLocaleString()}. Windows keeps timer control. Both originals are retained and the disputed time is excluded.</article>)}
      {view.reviews.map(r=><article key={r.id}>
        <p>This device · {r.mine}</p><p>Shared · {r.other}</p>
        <button onClick={()=>run('resolve',r.id,'mine')}>Keep this device</button>
        <button onClick={()=>run('resolve',r.id,'other')}>Use shared version</button>
      </article>)}
      <details><summary>Test enrollment and reconnect</summary>
        {phone?<><label>Public phone key<textarea readOnly value={key}/></label>
          <label>Verified PC setup<textarea value={setup} onChange={e=>config(e.target.value)}/></label>
          <button onClick={()=>run('connect',setup)}>Connect to verified PC</button>
          <button disabled={!view.online} onClick={()=>run('drop')}>Simulate lost completion reply</button>
          <button disabled={!view.online} onClick={()=>run('share')}>Share this test profile’s prior study changes</button>
        </>:<>
          <label>PC private IPv4<input value={address} onChange={e=>setAddress(e.target.value)}/></label>
          <label>Phone public key<textarea value={key} onChange={e=>setKey(e.target.value)}/></label>
          <button onClick={()=>run('host',address.trim(),key.trim())}>Approve key and open listener</button>
          {setup&&<label>Transfer privately to the phone<textarea readOnly value={setup}/></label>}
          <button disabled={!setup} onClick={()=>run('revoke')}>Revoke test phone</button>
        </>}
      </details>
      <button disabled={!view.online} onClick={()=>run('sync')}>Check for changes</button>
      <button onClick={()=>run('close')}>Sign out of test workspace</button>
      <button onClick={()=>show(false)}>Minimize</button>
    </>}
    </fieldset>
  </section>
}
if(!location.search.includes('window=focus-timer')){
  const panel=document.createElement('div')
  document.body.append(panel)
  createRoot(panel).render(<Pilot/>)
}
