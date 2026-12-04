import { createRoot } from 'react-dom/client';
import { openBrowserWorkspace } from '../../src/browserWorkspace';
import { AppProvider, useApp, type WorkspaceSnapshot } from '../../src/context/AppContext';
import { AssistantProvider, useAssistant } from '../../src/assistant/AssistantContext';
import { AssistantChat } from '../../src/assistant/AssistantChat';
import { AuthProvider } from '../../src/firebase/AuthContext';
import { useState } from 'react';
import { snapshotWriter, type StoredSnapshot } from '../../src/desktop/storage';
import '../../src/index.css';

const accountA='synthetic-pip-memory-a', accountB='synthetic-pip-memory-b';
const signedState=(uid:string):WorkspaceSnapshot=>({
  theme:'light',accentColor:'#4f46e5',density:'comfortable',dashboardWidgets:[],
  subjects:[],tasks:[],notes:[],goals:[],folders:[],sessions:[],decks:[],flashcards:[],
  exams:[],quizzes:[],focusHistory:[],challenges:[],notifications:[],xpPoints:0,
  preferences:{name:'Fixture learner',email:'',major:'',pomodoroFocusMin:25,pomodoroBreakMin:5,
    breaksEnabled:true,autoStartBreaks:false,ambientSound:'None',desktopNotifications:false,
    examReminders:false,weeklyDigest:false,reducedMotion:true,highContrastText:false,showFocusStreak:false,
    localBackupAuto:false,pipMemoryEnabled:true,pipMemory:uid===accountA
      ? {feedback:'ORIGINAL_VERIFIED_FEEDBACK',materials:'ORIGINAL_VERIFIED_SIBLING'}
      : {feedback:'SECOND_ACCOUNT_ONLY'}},
});
type TestWorkspace=Awaited<ReturnType<typeof openBrowserWorkspace>>;
async function setup(uid:string) {
  let workspace = await openBrowserWorkspace(uid);
  if(!workspace.initial){
    await workspace.writer.save(signedState(uid));
    workspace.close();
    workspace = await openBrowserWorkspace(uid);
  }
  return workspace;
}
const state = {ordinary:0,exact:0, settled:0, held:false, release:undefined as (()=>void)|undefined,
  mode:'success' as 'success'|'hold'|'reject'|'noop', oldReject:false};
Object.assign(window,{
 fixtureMemory:{
   mode(value:typeof state.mode){state.mode=value;},
   rejectLegacy(){state.oldReject=true;},
   held:()=>state.held,
   counts:()=>({ordinary:state.ordinary,exact:state.exact,settled:state.settled}),
   release(){state.release?.();},
   async writeFromOtherTab(){
     const outsider=await openBrowserWorkspace(accountA);
     try {
       const durable=outsider.initial!;
       await outsider.writer.save({...durable,preferences:{...durable.preferences,
         pipMemory:{...durable.preferences.pipMemory,feedback:'EXTERNALLY_SAVED_OTHER_TAB'}}});
     } finally { outsider.close(); }
   },
 },
});
function instrument(workspace:TestWorkspace,uid:string) {
  const save=workspace.writer.save.bind(workspace.writer);
  workspace.writer.save=async data=>{
    if(uid===accountA) {
      state.ordinary++;
      if(state.oldReject)throw Error('Fixture ordinary persistence rejected');
    }
    return save(data);
  };
  // Exact operation instrumentation added only when the real writer advertises it.
  const writer=workspace.writer as typeof workspace.writer & { commitPipMemoryWorkspace?: (
    build:()=>WorkspaceSnapshot, verify:()=>void,
  )=>Promise<WorkspaceSnapshot> };
  const exact=writer.commitPipMemoryWorkspace?.bind(writer);
  if(exact)writer.commitPipMemoryWorkspace=async (build,verify)=>{
    if(uid===accountA){
      state.exact++;
      if(state.mode==='reject')throw Error('Fixture verified save rejected before storage');
      if(state.mode==='noop')return undefined as never;
      if(state.mode==='hold'){
        state.held=true;
        await new Promise<void>(resolve=>{state.release=resolve;});
        state.held=false;
      }
    }
    try { return await exact(build,verify); } finally { if(uid===accountA)state.settled++; }
  };
}

