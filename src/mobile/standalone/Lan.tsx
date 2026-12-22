import { usePhone } from './shared';
import {useEffect,useState} from 'react';

declare global {
  interface Window {StudyFlowLan?:{scan():void;request(id:string,raw:string):void}}
}
interface Reply {
  id:string; error?:string; confirm?:string; pc?:string; pin?:string;
  empty?:boolean; waiting?:boolean; connected?:boolean; removed?:boolean;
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
    function abort(){finish();reject(signal?.reason)}
    function receive(e:Event){
      const result=(e as CustomEvent<Reply>).detail;
      if(result.id!==id)return;
      finish();
      if(result.error)reject(Error(result.error));else resolve(result);
    }
    const timeout=setTimeout(()=>{finish();reject(Error('PC unavailable. Retrying on the LAN.'))},65000);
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
    if(!bridge)return;
    let stopped=false;
    let timer:number;
    async function refresh(){
      try{
        const status=await native('status');
        if(stopped)return;
        set(status);
        if(status.pc){
          const reply=await native('ping');
          if(!stopped)report(reply.waiting?'Waiting for confirmation on Windows':'Connected via LAN');
        }
      }catch(e){if(!stopped)report(String(e))}
      if(!stopped)timer=window.setTimeout(refresh,6000);
    }
    function scanned(e:Event){
      const {code,error}=(e as CustomEvent).detail;
      if(!code){report(error||'Scan cancelled');return}
      try{
        const value=JSON.parse(code);
        if(typeof value.pc!=='string'||typeof value.code!=='string'||code.length>2048)throw Error();
        scan(code);
      }catch{report('Scan a fresh StudyFlow pairing code.')}
    }
    window.addEventListener('studyflow-scan',scanned);
    void refresh();
    return ()=>{stopped=true;clearTimeout(timer);window.removeEventListener('studyflow-scan',scanned)};
  },[bridge,busy]);
  if(!bridge)return <p>LAN pairing requires StudyFlow for Android.</p>;
  async function run(action:string){
    wait(true);
    try{
      const result=await native(action,{qr});
      if(result.removed)save({lan:undefined});
      scan('');
      report(result.removed?'Unpaired':result.confirm?'Check the code on Windows':'');
    }catch(e){report(String(e))}
    finally{wait(false)}
  }
  return <section>
    <h2>Windows companion</h2>
    <p>Use the same Wi-Fi or hotspot. Settings, credentials and Pip conversations stay on each device.</p>
    {device?.pc ? <>
      <strong>{device.pc}</strong>
      {device.confirm && <p>Confirm this code on your PC only if it matches · {device.confirm}</p>}
      {!device.confirm && <>
        <small>Last study sync · {data.lan?new Date(data.lan.at).toLocaleString():'Never'}</small>
        <p role="status">{exchange.status}</p>
        {exchange.summary && <p>{exchange.summary}</p>}
        {exchange.conflicts.map(c=><section key={c.version}>
          <strong>{c.key.split('/')[0]} · conflicting edits</strong>
          <button onClick={()=>exchange.choose(c.version,'phone')}>Keep phone · {c.phone}</button>
          <button onClick={()=>exchange.choose(c.version,'pc')}>Keep Windows · {c.pc}</button>
        </section>)}
        {!exchange.conflicts.length && <button disabled={exchange.busy} onClick={exchange.sync}>{exchange.summary?'Back up both and enable sync':data.lan?'Sync now':'Review workspaces'}</button>}
        {data.lan && <button onClick={()=>save({lan:{...data.lan!,paused:!data.lan!.paused}})}>{data.lan.paused?"Resume live sync":"Pause live sync"}</button>}
      </>}
      <button disabled={busy} onClick={()=>void run('revoke')}>Unpair both devices</button>
      <button disabled={busy} onClick={()=>{if(confirm('Forget the saved key here? Also disconnect the phone in Windows to revoke access.'))void run('forget')}}>Forget on this phone</button>
    </> : qr ? <>
      <p>Connect to {JSON.parse(qr).pc}?</p>
      <button disabled={busy} onClick={()=>void run('claim')}>Confirm PC</button>
      <button onClick={()=>scan('')}>Cancel</button>
    </> : <button disabled={busy} onClick={()=>bridge.scan()}>Scan Windows QR code</button>}
    <p role="status">{message}</p>
  </section>
}
