import { observeNumericLabels } from "./numericLabels"
import {useLayoutEffect,useRef} from 'react'
import {useApp} from './context/AppContext'

const workspaceRoutes = [
 'dashboard', 'planner', 'focus', 'tasks', 'goals',
 'subjects', 'notes', 'flashcards', 'practice', 'exams', 'lab', 'analytics', 'achievements', 'assistant', 'settings',
] as const

export function WorkspaceEffects(){
 useLayoutEffect(observeNumericLabels,[])
 const {route,setRoute,setSelectedSubjectId,preferences}=useApp()
 const initial=useRef(true)
 const pending=useRef<string|null>(null)
 const currentRoute=useRef(route)
 currentRoute.current=route
 useLayoutEffect(()=>{
   const openView=()=>{
     const hash=location.hash.slice(1).split('/')[0]
     const last=initial.current&&preferences.reopenLastView!==false&&localStorage.getItem('studyflow.lastView')
     initial.current=false
     const view=workspaceRoutes.find(route=>route===(hash || last || 'dashboard'))
     if(view==='subjects') {
       const key=location.hash.split('/')[1]
       try { setSelectedSubjectId(key ? decodeURIComponent(key) : null) }
       catch { setSelectedSubjectId(null) }
     }
     if(view) { pending.current=currentRoute.current===view?null:view; setRoute(view) }
   }
   openView()
   window.addEventListener('hashchange',openView)
   return ()=>window.removeEventListener('hashchange',openView)
 },[setRoute,setSelectedSubjectId])
 useLayoutEffect(()=>{
   // Let the initial deep link win over the provider's default dashboard.
   if(pending.current && pending.current!==route) {
     pending.current=null
     return
   }
   pending.current=null
   localStorage.setItem('studyflow.lastView',route)
   const titles={focus:'Focus Timer',planner:'Study Planner',practice:'Practice Tests',lab:'Study Lab',assistant:'AI Assistant'};
   if(import.meta.env.MODE==='sites') document.title='StudyFlow · '+(route in titles?titles[route as keyof typeof titles]:route[0].toUpperCase()+route.slice(1))
   const current=location.hash.slice(1).split('/')[0]||'dashboard'
   if(current!==route && route!=='subjects') history.pushState(null,'','#'+route)
 },[route])
 return null
}
