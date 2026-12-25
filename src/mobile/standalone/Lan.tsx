import { useDateLocale } from './dateLocale';
import { Heading, useSettingsConfirm } from './SettingsUI';
import { MonitorSmartphone, QrCode, Wifi, Smartphone, Monitor, ShieldCheck } from 'lucide-react';
import { usePhone } from './shared';
import {useEffect,useRef,useState} from 'react';

declare global {
  interface Window {StudyFlowLan?:{keepConnected?(enabled:boolean):void;pollAfter?(ms:number):void;scan():void;request(id:string,raw:string):void;cancel?(id:string):void}}
}
interface Reply {
  id:string; error?:string; confirm?:string; pc?:string; pin?:string; pairId?:string;
  empty?:boolean; waiting?:boolean; connected?:boolean; removed?:boolean; revoked?:boolean;
  chunk?:string; final?:boolean; accepted?:boolean; clockMs?:number;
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
  const locale = useDateLocale();
  const [ask,confirmation]=useSettingsConfirm();
  const [device,set]=useState<Reply>();
  const [message,report]=useState('');
  const [busy,wait]=useState(false);
  const [connecting,setConnecting]=useState(false);
  const claiming=useRef(false);
  const bridge=window.StudyFlowLan;
  const {exchange,data,save}=usePhone();
  const host=useRef({data,save});
  host.current={data,save};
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
    async function scanned(e:Event){
      if(claiming.current)return;
      const {code,error}=(e as CustomEvent).detail;
      if(!code){report(error||'Scan cancelled');return}
      try{
        const value=JSON.parse(code);
        if(typeof value.pc!=='string'||typeof value.code!=='string'||code.length>2048)throw Error();
      }catch{report('Scan a fresh StudyFlow pairing code.');return}
      claiming.current=true;
      setConnecting(true);
      report('');
      window.dispatchEvent(new CustomEvent('studyflow-lan-pairing',{detail:true}));
      try{
        const result=await native('claim',{qr:code},signal);
        if(result.confirm&&host.current.data.lan)host.current.save({lan:undefined});
        set(await native('status',{},signal));
        report(result.confirm?'Allow this phone on Windows to finish pairing.':'');
      }catch(e){if(!signal.aborted)report(String(e))}
      finally{
        claiming.current=false;
        setConnecting(false);
        window.dispatchEvent(new CustomEvent('studyflow-lan-pairing',{detail:false}));
      }
    }
    window.addEventListener('studyflow-scan',scanned);
    void refresh();
    return ()=>{control.abort();clearTimeout(timer);window.removeEventListener('studyflow-scan',scanned)};
  },[bridge,busy]);

  async function run(action:string){
    wait(true);
    const pairing=(active:boolean)=>window.dispatchEvent(new CustomEvent('studyflow-lan-pairing',{detail:active}));
    pairing(true);
    try{
      const result=await native(action);
      if(result.removed)save({lan:undefined});
      set(await native('status'));
      report(result.removed?'Unpaired':'');
    }catch(e){report(String(e))}
    finally{wait(false);pairing(false)}
  }
  return <>
  {confirmation}
  <section className="st-sync">
    <div aria-hidden="true" className="st-connection"><Smartphone/><i/><Wifi/><i/><Monitor/></div>
    <h2>{device?.confirm?'Check the pairing code':device?.pc?'Paired with Windows':'Connect to Windows'}</h2>
    {!bridge ? <p>Open StudyFlow on Android to pair this phone with a Windows PC.</p> :
    device?.pc ? <>
      <strong><MonitorSmartphone/>{device.pc}</strong>
      {device.confirm && <>
        <strong className="sf-digits" data-pairing-code>{device.confirm}</strong>
        <p role="status">Waiting for Windows to allow this phone.</p>
        <p>If the digits match, tap <b>Confirm matching phone</b> on your PC.</p>
      </>}
      {!device.confirm && <>
        <span className="sf-live-state" data-live={exchange.status==='Live'} role="status">{exchange.status}</span>
        <small>Last study sync · {data.lan?.at?new Date(data.lan.at).toLocaleString(locale):'Never'}</small>

        <button disabled={exchange.busy||data.lan?.paused} onClick={exchange.sync}>Check for changes</button>
        {device.pin&&device.pairId&&<button onClick={()=>{
          const current=data.lan??{peer:device.pin+'|'+device.pairId,at:0,pc:{},phone:{}};
          save({lan:{...current,paused:!data.lan?.paused}});
        }}>{data.lan?.paused?'Resume live sync':'Pause live sync'}</button>}
      </>}
      {!device.confirm&&<button disabled={busy} className="danger" onClick={async()=>{if(await ask('Unpair both devices?', 'This stops sync and removes the pairing on both devices.', 'Unpair'))void run('revoke')}}>Unpair both devices</button>}
      <button disabled={busy} onClick={async()=>{if(device.confirm||await ask('Forget this PC?', 'The saved key will be removed here. Disconnect the phone in Windows to revoke access.', 'Forget'))void run('forget')}}>{device.confirm?'Cancel pairing':'Forget on this phone'}</button>
    </> : <>
      <p>Share your study data and control a single focus timer from either device.</p>
      <button className="primary" disabled={busy||connecting} onClick={()=>bridge.scan()}>
      <QrCode/>{connecting?'Connecting…':'Scan Windows QR code'}
    </button></>}
    <p role="status">{message}</p>
  </section>
  {!device?.pc&&<section>
    <Heading icon={QrCode}>Pair your devices</Heading>
    <ol className="st-steps">
      <li>Connect both devices to the same Wi-Fi network or hotspot.</li>
      <li><span>On your PC, open <b>Settings → Mobile Companion</b> and choose <b>Pair phone</b>.</span></li>
      <li>Scan the code here. If the six digits match, confirm on Windows.</li>
    </ol>
  </section>}
  <section>
    <Heading icon={ShieldCheck}>{data.lan?'Automatic sync':'Your first sync'}</Heading>
    <p>{data.lan?'Changes sync on your local network, even in the background while Android allows it. Offline changes sync when you reconnect.':'This phone saves a recovery copy before replacing its study data with your Windows workspace. Your PC stays unchanged.'}</p>
    <small>Your profile, progress and Pip reply tone sync. Chats and sign-in details stay on each device.</small>
  </section>
  </>
}
