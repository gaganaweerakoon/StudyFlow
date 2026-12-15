import {createRoot} from 'react-dom/client'
import {Sessions} from '../../src/account/session'
import {desktopBinding} from '../../src/account/desktopBinding'
import {openDesktopWorkspace} from '../../src/desktop/workspaceHost'
import {AppProvider} from '../../src/context/AppContext'
import {TasksView} from '../../src/components/views/TasksView'
import {AndroidCompanion} from '../../android/web/main'
import {bindSync,type VerifiedSync} from '../../src/sync/runtime'
import '../../src/index.css'

async function mount(){
  const phone=location.search==='?phone'
  const sessions=new Sessions()
  const opened={project:'demo-studyflow',uid:'ownerA',workspace:'pilot1',device:phone?'phone1':'pc1',
    googleSub:'synthetic',online:true,handle:'test',generation:1}
  const bridge=window as unknown as {
    readRow:VerifiedSync['port']['read']
    writeRow:VerifiedSync['port']['commit']
    exchange:(req:Parameters<VerifiedSync['transport']>[1])=>ReturnType<VerifiedSync['transport']>
  }
  const sync:VerifiedSync={
    port:{read:bridge.readRow,commit:bridge.writeRow},
    transport:(_,req)=>bridge.exchange(req),
    watch:(_,hint,signal)=>{
      window.addEventListener('hint',hint,{signal})
      return ()=>window.removeEventListener('hint',hint)
    },
    peers:{async list(){return {deviceName:opened.device,peers:[]}},async revoke(){throw Error('Unexpected')}},
    status:status=>document.body.dataset.result=status,
    lifecycle:{events:window,page:document},
  }
  const root=createRoot(document.getElementById('root')!)
  const noop=async()=>{}
  if(phone){
    const runtime=bindSync(sessions,sessions.open(opened),opened.handle,sync,'android')
    root.render(<AndroidCompanion workspace={runtime}/>)
  }else{
    const binding=desktopBinding(sessions,opened,{
      async load(){return null},async save(_h,_name,revision){return revision+1},pause:noop,close:noop,
    },{clearViews:noop,stopJobs:noop},undefined,sync)
    const {workspace}=await openDesktopWorkspace(binding)
    root.render(<AppProvider workspace={workspace}><TasksView/></AppProvider>)
  }
}
void mount()
