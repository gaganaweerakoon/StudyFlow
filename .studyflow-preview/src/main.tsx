import { observeNumericLabels } from "./numericLabels"
import {createRoot} from 'react-dom/client'
import {useLayoutEffect,useRef} from "react"
import {AppProvider,useApp} from './context/AppContext'
import {AssistantProvider} from './assistant/AssistantContext'
import {UpdateProvider} from './updater/UpdateContext'
import {StudyFlowShell} from './components/shell/StudyFlowShell'
import {ErrorBoundary} from './components/shell/ErrorBoundary'
import {InterruptedFocus} from './components/focus/StudyRecordEditor'
import {openSiteWorkspace} from './siteMode'
import {sample,alignSampleLinks} from './sample'
import './index.css'

const previewRoutes = [
 'dashboard', 'planner', 'focus', 'tasks', 'goals',
 'subjects', 'notes', 'flashcards', 'practice', 'exams', 'lab', 'analytics', 'achievements', 'assistant', 'settings',
] as const

function PreviewEntry(){
 useLayoutEffect(observeNumericLabels,[])
 const {route,setRoute,setSelectedSubjectId}=useApp()
 const pending=useRef<string|null>(null)
 const currentRoute=useRef(route)
 currentRoute.current=route
 useLayoutEffect(()=>{
   const openView=()=>{
     const hash=location.hash.slice(1).split('/')[0]
     const view=previewRoutes.find(route=>route===(hash || 'dashboard'))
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
   const titles={focus:'Focus Timer',planner:'Study Planner',practice:'Practice Tests',lab:'Study Lab',assistant:'AI Assistant'};
   document.title='StudyFlow · '+(route in titles?titles[route as keyof typeof titles]:route[0].toUpperCase()+route.slice(1))
   const current=location.hash.slice(1).split('/')[0]||'dashboard'
   if(current!==route && route!=='subjects') history.pushState(null,'','#'+route)
 },[route])
 return null
}

const root=createRoot(document.getElementById('root')!)
async function open(){
 const workspace=await openSiteWorkspace()
 workspace.initial??=sample()
 alignSampleLinks(workspace.initial)
 root.render(<ErrorBoundary><AppProvider workspace={workspace} browserUserId="dashboard-review">
 <PreviewEntry/>
 <InterruptedFocus/>
 <AssistantProvider browserScope="dashboard-review"><UpdateProvider>
 <StudyFlowShell showOnboarding={false}/>
 </UpdateProvider></AssistantProvider>
 </AppProvider></ErrorBoundary>)
}
open().catch(()=>root.render(<div className="p-6" role="alert">Unable to open the dashboard. Allow browser storage and reload to try again.</div>))
