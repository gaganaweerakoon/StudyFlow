import {useEffect,useRef,useState} from 'react';
import {native} from './Lan';
import {encodeRecords,pick} from '../../companion/records';
import type {Data} from './model';
import type {workspace} from './storage';
import {Client,type Plan,type Choice} from './client';
import {deletions} from './journal';

type Store=Awaited<ReturnType<typeof workspace>>;
type Decision={plan:Plan;choices:Record<string,Choice>};
export function useLanExchange(data:Data,saved:boolean,store:Store,current:()=>Data,editor:boolean){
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
      return;
    }
    let stopped=false,running=false;
    let control=new AbortController();
    let connection:Client|undefined;
    let pin='',last=0;
    let timer:number;
    let delay=500;
    function interrupt(){
      control.abort();
      control=new AbortController();
      connection=undefined;
      show(undefined);
      clearTimeout(timer);
    }
    function schedule(ms:number){
      clearTimeout(timer);
      if(!stopped&&!document.hidden)timer=window.setTimeout(()=>void run(),ms);
    }
    async function run(decision?:Decision){
      if(stopped||running||document.hidden)return;
      const source=latest.current;
      if(!source.saved||source.editor||source.data!==source.current()){
        interrupt();
        report('Waiting for the phone save.');
        schedule(500);
        return;
      }
      if(connection&&(Date.now()-last>=3000||Date.now()<last))interrupt();
      running=true;
      const signal=control.signal;
      function check(){
        signal.throwIfAborted();
        if(source.data!==source.current()||latest.current.editor||!latest.current.saved||document.hidden)
          throw Error('Phone changed. Rechecking both workspaces.');
      }
      try{
        const device=await native('status',{},signal);
        check();
        if(!device.pin||device.confirm){
          interrupt();
          report(device.confirm?'Waiting for confirmation':'Offline');
          delay=2000;
          return;
        }
        name(device.pc??'Windows');
        const state=store.journal();
        if(connection&&pin!==device.pin)throw Error('Pairing changed.');
        if(state.peer&&state.peer!==device.pin)throw Error('Pairing changed. Forget the old workspace before linking.');
        const hello=!connection;
        if(!connection){
          if(decision)throw Error('Review expired.');
          report('Connecting…');
          pin=device.pin;
          connection=new Client(state.phone,state.pc??null,native,signal);
        }
        const client=connection;
        if(decision&&decision.plan.phoneRev!==state.rev)throw Error('Review expired.');
        if(decision)wait(true);
        let reply=await client.send(state.rev,state.baseline??null,hello?
          {action:'hello',receipt:state.receipt}:decision?
          {action:'decide',choices:decision.choices,planId:decision.plan.id,pcRev:decision.plan.pcRev}:{action:'poll'});
        check();
        if(!state.pc){
          const pc=reply.pc;
          await store.transition(state.rev,j=>{check();j.pc=pc;j.peer=pin});
          check();
        }
        if(reply.action==='snapshot'){
          report('Checking pending changes…');
          const raw=await encodeRecords(pick(source.data));
          check();
          reply=await client.send(state.rev,state.baseline??null,{action:'snapshot',raw,deleted:deletions(state)});
          check();
        }
        last=Date.now();
        delay=500;
        switch(reply.action){
          case 'review':show(reply.plan);report('Review pending changes.');break;
          case 'pending':report('Awaiting review');break;
          case 'live':show(undefined);report('Live');break;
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
        if(!stopped){wait(false);schedule(delay)}
      }
    }
    function reset(){
      interrupt();
      report('Interrupted');
      schedule(0);
    }
    trigger.current=decision=>void run(decision);
    document.addEventListener('visibilitychange',reset);
    window.addEventListener('offline',reset);
    window.addEventListener('online',reset);
    window.addEventListener('pagehide',reset);
    window.addEventListener('pageshow',reset);
    schedule(0);
    return ()=>{
      stopped=true;
      interrupt();
      trigger.current=()=>{};
      document.removeEventListener('visibilitychange',reset);
      window.removeEventListener('offline',reset);
      window.removeEventListener('online',reset);
      window.removeEventListener('pagehide',reset);
      window.removeEventListener('pageshow',reset);
    };
  },[paused,store]);
  useEffect(()=>{if(!saved)show(undefined)},[saved]);
  return {status,busy,plan,peer,sync:()=>trigger.current(),decide:(decision:Decision)=>trigger.current(decision)};
}
