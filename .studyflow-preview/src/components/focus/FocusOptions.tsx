import { usePhone } from '../shell/usePhone';
import { useEffect, useState, type ReactNode } from 'react'
import { Dialog } from 'radix-ui'
import { X } from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { MAX_BREAK_MINUTES, MIN_BREAK_MINUTES } from '../../utils/focusTimerLogic'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'

export function MinuteInput({ value, min, max, onChange, label, id }: {
  value:number, min:number, max:number, onChange:(v:number)=>void, label:string, id:string
}) {
  const [draft, setDraft] = useState(String(value))
  useEffect(()=>setDraft(String(value)),[value])
  function commit() {
    const next = draft === '' ? value : Math.min(max, Math.max(min, Math.round(Number(draft))))
    if(next !== value) onChange(next)
    setDraft(String(next))
  }
  return <input type="number" inputMode="numeric" aria-label={label} id={id} min={min} max={max}
    value={draft} onFocus={e=>e.target.select()} onChange={e=>setDraft(e.currentTarget.value)}
    onBlur={commit} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault(); e.currentTarget.blur()}}}/>
}

export function TimerDialog({open, close, title, hint, children}:{
  open:boolean, close:()=>void, title:string, hint:string, children:ReactNode
}) {
  return <Dialog.Root open={open} onOpenChange={next=>{if(!next)close()}}>
    <Dialog.Overlay className="ft-shade"/>
    <Dialog.Content className="ft-dialog" onCloseAutoFocus={e=>{e.preventDefault();document.getElementById('ft-primary')?.focus()}}>
      <div className="ft-row">
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Close asChild><Button variant="ghost" size="icon-sm" aria-label="Close"><X/></Button></Dialog.Close>
      </div>
      <Dialog.Description>{hint}</Dialog.Description>
      {children}
    </Dialog.Content>
  </Dialog.Root>
}

export function FocusOptions({open,close,idlePomodoro,refresh}:{refresh:()=>void,open:boolean,close:()=>void,idlePomodoro:boolean}){
  const { preferences,updatePreferences }=useApp()
  const phone=usePhone();
  const [focus,setFocus]=useState(25)
  const [rest,setRest]=useState(5)
  const [prefs,setPrefs]=useState({breaksEnabled:true,autoStartBreaks:false,focusAlwaysOnTop:true,soundAlerts:true})
  useEffect(()=>{
    if(!open)return
    setFocus(preferences.pomodoroFocusMin || 25)
    setRest(preferences.pomodoroBreakMin || 5)
    setPrefs({breaksEnabled:preferences.breaksEnabled!==false,autoStartBreaks:!!preferences.autoStartBreaks,
      focusAlwaysOnTop:preferences.focusAlwaysOnTop!==false,soundAlerts:preferences.soundAlerts!==false})
  },[open])
  const labels = {breaksEnabled:'Offer breaks after focus',autoStartBreaks:'Auto-start break timer',
    focusAlwaysOnTop:'Keep floating window on top (desktop app)',soundAlerts:'Play focus and break chimes'}
  function save(){
    updatePreferences({...prefs,pomodoroFocusMin:focus,pomodoroBreakMin:rest})
    if(idlePomodoro && focus!==(preferences.pomodoroFocusMin||25)) refresh()
    close()
  }
  return <TimerDialog open={open} close={close} title="Timer settings" hint="Duration changes apply to the next session.">
    <div className="ft-pref-grid">
      <label>Pomodoro (min)<MinuteInput label="Pomodoro focus minutes" id="focus-pref-pomo" min={5} max={180} value={focus} onChange={setFocus}/></label>
      <label>Break (min)<MinuteInput label="Default break minutes" id="focus-pref-break" min={MIN_BREAK_MINUTES} max={MAX_BREAK_MINUTES} value={rest} onChange={setRest}/></label>
    </div>
    {(Object.keys(labels) as (keyof typeof labels)[]).filter(key=>!phone||key!=='focusAlwaysOnTop').map(key=>
      <label className="ft-option" key={key}><Checkbox checked={prefs[key]}
        disabled={key==='autoStartBreaks'&&!prefs.breaksEnabled}
        onCheckedChange={value=>setPrefs(p=>({...p,[key]:value===true}))}/>{labels[key]}</label>)}
    <footer><Button variant="outline" onClick={close}>Cancel</Button><Button onClick={save}>Save settings</Button></footer>
  </TimerDialog>
}
