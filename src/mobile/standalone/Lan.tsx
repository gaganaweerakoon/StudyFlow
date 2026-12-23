import { usePhone } from './shared';
import {useEffect,useState} from 'react';

declare global {
  interface Window {StudyFlowLan?:{scan():void;request(id:string,raw:string):void;cancel?(id:string):void}}
}
interface Reply {
  id:string; error?:string; confirm?:string; pc?:string; pin?:string; pairId?:string;
  empty?:boolean; waiting?:boolean; connected?:boolean; removed?:boolean; revoked?:boolean;
  chunk?:string; final?:boolean; accepted?:boolean;
}
export function native(action:string,fields:object={},signal?:AbortSignal):Promise<Reply>{
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const id=crypto.randomUUID();
    function finish(){
      signal?.removeEventListener('abort',abort);
      clearTimeout(timeout);
      window.removeEventListener('studyflow-workspace',receive);
    }
    function cancel(error:unknown){
      finish();
      try{window.StudyFlowLan?.cancel?.(id)}finally{reject(error)}
    }
    function abort(){cancel(signal?.reason)}
    function receive(e:Event){
      const result=(e as CustomEvent<Reply>).detail;
      if(result.id!==id)return;
      finish();
      if(result.error)reject(Error(result.error));else resolve(result);
    }
    const timeout=setTimeout(()=>cancel(Error('PC unavailable. Retrying on the LAN.')),65000);
    window.addEventListener('studyflow-workspace',receive);
    signal?.addEventListener('abort',abort,{once:true});
    try{window.StudyFlowLan!.request(id,JSON.stringify({action,...fields}))}
    catch(error){finish();reject(error)}
  });
}

export function Lan(){
  const [device,set]=useState<Reply>();
  const [message,report]=useState('');
  const [busy,wait]=useState(false);
  const [qr,scan]=useState('');
  const bridge=window.StudyFlowLan;
  const {exchange,data,save}=usePhone();
  useEffect(()=>{
    if(!bridge||busy)return;
    const control=new AbortController();
    const {signal}=control;
    let timer:number;
    async function refresh(){
      try{
        const status=await native('status',{},signal);
        signal.throwIfAborted();
        set(status);
        if(status.confirm){
          const reply=await native('ping',{},signal);
          if(reply.connected){
            set({...status,confirm:undefined,pairId:reply.pairId});
            report('');
          }
        }
      }catch(e){
        if(!signal.aborted){
          const current=await native('status',{},signal).catch(()=>undefined);
          if(signal.aborted)return;
          if(current)set(current);
          report(String(e));
        }
      }
      if(!signal.aborted)timer=window.setTimeout(refresh,2000);
    }
    function scanned(e:Event){
      const {code,error}=(e as CustomEvent).detail;
      if(!code){report(error||'Scan cancelled');return}
      try{
        const value=JSON.parse(code);
        if(typeof value.pc!=='string'||typeof value.code!=='string'||code.length>2048)throw Error();
        scan(code);
        void claim(code);
      }catch{report('Scan a fresh StudyFlow pairing code.')}
    }
    window.addEventListener('studyflow-scan',scanned);
    void refresh();
    return ()=>{control.abort();clearTimeout(timer);window.removeEventListener('studyflow-scan',scanned)};
  },[bridge,busy]);
  if(!bridge)return <p>LAN pairing requires StudyFlow for Android.</p>;
  async function claim(code:string){
    wait(true);
    const pairing=(active:boolean)=>window.dispatchEvent(new CustomEvent('studyflow-lan-pairing',{detail:active}));
    pairing(true);
    try{
      const result=await native('claim',{qr:code});
      if(result.removed||((result.confirm||result.pairId)&&data.lan))save({lan:undefined});
      set(await native('status'));
      scan('');
      report(result.pairId?'Paired · importing study data…':result.confirm?'Connecting to Windows…':'');
    }catch(e){report(String(e))}
    finally{wait(false);pairing(false)}
  }
  async function run(action:string){
    wait(true);
    const pairing=(active:boolean)=>window.dispatchEvent(new CustomEvent('studyflow-lan-pairing',{detail:active}));
    pairing(true);
    try{
      const result=await native(action,{qr});
      if(result.removed||(result.confirm&&data.lan))save({lan:undefined});
      set(await native('status'));
      scan('');
      report(result.removed?'Unpaired':result.confirm?'Connecting to Windows…':'');
    }catch(e){report(String(e))}
    finally{wait(false);pairing(false)}
  }
  return <section>
    <h2>Windows companion</h2>
    <p>Use the same Wi-Fi or hotspot. Settings, credentials and Pip conversations stay on each device.</p>
    {device?.pc ? <>
      <strong>{device.pc}</strong>
      {device.confirm && <p>Confirm this code on your PC only if it matches · {device.confirm}</p>}
      {!device.confirm && <>
        <small>Last study sync · {data.lan?.at?new Date(data.lan.at).toLocaleString():'Never'}</small>
        <p role="status">{exchange.status}</p>
        <button disabled={exchange.busy||data.lan?.paused} onClick={exchange.sync}>Check for changes</button>
        {device.pin&&device.pairId&&<button onClick={()=>{
          const current=data.lan??{peer:device.pin+'|'+device.pairId,at:0,pc:{},phone:{}};
          save({lan:{...current,paused:!data.lan?.paused}});
        }}>{data.lan?.paused?'Resume live sync':'Pause live sync'}</button>}
      </>}
      <button disabled={busy} onClick={()=>void run('revoke')}>Unpair both devices</button>
      <button disabled={busy} onClick={()=>{if(confirm('Forget the saved key here? Also disconnect the phone in Windows to revoke access.'))void run('forget')}}>Forget on this phone</button>
    </> : qr ? <p role="status">Connecting to {JSON.parse(qr).pc}…</p>
    : <button disabled={busy} onClick={()=>bridge.scan()}>Scan Windows QR code</button>}
    <p role="status">{message}</p>
  </section>
}
