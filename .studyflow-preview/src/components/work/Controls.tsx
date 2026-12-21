import { PhoneIntro } from '../shell/PhoneIntro';
import React, {useLayoutEffect, useRef} from 'react'
import { Plus, Search, ChevronDown, X, type LucideIcon } from 'lucide-react'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs'
import './work.css'

type Choice = [string,string,LucideIcon?]
export function Modes({label,choices,value,onChange}:{label:string,choices:Choice[],value:string,onChange:(value:string)=>void}) {
  return <Tabs aria-label={label} value={value} onValueChange={onChange}>
    <TabsList aria-label={label}>{choices.map(([id,title,Icon])=>
      <TabsTrigger key={id} value={id}>{Icon && <Icon/>}{title}</TabsTrigger>
    )}</TabsList>
  </Tabs>
}

export function WorkHeader({kind,title,summary,children,action,onCreate}:{
  kind:'tasks'|'goals',title:string,summary:React.ReactNode,children:React.ReactNode,action:string,onCreate:()=>void
}){
  return <header className="work-header">
    <PhoneIntro kind={kind}><h1>{title}</h1><p>{summary}</p></PhoneIntro>
    <div className="work-actions">{children}<Button onClick={onCreate}><Plus/>{action}</Button></div>
  </header>
}

export function Finder({label,placeholder,value,onChange}:{
  label:string,placeholder:string,value:string,onChange:(query:string)=>void
}){
  return <div className="work-search"><Search/>
    <input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={e=>onChange(e.target.value)}/>
    {value && <Button variant="ghost" size="icon-xs" aria-label={'Clear '+label.toLowerCase()} onClick={()=>onChange('')}><X/></Button>}
  </div>
}

export function ChoiceSelect({label,value,onChange,icon:Icon,children,className=''}:{
  label:string,value:string,onChange:(v:string)=>void,icon?:LucideIcon,children:React.ReactNode,className?:string
}){
  return <div className={'work-choice '+className}>
    {Icon && <Icon className="work-prefix"/>}
    <select aria-label={label} onChange={e=>onChange(e.target.value)} value={value}>{children}</select>
    <ChevronDown/>
  </div>
}

export const tone=(color?:string)=>({'--tone':color||'var(--accent)'} as React.CSSProperties)
export function SubjectTag({subject,fallback="Unassigned"}:{fallback?:string;subject?:{name:string,color:string,code:string}|null}) {
  return <Badge className="work-subject" style={tone(subject?.color)} title={subject?.name}>{subject?.code||subject?.name||fallback}</Badge>
}

// A native modal keeps focus in the sheet and supports the nested deletion review.
export function WorkDialog({label,onDismiss,children,sheet=false}:{
  label:string,onDismiss:()=>void,children:React.ReactNode,sheet?:boolean
}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current!
    el.showModal()
    if (!sheet) {
      const target = el.querySelector<HTMLElement>('[data-initial-focus]') ??
        el.querySelector<HTMLElement>('[autofocus],input:not([type=hidden]):not([type=checkbox])')
      target?.focus()
    }
    return ()=>el.close()
  },[])
  return <dialog ref={ref} aria-label={label} aria-modal="true" className={'work work-modal'+(sheet?' work-drawer':'')}
    onCancel={e=>{e.preventDefault();onDismiss()}}
    onClick={e=>{if(e.target===e.currentTarget)onDismiss()}}>{children}</dialog>
}
