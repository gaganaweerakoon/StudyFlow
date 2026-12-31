import { useEffect, useState, type ReactNode } from 'react'
import { MinuteField } from '../../../../src/components/focus/PomodoroControls'
import { Dialog } from 'radix-ui'
import { X } from 'lucide-react'
import { useApp } from '../../context/AppContext'
import { MAX_BREAK_MINUTES, MIN_BREAK_MINUTES } from '../../utils/focusTimerLogic'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'

export function MinuteInput({ value, min, max, onChange, label, id }: {
  value:number, min:number, max:number, onChange:(v:number)=>void, label:string, id:string
}) {
  return <MinuteField minutes={value} min={min} max={max} save={onChange} aria-label={label} id={id}/>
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
  const [focus,setFocus]=useState(50)
  const [rest,setRest]=useState(10)
  const [prefs,setPrefs]=useState({breaksEnabled:true,autoStartBreaks:false,focusAlwaysOnTop:true,soundAlerts:true})
  useEffect(()=>{
    if(!open)return
    setFocus(preferences.pomodoroFocusMin || 50)
    setRest(preferences.pomodoroBreakMin || 10)
    setPrefs({breaksEnabled:preferences.breaksEnabled!==false,autoStartBreaks:!!preferences.autoStartBreaks,
      focusAlwaysOnTop:preferences.focusAlwaysOnTop!==false,soundAlerts:preferences.soundAlerts!==false})
  },[open])
  const labels = {breaksEnabled:'Offer breaks after focus',autoStartBreaks:'Auto-start break timer',
    focusAlwaysOnTop:'Keep floating window on top (desktop app)',soundAlerts:'Play focus and break chimes'}
  function save(){
    updatePreferences({...prefs,pomodoroFocusMin:focus,pomodoroBreakMin:rest})
    if(idlePomodoro && focus!==(preferences.pomodoroFocusMin||50)) refresh()
    close()
  }
  return <TimerDialog open={open} close={close} title="Timer settings" hint="Duration changes apply to the next session.">
    <div className="ft-pref-grid">
      <label>Pomodoro (min)<MinuteInput label="Pomodoro focus minutes" id="focus-pref-pomo" min={5} max={180} value={focus} onChange={setFocus}/></label>
      <label>Break (min)<MinuteInput label="Default break minutes" id="focus-pref-break" min={MIN_BREAK_MINUTES} max={MAX_BREAK_MINUTES} value={rest} onChange={setRest}/></label>
    </div>
    {(Object.keys(labels) as (keyof typeof labels)[]).map(key=>
      <label className="ft-option" key={key}><Checkbox checked={prefs[key]}
        disabled={key==='autoStartBreaks'&&!prefs.breaksEnabled}
        onCheckedChange={value=>setPrefs(p=>({...p,[key]:value===true}))}/>{labels[key]}</label>)}
    <footer><Button variant="outline" onClick={close}>Cancel</Button><Button onClick={save}>Save settings</Button></footer>
  </TimerDialog>
}