function Surface({ uid }: { uid:string }){
  const app=useApp();
  const assistant=useAssistant();
  return <>
    {new URLSearchParams(location.search).has('natural') && <button type="button" onClick={()=>{
      const chat=assistant.conversations.find(row=>row.messages.some(message=>
        message.role==='user' && message.text==='Please remember this feedback preference: NATURAL_REOPENED_CARD_VALUE'));
      if(chat)assistant.switchChat(chat.id);
    }}>Open stored natural review chat</button>}
    <button type="button" onClick={()=>app.updatePreferences({pipMemory:{...app.preferences.pipMemory,materials:'EDITED_SIBLING_DURING_SAVE'}})}>
      Edit sibling preference
    </button>
    <button type="button" onClick={()=>app.updatePreferences({pipMemory:{...app.preferences.pipMemory,feedback:'LATER_SAME_FIELD_EDIT'}})}>
      Edit reviewed field independently
    </button>
    <button type="button" onClick={()=>app.updatePreferences({major:'Ordinary desktop baseline edit'})}>Edit ordinary workspace preference</button>
    <button type="button" onClick={()=>app.updatePreferences({pipMemoryEnabled:false})}>Disable fixture memory</button>
    <button type="button" onClick={()=>app.updatePreferences({pipMemoryEnabled:true})}>Enable fixture memory</button>
    <output hidden data-testid="memory-state">{JSON.stringify({uid,memory:app.preferences.pipMemory,enabled:app.preferences.pipMemoryEnabled})}</output>
    <div className="h-[calc(100vh-4rem)]"><AssistantChat /></div>
  </>;
}

function Fixture({a,b}:{a:TestWorkspace;b:TestWorkspace}){
  const [uid,setUid]=useState(accountA);
  return <>
    <button type="button" onClick={()=>setUid(accountB)}>Switch fixture account</button>
    <AppProvider key={uid} workspace={uid===accountA?a:b} browserUserId={uid}>
      <AuthProvider><AssistantProvider browserScope={uid}><Surface uid={uid} /></AssistantProvider></AuthProvider>
    </AppProvider>
  </>;
}
// Synthetic native adapter using the real desktop revision/CAS queue and its
// public flush() (the same call gated by setup's Tauri close handler). This
// does not emulate native CloseRequested or claim a shipped Windows runtime.
const desktopKey='synthetic-desktop-pip-memory-durable';
function DesktopFixture({workspace}:{workspace:TestWorkspace}){
  const [mounted,setMounted]=useState(true);
  return <>
    <button type="button" onClick={()=>setMounted(false)}>Unmount fixture workspace</button>
    {mounted&&<AppProvider workspace={workspace}>
      <AuthProvider><AssistantProvider browserScope="desktop-memory-fixture"><Surface uid={accountA} /></AssistantProvider></AuthProvider>
    </AppProvider>}
  </>;
}
function startDesktop(){
  const load=async ():Promise<StoredSnapshot<WorkspaceSnapshot>>=>JSON.parse(localStorage.getItem(desktopKey)??'null');
  if(!localStorage.getItem(desktopKey))localStorage.setItem(desktopKey,JSON.stringify({data:signedState(accountA),revision:0}));
  void load().then(initial=>{
    let held=false;
    let holdNextProof=false;
    let holdNextOrdinary=false;
    let ordinaryHeld=false;
    let releaseOrdinary:(()=>void)|undefined;
    let tracked=0;
    let returnProofFailure=false;
    let closeState='idle';
    let resume: (()=>void)|undefined;
    const writer=snapshotWriter<WorkspaceSnapshot>('workspace',initial.revision,{
      load:async ()=>{
        if(holdNextProof){
          holdNextProof=false;
          held=true;
          await new Promise<void>(resolve=>{resume=resolve;});
          held=false;
          if(returnProofFailure)throw Error('Mock native readback is unavailable.');
        }
        return load();
      },
      save:async (_document,revision,data)=>{
        if(holdNextOrdinary){
          holdNextOrdinary=false;
          ordinaryHeld=true;
          await new Promise<void>(resolve=>{releaseOrdinary=resolve;});
          ordinaryHeld=false;
        }
        const current=await load();
        if(current.revision!==revision)throw Error('Synthetic native revision conflict.');
        if(current.data.preferences.pipMemory?.feedback!==data.preferences.pipMemory?.feedback)holdNextProof=true;
        localStorage.setItem(desktopKey,JSON.stringify({data,revision:revision+1}));
        return revision+1;
      },
    });
    const track=writer.save.trackDeferredWrites;
    writer.save.trackDeferredWrites=completion=>{tracked++;track(completion);};
    Object.assign(window,{
      fixtureDesktopMemory:{
        held:()=>held,
        holdOrdinary(){holdNextOrdinary=true;},
        ordinaryHeld:()=>ordinaryHeld,
        releaseOrdinary(){releaseOrdinary?.();},
        tracked:()=>tracked,
        release(fail:boolean=false){returnProofFailure=fail;resume?.();},
        requestCloseFlush(){
          closeState='waiting';
          void writer.flush().then(()=>{closeState='flushed';},()=>{closeState='rejected';});
        },
        closeState:()=>closeState,
        stored:load,
      },
    });
    const workspace={initial:initial.data,writer,close:()=>{}};
    createRoot(document.getElementById('root')!).render(<DesktopFixture workspace={workspace} />);
  });
}
async function start(){
  if(new URLSearchParams(location.search).has('desktop')) { startDesktop(); return; }

  const a=await setup(accountA);
  const b=await setup(accountB);
  instrument(a,accountA);
  instrument(b,accountB);
  createRoot(document.getElementById('root')!).render(<Fixture a={a} b={b} />);
}
void start().catch(error=>{document.body.textContent=String(error);});
