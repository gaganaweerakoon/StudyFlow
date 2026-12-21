import {WorkspaceEffects} from './WorkspaceEffects'
import {createRoot} from 'react-dom/client'
import {AppProvider} from './context/AppContext'
import {AssistantProvider} from './assistant/AssistantContext'
import {UpdateProvider} from './updater/UpdateContext'
import {StudyFlowShell} from './components/shell/StudyFlowShell'
import {ErrorBoundary} from './components/shell/ErrorBoundary'
import {InterruptedFocus} from './components/focus/StudyRecordEditor'
import {openSiteWorkspace} from './siteMode'
import {sample,alignSampleLinks} from './sample'
import './index.css'

const root=createRoot(document.getElementById('root')!)
async function open(){
 const workspace=await openSiteWorkspace()
 workspace.initial??=sample()
 alignSampleLinks(workspace.initial)
 root.render(<ErrorBoundary><AppProvider workspace={workspace} browserUserId="dashboard-review">
 <WorkspaceEffects/>
 <InterruptedFocus/>
 <AssistantProvider browserScope="dashboard-review"><UpdateProvider>
 <StudyFlowShell showOnboarding={false}/>
 </UpdateProvider></AssistantProvider>
 </AppProvider></ErrorBoundary>)
}
open().catch(()=>root.render(<div className="p-6" role="alert">Unable to open the dashboard. Allow browser storage and reload to try again.</div>))
