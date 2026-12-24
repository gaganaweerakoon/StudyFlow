import { useEffect, useState, type ReactNode } from 'react';
import { Check, Clock3, Laptop, QrCode, RefreshCw, ShieldCheck, Smartphone, Wifi } from 'lucide-react';
import { SyncStatus } from './Review';

interface Props {
  link?: { workspace?: boolean; online?: boolean; candidate?: {name:string;code:string}; pc:string; phone:string|null };
  qr?: { qr:string; seconds:number };
  last:string;
  busy:boolean;
  status:string;
  run:(action:'invite'|'disconnect'|'test'|'approve'|'reject')=>void;
  children?:ReactNode;
}

function Expiry({seconds}:{seconds:number}) {
  const [left,update]=useState(seconds);
  useEffect(()=>{
    const end=Date.now()+seconds*1000;
    const timer=setInterval(()=>update(Math.max(0,Math.ceil((end-Date.now())/1000))),1000);
    return ()=>clearInterval(timer);
  },[seconds]);
  return <small className="sf-expiry"><Clock3 size={14}/> Expires in {Math.floor(left/60)}:{String(left%60).padStart(2,'0')}</small>;
}

export function PairingPanel({link,qr,last,busy,status,run,children}:Props){
  const waiting=link?.candidate;
  const connected=link?.phone && !waiting && !qr;
  return <section className="sf-pair">
    <div className="sf-pair-title">
      <span className="sf-pair-icon"><Smartphone size={21}/></span>
      <div><h2>Mobile Companion</h2><p>Sync study data and control one focus timer from either device.</p></div>
    </div>
    <div className="sf-pair-card">
      <div className="sf-device-bar">
        <span><Laptop size={17}/>{link?.pc||'This PC'}</span>
        <span className="sf-pair-state" data-online={!!connected&&link?.online}>
          {waiting?'Check code':qr?'Ready to scan':connected?link?.online?'Connected':'Offline':'Not paired'}
        </span>
      </div>
      {waiting?<div className="sf-match" role="status">
        <ShieldCheck size={32}/>
        <h3>Do the codes match?</h3>
        <p>Compare these digits with the code on <b>{waiting.name}</b>.</p>
        <strong className="sf-digits">{waiting.code}</strong>
        <div className="sf-controls">
          <button disabled={busy} onClick={()=>run('reject')}>Reject</button>
          <button className="sf-cta" disabled={busy} onClick={()=>run('approve')}><Check size={16}/>Confirm matching phone</button>
        </div>
      </div>:connected?<div className="sf-paired">
        <div className="sf-pair-title"><span className="sf-pair-icon"><Smartphone size={20}/></span>
          <div><h3>{link.phone}</h3><p>{last}</p></div></div>
        {link.workspace?<SyncStatus/>:<button className="sf-cta" disabled={busy} onClick={()=>run('invite')}>Reconnect phone</button>}
        {children}
      </div>:<div className="sf-pair-guide" data-code={!!qr}>
        <div><h3>{qr?'Scan with your phone':'Pair your Android phone'}</h3>
          <ol>
            <li>Connect both devices to the same Wi-Fi or hotspot.</li>
            <li>On Android, open <b>Settings → Sync &amp; pairing</b> and tap <b>Scan Windows QR code</b>.</li>
            <li>Compare the six digits and confirm on this PC.</li>
          </ol>
          <button disabled={busy} className={qr?'':'sf-cta'} onClick={()=>run('invite')}>
            {qr?<RefreshCw size={15}/>:<QrCode size={17}/>}{qr?'Show new code':'Pair phone'}
          </button>
        </div>
        {qr&&<div className="sf-qr">
          <img src={qr.qr} alt="StudyFlow phone pairing QR code"/>
          <Expiry key={qr.qr} seconds={qr.seconds}/>
        </div>}
      </div>}
      <div className="sf-pair-note"><ShieldCheck size={17}/>
        <p>{connected?'Your profile, progress and Pip reply tone sync over your local network. Chats and credentials stay on each device.':
          'Your phone saves a recovery copy before importing study data. The first import leaves this PC unchanged.'}</p>
      </div>
    </div>
    <div className="sf-controls">
      <button disabled={busy} onClick={()=>run('test')}><Wifi size={16}/>Test connection</button>
      {link?.phone&&<button className="sf-unpair" disabled={busy} onClick={()=>run('disconnect')}>Unpair</button>}
    </div>
    {status&&<p role="status">{status}</p>}
  </section>;
}
