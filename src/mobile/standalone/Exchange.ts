import {uploadFiles,receiveFiles} from './files';
import {prepare,applyCommit,acknowledge,recoverMissingReceipt,confirmMatchingSnapshot} from './transactions';
import {useEffect,useRef,useState} from 'react';
import {native} from './Lan';
import {encodePhone} from './projection';
import type {Data} from './model';
import type {workspace} from './storage';
import {Client,type Plan,type Choice} from './client';
import {deletions} from './journal';

type Store=Awaited<ReturnType<typeof workspace>>;
type Decision={plan:Plan;choices:Record<string,Choice>};
export function useLanExchange(data:Data,saved:boolean,store:Store,current:()=>Data,editor:boolean,adopt:(data:Data)=>void){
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
    let pin='',pair='',last=0,live=false;
    let timer:number;
    let delay=500;
    function interrupt(){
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
              delete j.pc;delete j.peer;delete j.stage;delete j.baseline;
              delete j.receipt;delete j.applied;delete j.receiptRev;
              j.resetRev=j.rev;
            });
            state=store.journal();
          }
          const identity={pin,pairId:pair};
          connection=new Client(state.phone,state.pc??null,(action,fields,control)=>
            native(action,{...fields,...identity},control),signal);
        }
        const client=connection;
        if(decision&&(decision.plan.id!==currentPlan?.id||decision.plan.pcRev!==currentPlan.pcRev||decision.plan.phoneRev!==state.rev))throw Error('Review expired.');
        if(decision)wait(true);
        let reply=await client.send(state.rev,state.baseline??null,hello?
          {action:'hello',receipt:state.receipt}:decision?
          {action:'decide',choices:decision.choices,planId:decision.plan.id,pcRev:decision.plan.pcRev}:{action:'poll'});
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
        if(reply.action==='snapshot'){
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
        if(reply.action==='review'){
          const auto:Record<string,Choice>={};
          for(const row of reply.plan.rows){
            if(!row.options.length||row.kind==='unsupported')continue;
            if(!state.baseline)auto[row.id]=row.options.includes('pc')?'pc':row.options[0];
            else if(row.source&&row.options.includes(row.source))auto[row.id]=row.source;
            else if(row.options.includes('merge'))auto[row.id]='merge';
            else if(row.options.includes('pc'))auto[row.id]='pc';
            else auto[row.id]=row.options[0];
          }
          if(Object.keys(auto).length){
            currentPlan=reply.plan;
            reply=await client.send(state.rev,state.baseline??null,{action:'decide',choices:auto,planId:reply.plan.id,pcRev:reply.plan.pcRev});
            check();
          }else{
            live=true;
            currentPlan=undefined;
            show(undefined);
            report('Live');
            last=Date.now();
            delay=500;
            return;
          }
        }
        if(reply.action==='prepare'){
          writable();
          const tx=reply.tx;
          if(client.supportsFiles)reply.raw=await receiveFiles(reply.raw,await encodePhone(source.data));
          await prepare(store,source.data,reply,true,writable,currentPlan);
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
          case 'review':live=false;currentPlan=reply.plan;show(undefined);report('Syncing…');break;
          case 'pending':
            show(undefined);
            report('Syncing…');
            break;
          case 'live':live=true;currentPlan=undefined;show(undefined);report('Live');break;
          default:throw Error('Recovery required. No phone records changed.');
        }
      }catch(error){
        if(!signal.aborted){
          interrupt();
          report(String(error));
          delay=Math.min(5000,delay*2);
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
  return {status,busy:busy||!saved,plan,peer,sync:()=>trigger.current(),decide:(decision:Decision)=>trigger.current(decision)};
}
