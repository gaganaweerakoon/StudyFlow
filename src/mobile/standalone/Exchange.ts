import {useEffect,useRef,useState} from 'react';
import {native} from './Lan';
import {categories,decodeRecords,digest,encodeRecords,marks,pack,pick,reconcile,unpack,type Conflict} from '../../companion/records';
import type {Data} from './model';
import {copies} from './storage';

export async function roundTrip(packet:object,request=native){
  const generation=crypto.randomUUID();
  const payload=pack(JSON.stringify(packet));
  const size=256*1024;
  if(payload.length>48*1024*1024)throw Error('Transfer is too large. Sync paused without removing files.');
  for(let offset=0;offset<payload.length;offset+=size){
    const result=await request('put',{generation,offset,chunk:payload.slice(offset,offset+size),final:offset+size>=payload.length});
    if(!result.accepted)throw Error('Confirm both devices to continue.');
  }
  let reply='';
  for(let i=0;i<240;i++){
    const result=await request('get',{generation,offset:reply.length});
    if(result.chunk!==undefined){
      reply+=result.chunk;
      if(result.final){
        const value=JSON.parse(unpack(reply));
        if(value.error)throw Error(value.error);
        if(typeof value.raw!=='string')throw Error('Invalid Windows response');
        return value as {raw:string;version?:string;committed?:boolean};
      }
    }else{
      if(i>36)break;
      await new Promise(ok=>setTimeout(ok,400));
    }
  }
  throw Error('Windows did not respond. Open StudyFlow on both devices.');
}

export function useLanExchange(data:Data,saved:boolean,save:(patch:Partial<Data>)=>void,current:()=>Data){
  const [status,report]=useState(''),[busy,setBusy]=useState(false),[summary,show]=useState('');
  const [conflicts,setConflicts]=useState<Conflict[]>([]);
  const choices=useRef<Record<string,'phone'|'pc'>>({});
  const review=useRef('');
  const running=useRef(false);
  const live=useRef(true);
  const ack=useRef(data.lan?.at);
  useEffect(()=>{
    if(!saved||!data.lan||!window.StudyFlowLan||ack.current===data.lan.at)return;
    ack.current=data.lan.at;
    void native('ack').catch(()=>report('Saved locally. Retrying on LAN.'));
  },[saved,data.lan]);
  const latest=useRef({data,saved,current,save});
  latest.current={data,saved,current,save};
  async function sync(manual=true){
    if(!window.StudyFlowLan||running.current)return;
    const start=latest.current;
    const source=start.data;
    if(!manual&&(!source.lan||source.lan.paused))return;
    if(document.querySelector('main:not([hidden]) :is(.editor,[data-dirty=true])'))return;
    if(source!==start.current()||!start.saved){report('Waiting for the phone save.');return}
    running.current=true;
    setBusy(true);
    try{
      const device=await native('status');
      if(device.empty&&source.lan){start.save({lan:undefined});return}
      if(!device.pin||device.confirm)throw Error('Pair and confirm both devices.');
      const base=source.lan?.peer===device.pin?source.lan:undefined;
      if(!base&&!manual)return;
      const pc=await roundTrip({action:'read'});
      const remote=decodeRecords(pc.raw),local=pick(source);
      const {result,conflicts}=await reconcile(local,remote,base,choices.current);
      if(conflicts.length){
        setConflicts(conflicts);
        report('Resolve both versions in Settings before syncing.');
        return;
      }
      const raw=await encodeRecords(result);
      const expected=await digest(device.pin+pc.version+await encodeRecords(local));
      if(!base&&review.current!==expected){
        review.current=expected;
        show(categories.map(k=>k+' '+local[k].length+' / '+remote[k].length).join(' · '));
        report('Phone / Windows counts. Merge the records and files below, keeping both recovery copies. Changes and deletions sync automatically while both apps are open.');
        return;
      }
      if(source!==start.current()||!live.current)throw Error('Phone changed. Refresh before syncing.');
      if(!base)await copies.add(source);
      if(source.timer&&result.logs.some(l=>l.id===source.timer?.id))throw Error('Finish the active timer before syncing.');
      const response=raw===pc.raw&&base?pc:await roundTrip({action:'commit',version:pc.version,first:!base,raw});
      const baseline={pc:await marks(decodeRecords(response.raw)),phone:await marks(result)};
      const active=await native('status');
      if(source!==start.current()||!live.current||device.pin!==active.pin)throw Error('Phone changed. Rechecking both copies.');
      if(!base||JSON.stringify(base.pc)!==JSON.stringify(baseline.pc)||JSON.stringify(base.phone)!==JSON.stringify(baseline.phone)){
        start.save({...result,lan:{peer:device.pin,at:Date.now(),paused:base?.paused,...baseline}});
      }else await native('ack');
      show('');review.current='';choices.current={};setConflicts([]);report('Connected · records checked '+new Date().toLocaleTimeString());
    }catch(e){report(String(e))}
    finally{running.current=false;setBusy(false)}
  }
  useEffect(()=>{
    live.current=true;
    const timer=setInterval(()=>{if(!document.hidden&&!conflicts.length)void sync(false)},8000);
    return ()=>{live.current=false;clearInterval(timer)};
  },[conflicts.length]);
  return {status,busy,summary,conflicts,sync:()=>void sync(),choose:(version:string,side:'phone'|'pc')=>{
    choices.current[version]=side;
    setConflicts(list=>list.filter(c=>c.version!==version));
  }};
}
