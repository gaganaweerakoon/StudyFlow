import { useState } from 'react';
import { Monitor, Smartphone, ChevronRight } from 'lucide-react';
import reading from './pip-reading.svg';
import logo from './welcome-mark.svg';
import type { Data } from './model';
import './welcome.css';

export function Welcome({complete, initial}:{initial:Data;complete:(pair:boolean,name:string,theme:Data['theme'],minutes:number)=>Promise<void>}) {
 const [stage,set]=useState<'welcome'|'solo'|'pc'>('welcome');
 const [name,rename]=useState(initial.preferences?.name??'');
 const [theme,choose]=useState(initial.theme);
 const [minutes,duration]=useState(initial.preferences?.quickMinutes??25);
 const [busy,wait]=useState(false);
 const [failed,error]=useState(false);
 async function finish(skip=false){
   if(busy)return;
   wait(true);
   try {await complete(stage==='pc',skip?initial.preferences?.name??'':name.trim(),skip?initial.theme:theme,skip?initial.preferences?.quickMinutes??25:minutes)}
   catch{error(true);wait(false)}
 }
 return <div id="intro" className={theme==='dark'?'night':''}><article>
 <header>{stage!=='welcome'?<button disabled={busy} className="back" aria-label="Back" onClick={()=>set('welcome')}>←</button>:<span/>}<strong><img src={logo} width={26} alt=""/>StudyFlow</strong></header>
 {stage==='welcome'?<>
 <img src={reading} alt="Pip reading a book" className="art"/>
 <h1>Welcome to StudyFlow</h1><p>How would you like to get started?</p>
 <button className="option featured" aria-label="Pair with your PC" onClick={()=>set('pc')}><i><Monitor/></i><span><b>Pair with your PC</b><small>Bring your study space to your phone. Keep studying when your PC is off.</small></span><ChevronRight size={16}/></button>
 <button className="option" aria-label="Continue without pairing" onClick={()=>set('solo')}><i className="mint"><Smartphone/></i><span><b>Continue without pairing</b><small>Study independently on this phone. You can pair later in Settings.</small></span><ChevronRight size={16}/></button>
 <p className="caption">Your existing study records stay on this phone.</p></>:stage==='pc'?<>
 <span className="badge">Windows companion</span><h1>Pair with your PC</h1>
 <div className="panel"><b>1. Connect to the same Wi-Fi</b><p>On Windows, open StudyFlow and choose Pair phone.</p><b>2. Scan and confirm</b><p>Open the scanner in Settings, scan the QR code and compare the digits on both devices before approving.</p></div>
 <button className="primary" disabled={busy} onClick={()=>finish(true)}>Open pairing settings</button>
 <button className="plain" onClick={()=>set('solo')} disabled={busy}>Continue without pairing</button></>:<>
 <span className="badge">Independent setup</span><h1>Make it yours</h1><p>Set up your workspace on this device.</p>
 <div className="panel"><label>Your name<input maxLength={48} placeholder="Student" value={name} onChange={e=>rename(e.target.value)}/></label>
 <label>Focus session<select value={minutes} onChange={e=>duration(+e.target.value)}>{[15,25,45,60].map(n=><option key={n} value={n}>{n} minutes</option>)}</select></label>
 <b>Appearance</b><div className="row">{(['light','dark'] as const).map(t=><button key={t} aria-pressed={theme===t} onClick={()=>choose(t)}>{t==='dark'?'☾ Dark':'☀ Light'}</button>)}</div></div>
 <button disabled={busy} className="primary" onClick={()=>finish()}>Continue</button><button disabled={busy} className="plain" onClick={()=>finish(true)}>Skip for now</button></>}
 {failed&&<p role="alert">Couldn’t save setup. Check free storage and try again.</p>}
 </article></div>
}
