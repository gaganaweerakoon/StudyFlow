import {personal,acceptProgress} from './personal';
import {dotSession, relayConfirmed} from './dotSession';
import {FocusClock,phoneFocus,onPhone} from '../../companion/liveFocus';
import {uploadFiles,receiveFiles} from './files';
import {prepare,applyCommit,acknowledge,recoverMissingReceipt,confirmMatchingSnapshot} from './transactions';
import {useEffect,useRef,useState} from 'react';
import {native} from './Lan';
import {encodePhone} from './projection';
import type {Data} from './model';
import type {workspace} from './storage';
import {Client,type Plan,type Choice} from './client';
import {snapshotChanges,hasSyncHistory} from './journal';

type Store=Awaited<ReturnType<typeof workspace>>;
type Decision={plan:Plan;choices:Record<string,Choice>};
export function useLanExchange(data:Data,saved:boolean,store:Store,current:()=>Data,editor:boolean,adopt:(data:Data)=>void, save:(patch:Partial<Data>)=>void){
  const [status,report]=useState('Offline');
  const [busy,wait]=useState(false);
  const [plan,show]=useState<Plan>();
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
    let clock = new FocusClock();
    let pin='',pair='',last=0,live=false;
    let timer:number;
    let delay=500;
    let background=false;
    function keepConnected(enabled:boolean){
      enabled=enabled&&!!window.StudyFlowLan?.keepConnected;
      if(background===enabled)return;
      background=enabled;
      window.StudyFlowLan?.keepConnected?.(enabled);
    }
    const hidden=()=>document.hidden&&!background;
    let due=Infinity;
    function cancelPoll(){
      clearTimeout(timer);
      due=Infinity;
      if(background)window.StudyFlowLan?.pollAfter?.(-1);
    }
    function poll(){
      if(due===Infinity)return;
      const remaining=due-performance.now();
      if(remaining>2){schedule(Math.ceil(remaining));return}
      cancelPoll();
      void run();
    }
    function interrupt(){
      dotSession(null, 0);
      control.abort();
      control=new AbortController();
      connection=undefined;
      live=false;
      queued=undefined;
      currentPlan=undefined;
      show(undefined);
      cancelPoll();
    }
    function schedule(ms:number){
      cancelPoll();
      if(stopped||suspended||pairing||hidden())return;
      due=performance.now()+ms;
      timer=window.setTimeout(poll,ms);
      if(background)window.StudyFlowLan?.pollAfter?.(ms);
    }
    async function run(decision?:Decision){
      if(stopped||running||suspended||pairing||hidden())return;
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
        if(source.data!==source.current()||!latest.current.saved||hidden())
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
        keepConnected(!!device.pin&&!device.confirm&&!!source.data.lan&&!!store.journal().baseline);
        const confirmation=device.pin&&device.confirm?await native('ping',{},signal):undefined;
        if(!device.pin||device.confirm){
          interrupt();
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
          const sample = new FocusClock();
          const timed = async (action:string, fields:object, control?:AbortSignal) => {
            const sent = Date.now(), started = performance.now();
            const reply = await native(action, fields, control);
            if (reply.connected || reply.accepted)
              sample.observe(sent, Date.now(), performance.now()-started, reply.clockMs);
            return reply;
          };
          const ping=await timed('ping',{},signal);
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
              delete j.pc;delete j.peer;delete j.stage;delete j.baseline;
              delete j.receipt;delete j.applied;delete j.receiptRev;
              j.resetRev=j.rev;
            });
            state=store.journal();
          }
          const identity={pin,pairId:pair};
          clock = sample;
          connection=new Client(state.phone,state.pc??null,(action,fields,control)=>
            timed(action,{...fields,...identity},control),signal);
        }
        const client=connection;
        if(decision&&(decision.plan.id!==currentPlan?.id||decision.plan.pcRev!==currentPlan.pcRev||decision.plan.phoneRev!==state.rev))throw Error('Review expired.');
        if(decision)wait(true);
        const offset = clock.offset;
        let reply=await client.send(state.rev,state.baseline??null,hello?
          {action:'hello',receipt:state.receipt,...(hasSyncHistory(state)?{history:true as const}:{})}:decision?
          {action:'decide',choices:decision.choices,planId:decision.plan.id,pcRev:decision.plan.pcRev}:{action:'poll'},
          !decision&&state.baseline&&!state.receipt&&!state.stage ? phoneFocus(source.data,state.pending,offset) : undefined,
          client.supportsProgress&&!hello&&!decision&&state.baseline&&!state.receipt&&!state.stage
            ? personal(source.data):undefined);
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
        if(reply.focus && state.baseline && reply.baseline===state.baseline &&
           (reply.action==='live'||reply.action==='pending'||reply.action==='snapshot')){
          const timer=onPhone(source.data,reply.focus,offset);
          // Only relay a matching committed timer after a validated live reply.
          // Changed timers pass through the normal save queue first.
          relayConfirmed(source.data, timer, reply.focus.active?.id);
          if(timer!==source.data.timer){
            // Use the ordinary serial save queue. Never submit a snapshot from
            // the render preceding a remote timer change.
            save({timer});
            if(reply.action==='snapshot')interrupt();
            delay=100;
            return;
          }
        }
        if(client.supportsProgress&&reply.progress&&state.baseline&&reply.baseline===state.baseline&&
           (reply.action==='live'||reply.action==='pending')){
          save(acceptProgress(source.data,reply.progress));
          last=Date.now();
          delay=100;
          return;
        }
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
          reply=await client.send(state.rev,state.baseline??null,{action:'snapshot',raw,...snapshotChanges(state)});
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
          if(client.supportsFiles)reply.raw=await receiveFiles(
            reply.raw,reply.pcImport?'{"notes":[]}':await encodePhone(source.data));
          await prepare(store,source.data,reply,live&&Date.now()-last<3000,writable,currentPlan);
          await verifyPair();
          writable();
          reply=await client.send(state.rev,state.baseline??null,{action:'ready',tx});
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
          }
          signal.throwIfAborted();
          const applied=store.journal();
          reply=await client.send(applied.rev,tx,{action:'ack',tx});
          if(reply.baseline!==tx)throw Error('Waiting for Windows receipt.');
          await acknowledge(store,tx,()=>signal.throwIfAborted());
          currentPlan=undefined;
          show(undefined);
        }
        last=Date.now();
        delay=500;
        switch(reply.action){
          case 'review':live=false;currentPlan=reply.plan;show(reply.plan);report('Review pending changes.');break;
          case 'pending':
            if(currentPlan?.phoneRev===store.journal().rev)show(currentPlan);
            report('Awaiting review');
            break;
          case 'live':live=true;currentPlan=undefined;show(undefined);report('Live');break;
          default:throw Error('Recovery required. No phone records changed.');
        }
      }catch(error){
        if(!signal.aborted){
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
      interrupt();
      report('Interrupted');
      delay=500;
      if(running)wake=true;
      schedule(0);
    }
    function suspend(){suspended=true;interrupt();report('Interrupted')}
    function resume(){suspended=false;reset()}
    function edited(){if(running)wake=true;else schedule(100)}
    function visibility(){if(!background)reset()}
    function changingPair(event:Event){
      keepConnected(false);
      pairing=(event as CustomEvent<boolean>).detail;
      reset();
    }
    window.addEventListener('studyflow-lan-poll',poll);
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
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('offline',reset);
    window.addEventListener('online',reset);
    window.addEventListener('pagehide',reset);
    window.addEventListener('pageshow',reset);
    schedule(0);
    return ()=>{
      stopped=true;
      keepConnected(false);
      window.removeEventListener('studyflow-lan-poll',poll);
      window.removeEventListener('studyflow-lan-pause',suspend);
      window.removeEventListener('studyflow-lan-reset',resume);
      window.removeEventListener('studyflow-lan-network',reset);
      window.removeEventListener('studyflow-lan-pairing',changingPair);
      window.removeEventListener('studyflow-lan-saved',edited);
      interrupt();
      trigger.current=()=>{};
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('offline',reset);
      window.removeEventListener('online',reset);
      window.removeEventListener('pagehide',reset);
      window.removeEventListener('pageshow',reset);
    };
  },[paused,store,save]);
  return {status,busy:busy||!saved,plan,peer,sync:()=>trigger.current(),decide:(decision:Decision)=>trigger.current(decision)};
}
