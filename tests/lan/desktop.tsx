import {createRoot} from 'react-dom/client';
import {AppProvider,useApp,type WorkspaceSnapshot} from '../../src/context/AppContext';
import {snapshotWriter} from '../../src/desktop/storage';
import {PublishCompanionCalendar} from '../../src/companion/DesktopPairing';
const state=()=>JSON.parse(localStorage.getItem('fixture')||'null');
const writer=snapshotWriter<WorkspaceSnapshot>('workspace',state()?.revision??0,{
  async load(){return state()},
  async save(_doc,revision,data){
    if((state()?.revision??0)!==revision)throw Error('Stale writer');
    localStorage.setItem('fixture',JSON.stringify({data,revision:revision+1}));
    return revision+1;
  }
});
function Surface(){
  const app=useApp();
  Object.assign(window,{fixture:app});
  return <PublishCompanionCalendar/>;
}
createRoot(document.getElementById('root')!).render(<AppProvider workspace={{initial:state()?.data,writer}}><Surface/></AppProvider>);
