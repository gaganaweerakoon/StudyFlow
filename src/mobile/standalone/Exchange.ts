import type {Command,Intent,Mirror} from '../../companion/sharedFocus';
import {uploadFiles,receiveFiles} from './files';
import {prepare,applyCommit,acknowledge,recoverMissingReceipt,confirmMatchingSnapshot} from './transactions';
import {useEffect,useRef,useState} from 'react';
import {native} from './Lan';
import {encodePhone} from './projection';
import type {Data} from './model';
import type {workspace} from './storage';
import {Client,type Plan,type Choice} from './client';
import {startNewPair,deletions,hasSyncHistory} from './journal';

type Store=Awaited<ReturnType<typeof workspace>>;
type Decision={plan:Plan;choices:Record<string,Choice>};
export function useLanExchange(data:Data,saved:boolean,store:Store,current:()=>Data,editor:boolean,adopt:(data:Data)=>void){
  const [status,report]=useState('Offline');
  const [busy,wait]=useState(false);
  const [plan,show]=useState<Plan>();
  const [focus,mirror]=useState<Mirror>();
  const [controlling,setControlling]=useState(false);
  const [notice,notify]=useState('');
  const pendingControl=useRef<Command|undefined>(undefined);
  const [step,progress]=useState<number>();
  const [problem,fail]=useState('');
  const [peer,name]=useState('');
  const latest=useRef({data,saved,current,editor});
  latest.current={data,saved,current,editor};
  const trigger=useRef<(decision?:Decision)=>void>(()=>{});
  const paused=!!data.lan?.paused;
  useEffect(()=>{
    if(!window.StudyFlowLan||paused){
      report(paused?'Paused':'Offline');
      show(undefined);
      wait(false);
      return;
    }
    let stopped=false,running=false,suspended=false,pairing=false,wake=false;
    let queued:Decision|undefined;
    let currentPlan:Plan|undefined;
    let control=new AbortController();
    let connection:Client|undefined;
    let pin='',pair='',last=0,live=false;
    let timer:number;
    let delay=500;
    function interrupt(){
      if(pendingControl.current)notify('Connection interrupted. Check the timer on Windows.');
      pendingControl.current=undefined;
      setControlling(false);
      // The running clock belongs to Windows. Keep its last anchor through a
      // network loss without creating a second local timer or queuing stale controls.
      const retain=!stopped && !pairing && latest.current.data.lan?.peer===pin+'|'+pair;
      mirror(previous=>retain&&previous?.active?{...previous,disconnected:true}:undefined);
      control.abort();
      control=new AbortController();
      connection=undefined;
      live=false;
      queued=undefined;
      currentPlan=undefined;
      show(undefined);
      clearTimeout(timer);
    }
    function schedule(ms:number){
      clearTimeout(timer);
      if(!stopped&&!suspended&&!pairing&&!document.hidden)timer=window.setTimeout(()=>void run(),ms);
    }
    async function run(decision?:Decision){
      if(stopped||running||suspended||pairing||document.hidden)return;
      const source=latest.current;
      if(!source.saved||source.data!==source.current()){
        report('Waiting for the phone save.');
        schedule(500);
        return;
      }
      if(connection&&(Date.now()-last>=3000||Date.now()<last))interrupt();
      running=true;
      const signal=control.signal;
      function check(){
        signal.throwIfAborted();
        if(source.data!==source.current()||!latest.current.saved||document.hidden)
          throw Error('Phone changed. Rechecking both workspaces.');
      }
      try{
        const device=await native('status',{},signal);
        signal.throwIfAborted();
        if(!decision&&connection&&source.data!==source.current()){
          delay=100;
          return;
        }
        check();
        const confirmation=device.pin&&device.confirm?await native('ping',{},signal):undefined;
        if(!device.pin||device.confirm){
          interrupt();
          mirror(undefined);
          report(device.confirm?'Waiting for confirmation':'Offline');
          delay=confirmation?.connected?100:2000;
          return;
        }
        name(device.pc??'Windows');
        let state=store.journal();
        if(connection&&(pin!==device.pin||pair!==device.pairId))throw Error('Pairing changed.');
        const hello=!connection;
        if(!connection){
          if(decision)throw Error('Review expired.');
          report('Connecting…');
          const ping=await native('ping',{},signal);
          check();
          if(!ping.connected||!ping.pairId||(device.pairId&&device.pairId!==ping.pairId))
            throw Error('Confirm a compatible Windows peer.');
          pair=ping.pairId;
          pin=device.pin;
          const binding=pin+'|'+pair;
          if(state.peer&&state.peer!==binding){
            // A new confirmed QR pairing has no shared history with the old pair.
            await store.transition(state.rev,j=>{
              check();
              startNewPair(j);
            });
            state=store.journal();
          }
          const identity={pin,pairId:pair};
          connection=new Client(state.phone,state.pc??null,(action,fields,control)=>
            native(action,{...fields,...identity},control),signal,true);
        }
        const client=connection;
        if(decision&&(decision.plan.id!==currentPlan?.id||decision.plan.pcRev!==currentPlan.pcRev||decision.plan.phoneRev!==state.rev))throw Error('Review expired.');
        if(decision){wait(true);fail('');progress(0)}
        const command=!hello&&!decision?pendingControl.current:undefined;
        let reply=await client.send(state.rev,state.baseline??null,hello?
          {action:'hello',receipt:state.receipt,...(hasSyncHistory(state)?{history:true as const}:{})}:decision?
          {action:'decide',choices:decision.choices,planId:decision.plan.id,pcRev:decision.plan.pcRev}:{action:'poll',control:command},decision ? progress : undefined);
        signal.throwIfAborted();
        function updateClock(value:typeof reply.focus){
          if(value)mirror({...value,received:Date.now()});
        }
        updateClock(reply.focus);
        if(command){
          pendingControl.current=undefined;
          setControlling(false);
          notify(reply.focus?.accepted?'':'The timer changed. Check its current state and try again.');
        }
        // A local save can finish during a metadata-only heartbeat. Its reply
        // carries no records or decision. Keep the ordered session and poll the
        // new durable revision, without applying anything from the old one.
        if(!hello&&!decision&&(reply.action==='live'||reply.action==='pending')&&source.data!==source.current()){
          signal.throwIfAborted();
          last=Date.now();
          delay=100;
          return;
        }
        check();
        if(!state.pc){
          if(reply.action==='commit')throw Error('Unexpected commit before pairing.');
          const pc=reply.pc;
          await store.transition(state.rev,j=>{check();j.pc=pc;j.peer=pin+"|"+pair});
          check();
        }
        if(hello&&state.receipt&&reply.action==='snapshot'){
          if(reply.baseline!==state.receipt){
            await recoverMissingReceipt(store,state.rev,state.receipt,check);
            throw Error('Windows sync history changed. Reconnecting for a fresh review.');
          }
          await acknowledge(store,state.receipt,check);
          state=store.journal();
        }
        if(hello&&reply.action==='review'&&reply.plan.pcImport&&state.stage){
          // A fresh offer proves Windows has no old commit to recover.
          await store.transition(state.rev,j=>{
            check();
            if(j.baseline||j.receipt)throw Error('Recover the current import first.');
            delete j.stage;
          });
          state=store.journal();
        }
        if(reply.action==='snapshot'){
          if(!state.baseline&&!state.receipt&&!(hasSyncHistory(state)&&reply.recovery))
            throw Error('Update StudyFlow on Windows before the first import. No phone records were sent.');
          if(state.stage)await store.transition(state.rev,j=>{check();delete j.stage});
          report('Checking pending changes…');
          const local=await encodePhone(source.data);
          const raw=client.supportsFiles?await uploadFiles(local,reply.assets??[]):local;
          check();
          reply=await client.send(state.rev,state.baseline??null,{action:'snapshot',raw,deleted:deletions(state)});
          check();
          if(reply.action==='live'&&state.baseline&&reply.baseline===state.baseline){
            await confirmMatchingSnapshot(store,state.rev,state.baseline,check);
            check();
          }
        }
        function writable(){
          check();
          if(latest.current.editor||document.querySelector('main:not([hidden]) [data-dirty=true]'))
            throw Error('Finish the active editor before applying changes.');
        }
        async function verifyPair(){
          const identity={pin,pairId:pair};
          const active=await native('ping',identity,signal);
          if(!active.connected||active.pairId!==pair)throw Error('Pairing changed.');
          writable();
        }
        if(reply.action==='prepare'){
          writable();
          const tx=reply.tx;
          const importing=reply.pcImport===true;
          if(importing)progress(1);
          if(client.supportsFiles)reply.raw=await receiveFiles(
            reply.raw,reply.pcImport?'{"notes":[]}':await encodePhone(source.data));
          await prepare(store,source.data,reply,live&&Date.now()-last<3000,writable,currentPlan,importing ? progress : undefined);
          if(importing)progress(4);
          await verifyPair();
          writable();
          reply=await client.send(state.rev,state.baseline??null,{action:'ready',tx},importing ? fraction=>progress(4+fraction*.9) : undefined);
          check();
          if(reply.action!=='commit')throw Error('Commit uncertain. Reconnecting.');
        }
        if(reply.action==='commit'){
          await verifyPair();
          const tx=reply.tx;
          if(state.receipt!==tx){
            if(client.supportsFiles){
              const stage=store.journal().stage;
              if(!stage||stage.tx!==tx)throw Error('Missing prepared files. Recovery required.');
              reply.raw=await receiveFiles(reply.raw,stage.raw);
            }
            const committed=await applyCommit(store,reply,writable);
            if(source.current()===source.data)adopt(committed);
            if(currentPlan?.pcImport)progress(5);
          }
          signal.throwIfAborted();
          const applied=store.journal();
          reply=await client.send(applied.rev,tx,{action:'ack',tx});
          if(reply.baseline!==tx)throw Error('Waiting for Windows receipt.');
          await acknowledge(store,tx,()=>signal.throwIfAborted());
          updateClock(reply.focus);
          if(currentPlan?.pcImport){progress(6);fail('')}
          currentPlan=undefined;
          show(undefined);
        }
        last=Date.now();
        delay=500;
        switch(reply.action){
          case 'review':live=false;currentPlan=reply.plan;progress(undefined);show(reply.plan.pcImport?reply.plan:undefined);report(reply.plan.pcImport?'Ready to import':'Review offline changes on Windows.');break;
          case 'pending':
            if(currentPlan?.pcImport && currentPlan.phoneRev===store.journal().rev)show(currentPlan);
            report(currentPlan?.pcImport?'Ready to import':currentPlan?'Review offline changes on Windows.':'Waiting for Windows');
            break;
          case 'live':fail('');live=true;currentPlan=undefined;show(undefined);report('Live');break;
          default:throw Error('Recovery required. No phone records changed.');
        }
      }catch(error){
        if(!signal.aborted){
          if(currentPlan?.pcImport||decision){fail(String(error));progress(undefined)}
          interrupt();
          report(String(error));
          delay=Math.min(15000,delay*2);
        }
      }finally{
        running=false;
        if(!stopped&&queued){
          const next=queued;
          queued=undefined;
          void run(next);
        }else if(!stopped){
          wait(false);
          schedule(wake?Math.min(100,delay):delay);
          wake=false;
        }
      }
    }
    function reset(){
      progress(undefined);
      interrupt();
      report('Interrupted');
      delay=500;
      if(running)wake=true;
      schedule(0);
    }
    function suspend(){suspended=true;interrupt();report('Interrupted')}
    function resume(){suspended=false;reset()}
    function edited(){if(running)wake=true;else schedule(100)}
    function changingPair(event:Event){
      pairing=(event as CustomEvent<boolean>).detail;
      reset();
    }
    window.addEventListener('studyflow-lan-pause',suspend);
    window.addEventListener('studyflow-lan-reset',resume);
    window.addEventListener('studyflow-lan-network',reset);
    window.addEventListener('studyflow-lan-pairing',changingPair);
    window.addEventListener('studyflow-lan-saved',edited);
    trigger.current=decision=>{
      if(decision&&running){queued=decision;wait(true)}
      else if(running)wake=true;
      else void run(decision);
    };
    document.addEventListener('visibilitychange',reset);
    window.addEventListener('offline',reset);
    window.addEventListener('online',reset);
    window.addEventListener('pagehide',reset);
    window.addEventListener('pageshow',reset);
    schedule(0);
    return ()=>{
      stopped=true;
      window.removeEventListener('studyflow-lan-pause',suspend);
      window.removeEventListener('studyflow-lan-reset',resume);
      window.removeEventListener('studyflow-lan-network',reset);
      window.removeEventListener('studyflow-lan-pairing',changingPair);
      window.removeEventListener('studyflow-lan-saved',edited);
      interrupt();
      trigger.current=()=>{};
      document.removeEventListener('visibilitychange',reset);
      window.removeEventListener('offline',reset);
      window.removeEventListener('online',reset);
      window.removeEventListener('pagehide',reset);
      window.removeEventListener('pageshow',reset);
    };
  },[paused,store]);
  function controlFocus(intent:Intent){
    if(!focus||focus.disconnected||pendingControl.current||Date.now()-focus.received>3000){
      notify('Waiting for the Windows timer. Try again when connected.');
      return;
    }
    pendingControl.current={token:focus.token,intent};
    setControlling(true);
    notify('');
    trigger.current();
  }
  return {status,focus,standalone:()=>{if(focus?.disconnected)mirror(undefined)},controlling,controlFocus,notice,step,problem,busy:busy||!saved,plan,peer,sync:()=>trigger.current(),decide:(decision:Decision)=>trigger.current(decision)};
}
