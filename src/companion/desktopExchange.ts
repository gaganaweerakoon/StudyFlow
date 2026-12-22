import {Session} from './session';
import {capabilities,limits,request,type Request,type Result} from './protocol';
import {invoke} from '@tauri-apps/api/core';
import {toPhone} from './desktopRecords';
import {encodeRecords,pack,unpack} from './records';
import type {WorkspaceSnapshot} from '../domain/workspaceTypes';

interface Incoming{peer:string;generation:string;packet:string|null}
interface Host{
  snapshot:WorkspaceSnapshot;
  apply:(w:WorkspaceSnapshot)=>void;
  save:()=>Promise<void>;
}
// Reward and achievement effects can publish a new snapshot during the SQLite write.
// Retry the durability check only. Never replay the merge or accept changed records.
export async function durableRecords(host:()=>Host, expected?:string){
  for(let attempt=0;;attempt++){
    const current=host();
    try {
      await current.save();
      const raw=await encodeRecords(toPhone(current.snapshot));
      if(expected!==undefined && raw!==expected)throw Error('Windows save changed. Checking both copies.');
      if(host().snapshot===current.snapshot)return {source:current,raw};
    } catch(error){
      if(!(error instanceof Error) || !error.message.startsWith('Workspace changed or is still saving.'))throw error;
    }
    if(attempt>=8)throw Error('Workspace is still saving. Retry after it is saved.');
    await new Promise(resolve=>setTimeout(resolve,150));
  }
}

interface Journal {
  pc:string; pcRev:number; revision:number; epoch:number; serial:number;
  changes:{key:string;deleted:boolean;revision:number}[];
  state:{phone?:string;baseline?:string};
}
const native=<T>(action:string,events?:object)=>invoke<T>('local_companion',{action,events});
let active:Session|undefined;
let running=false;
let paused=false;
let epoch=0;

function interrupt(reason:'interrupted'|'paused'|'revoked'='interrupted'){
  epoch++;
  active?.interrupt(reason);
  active=undefined;
}

export function watchWorkspace(host:()=>Host) {
  const reset=()=>interrupt();
  const events=['pageshow','pagehide','offline','online'] as const;
  for(const event of events)window.addEventListener(event,reset);
  document.addEventListener('visibilitychange',reset);
  const timer=setInterval(()=>{
    if(active&&!active.valid(Date.now()))interrupt();
    if(!document.hidden&&!paused)void serveWorkspace(host).catch(reset);
  },100);
  return ()=>{
    clearInterval(timer);
    for(const event of events)window.removeEventListener(event,reset);
    document.removeEventListener('visibilitychange',reset);
    reset();
  };
}

async function handle(q:Request,journal:Journal):Promise<Result>{
  if(q.action==='hello')return {action:'snapshot'};
  // Fail closed until a versioned reconciliation can be verified.
  throw Error('Review required. Both workspaces are unchanged.');
}

let journal:Journal;
export async function serveWorkspace(host:()=>Host){
  if(running||paused)return;
  running=true;
  const stamp=epoch;
  try {
    const link=await native<Incoming|null>('receive');
    if(!link||active&&link.peer!==active.peer){
      if(active)interrupt('revoked');
      return;
    }
    if(!link.packet||epoch!==stamp)return;
    const {peer,generation}=link;
    const binding={peer,generation};
    async function respond(value:object,synced=false){
      const packet=pack(JSON.stringify(value));
      if(packet.length>limits.packet)throw Error('Transfer too large. Both copies retained.');
      await native('respond',{...binding,packet,synced});
    }
    let q:Request|undefined;
    try{
      q=request(JSON.parse(unpack(link.packet)));
      if(q.action==='hello'){
        await host().save();
        journal=await native<Journal>('lan_state',binding);
        if(stamp!==epoch||journal.state.phone&&journal.state.phone!==q.phone)throw Error('Pairing changed.');
        active?.interrupt();
        active=new Session(peer,journal.pc,q,Date.now());
      }
      if(!active)throw Error('Open a new session.');
      const reply=await active.exchange(peer,q,async current=>{
        const result=await handle(current,journal);
        return {result,pcRev:journal.pcRev,baseline:journal.state.baseline??null};
      });
      if(stamp!==epoch)throw Error('Interrupted.');
      await respond(reply,reply.action==='live'&&q.action==='ack');
    }catch(e){
      const error=e instanceof Error?e.message.slice(0,180):'Could not confirm sync. Retry.';
      const session=active?.id??'expired';
      interrupt();
      await respond({v:2,action:'error',error,capabilities,requestId:q?.requestId,seq:q?.seq,
        pc:journal?.pc??'unknown',pcRev:journal?.pcRev??0,phone:q?.phone,phoneRev:q?.phoneRev,session,baseline:null});
    }
  }finally{running=false}
}
