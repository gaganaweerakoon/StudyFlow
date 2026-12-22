import {invoke} from '@tauri-apps/api/core';
import {toPhone,fromPhone} from './desktopRecords';
import {decodeRecords,digest,encodeRecords,pack,unpack} from './records';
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

let running=false;
export async function serveWorkspace(host:()=>Host){
  if(running)return;
  running=true;
  try{
    const link=await invoke<Incoming|null>('local_companion',{action:'receive'});
    if(!link?.packet)return;
    const {peer,generation}=link;
    async function respond(value:object){
      await invoke('local_companion',{action:'respond',events:{peer,generation,packet:pack(JSON.stringify(value))}});
    }
    try{
      const request=JSON.parse(unpack(link.packet));
      const {source,raw}=await durableRecords(host);
      const version=await digest(raw);
      if(request.action==='read')return await respond({raw,version});
      if(request.action!=='commit'||request.version!==version)throw Error('Windows changed. Refreshing before merge.');
      const next=await fromPhone(source.snapshot,decodeRecords(request.raw));
      const actual=await encodeRecords(toPhone(next));
      if(request.first)await invoke('local_companion',{action:'safety_copy',events:{peer,generation}});
      const active=await invoke<Incoming|null>('local_companion',{action:'receive'});
      if(active?.peer!==peer||active?.generation!==generation||host().snapshot!==source.snapshot)throw Error('Workspace changed. Retrying.');
      if(actual!==raw)source.apply(next);
      const {raw:stored}=await durableRecords(host,actual);
      await respond({raw:stored,committed:true});
    }catch(e){await respond({error:String(e).slice(0,220)})}
  }finally{running=false}
}
