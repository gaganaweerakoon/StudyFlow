import {createRoot} from 'react-dom/client'
import {useLayoutEffect} from "react"
import {AppProvider,useApp} from './context/AppContext'
import {AssistantProvider} from './assistant/AssistantContext'
import {UpdateProvider} from './updater/UpdateContext'
import {StudyFlowShell} from './components/shell/StudyFlowShell'
import {ErrorBoundary} from './components/shell/ErrorBoundary'
import {InterruptedFocus} from './components/focus/StudyRecordEditor'
import {openSiteWorkspace} from './siteMode'
import {sample,alignSampleLinks} from './sample'
import './index.css'

function PreviewEntry(){
 const {setRoute}=useApp()
 useLayoutEffect(()=>{
   const openView=()=>{
     const view=location.hash.split('/')[0]
     if(view==='#planner')setRoute('planner')
     if(view==='#focus')setRoute('focus')
     if(view==='#tasks')setRoute('tasks')
     if(view==='#goals')setRoute('goals')
   }
   openView()
   window.addEventListener('hashchange',openView)
   return ()=>window.removeEventListener('hashchange',openView)
 },[setRoute])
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
