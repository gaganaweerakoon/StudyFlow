import { useDateLocale } from './dateLocale';
import { useSettingsConfirm } from './SettingsUI';
import { Bot, ShieldCheck, Languages, ChartNoAxesColumn, Brain } from 'lucide-react';
import { Picker } from './Picker';
import {useEffect,useState} from 'react';
import {dataUrl} from './storage';
import {usePhone} from './shared';
import {today} from './model';

declare global{
 interface Window{PhonePip?:{openUsage(limits:boolean):void;configured():boolean;configure(key:string):boolean;ask(id:string,model:string,body:string):void}}
}
const initial={model:'gemini-3.5-flash-lite',language:'Match my message',mix:'Single language only',zone:Intl.DateTimeFormat().resolvedOptions().timeZone,plan:false,notes:false,files:false,memory:false,history:false,instructions:'',max:650,target:0};
function read(){
 try{return {...initial,...JSON.parse(localStorage.getItem('pip.mobile.options')||'{}')} as typeof initial}catch{return initial}
}
type Usage={day:string;at:number;tokens:number;input?:number;model?:string;error?:string};
function usage():Usage[]{try{return JSON.parse(localStorage.getItem('pip.mobile.usage')||'[]')}catch{return []}}
const models=['gemini-3.5-flash-lite','gemini-4-hydrogen','gemini-3.8-flash']
function quantity(count:number, unit:string) {
  return count.toLocaleString() + ' ' + unit + (count === 1 ? '' : 's');
}
export function OnlineSettings(){
  const locale = useDateLocale();
 const [ask,confirmation]=useSettingsConfirm();
 const [p,set]=useState(read),[key,enter]=useState(''),[message,report]=useState('');
 const bridge=window.PhonePip;

 const [now,setTime]=useState(Date.now);
 useEffect(()=>{
   const timer=setInterval(()=>setTime(Date.now()),10000);
   return ()=>clearInterval(timer);
 },[]);
 const used=usage().filter(r=>now-r.at<604800000);
 const pacific=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles'});
 const modelRows=used.filter(r=>r.model===p.model);
 const lastMinute=used.filter(r=>now-r.at<60000);
 const limits=used.filter(r=>r.error?.includes('429'));
 const minute=modelRows.filter(r=>now-r.at<60000);
 const day=modelRows.filter(r=>pacific.format(r.at)===pacific.format(now));
 const sum=(rows:Usage[])=>rows.reduce((n,row)=>n+row.tokens,0);
 function update(change:Partial<typeof initial>){
   const next={...p,...change};
   try{localStorage.setItem('pip.mobile.options',JSON.stringify(next));set(next)}catch{report('Could not save preferences.')}
 }
 return <>
   {confirmation}<details><summary><Bot/>AI connection &amp; model</summary>
   <p>Optional. Only reviewed requests go to Google Gemini. Your API account may incur charges. The key stays in Android protected storage.</p>
   <label>Gemini model<Picker value={models.includes(p.model)?p.model:''} onValueChange={model=>update({model})}>
     {models.map(m=><option key={m}>{m}</option>)}<option value="">Custom model</option>
   </Picker></label>
   {!models.includes(p.model)&&<label>Custom model ID<input value={p.model} onChange={e=>update({model:e.target.value})}/></label>}
   <small>Use a model ID available in your Google AI Studio project.</small>
   {bridge?<><label>API key · {bridge.configured()?'Configured':'Not configured'}<input type="password" autoComplete="off" value={key} onChange={e=>enter(e.target.value)}/></label>
   <button disabled={!key.trim()} onClick={()=>{report(bridge.configure(key.trim())?'Saved on this device.':'Check the key and Android storage.');enter('')}}>Save settings</button>
   <button disabled={!bridge.configured()} className="danger" onClick={async()=>{if(await ask('Remove API key?', 'Gemini will be unavailable until you add a key.', 'Remove'))report(bridge.configure('')?'Removed key.':'Could not remove key.')}}>Remove key</button></>:<p>Gemini requires the installed Android app. Local commands stay available offline.</p>}

   </details><details><summary><ShieldCheck/>Privacy and context</summary>
   {(['plan','notes','files','memory','history'] as const).map((k,i)=><label className="row" key={k}><input type="checkbox" checked={p[k]} onChange={e=>update({[k]:e.target.checked})}/>{['Schedule, tasks & subjects','Selected notes & syllabus','Attached files & PDFs','Saved study preferences','Recent chat history'][i]}</label>)}
   <small>Review before sending is always on. Use Ask Gemini in Pip.</small>
   </details><details><summary><Languages/>Language &amp; timezone</summary>
   <label>Fallback response language<Picker value={p.language} onValueChange={picked=>update({language:picked})}>{['Match my message','English','Sinhala','Singlish'].map(x=><option key={x}>{x}</option>)}</Picker></label>
   <label>Companion casual mix<Picker value={p.mix} onValueChange={picked=>update({mix:picked})}><option>Single language only</option><option>Mix Sinhala and English</option></Picker></label>
   <label>Pip timezone<Picker value={p.zone} onValueChange={picked=>update({zone:picked})}>{[...new Set([initial.zone,'UTC','Asia/Colombo',...(Intl.supportedValuesOf?.('timeZone')??[])])].map(x=><option key={x}>{x}</option>)}</Picker></label>
   <small>{new Date(now).toLocaleString(locale,{timeZone:p.zone})} · Used for Gemini context. Local reminders follow Android time.</small>
   </details><details><summary><Brain/>Memory</summary><label>What Pip remembers<textarea maxLength={2000} value={p.instructions} onChange={e=>update({instructions:e.target.value})}/></label>
   <button disabled={!p.instructions} className="danger" onClick={async()=>{if(await ask('Forget preferences?', 'Remove the instructions you saved for Pip?', 'Forget'))update({instructions:''})}}>Forget preferences</button>
   </details><details><summary><ChartNoAxesColumn/>Usage &amp; rate limits</summary>
   <div className="st-usage">
     <h3>Last 7 days</h3>
     <dl className="st-usage-totals">
       <div><dt>Requests</dt><dd>{used.length.toLocaleString()}</dd></div>
       <div><dt>Tokens</dt><dd>{sum(used).toLocaleString()}</dd></div>
       <div><dt>Rate limits</dt><dd>{limits.length.toLocaleString()}</dd></div>
     </dl>
     <dl className="st-usage-rows">
       <div><dt>Last minute</dt><dd>{quantity(lastMinute.length, 'request')} · {quantity(sum(lastMinute), 'token')}</dd></div>
       <div><dt>Today</dt><dd>{quantity(sum(used.filter(r=>r.day===today())), 'token')}</dd></div>
       <div><dt>Last 24 hours</dt><dd>{quantity(limits.filter(r=>now-r.at<86400000).length, 'rate limit')}</dd></div>
     </dl>
     <details>
       <summary>View usage</summary>
       <p>Pip on this device · {p.model}</p>
       <dl className="st-usage-rows">
         <div><dt>Requests / min (RPM)</dt><dd>{minute.length.toLocaleString()}</dd></div>
         <div><dt>Input tokens / min (TPM)</dt><dd>{minute.reduce((n,r)=>n+(r.input??0),0).toLocaleString()}</dd></div>
         <div><dt>Requests / day (RPD)</dt><dd>{day.length.toLocaleString()}</dd></div>
       </dl>
       <small>Completed attempts on this phone. The model day starts at midnight Pacific time. Missing token reports count as zero.</small>
       {bridge&&<><button onClick={()=>bridge.openUsage(false)}>Project usage</button><button onClick={()=>bridge.openUsage(true)}>Project limits</button></>}
     </details>
   </div>
   <label>Max output tokens per reply<Picker value={p.max} onValueChange={picked=>update({max:+picked})}><option value={0}>Model default</option>{[300,650,1200,16384,32768,65536].map(n=><option key={n}>{n}</option>)}</Picker></label>
   <label>Local daily token target (0 = off)<input type="number" min={0} value={p.target} onChange={e=>update({target:Math.max(0,+e.target.value)})}/></label>
   </details>
   {message&&<p role="status">{message}</p>}
 </>
}
export function AskOnline({text}:{text:string}){
  const locale = useDateLocale();
 const {data,entry}=usePhone();
 const [note,select]=useState(''),[file,attach]=useState<File>(),[reply,show]=useState(''),[busy,wait]=useState(false);
 const p=read(),bridge=window.PhonePip;
 if(!bridge?.configured())return null;
 const selected=data.notes.find(n=>n.id===note);
 const context={message:text,language:p.language,mix:p.mix,localTime:new Date().toLocaleString(locale,{timeZone:p.zone}),tone:data.preferences?.tone,
  preferences:p.memory?p.instructions:undefined,
  plan:p.plan?{tasks:data.tasks,exams:data.exams,subjects:data.subjects.map(s=>s.title)}:undefined,
  note:p.notes&&selected?{body:selected.body,syllabus:data.subjects.find(s=>s.id===selected.subject)?.topics}:undefined,
  history:p.history?data.chats.find(c=>c.id===entry.id)?.messages.slice(-6).map(({ask,reply})=>({ask,reply})):undefined};
 async function send(){
   if(!bridge||busy)return;
   if(!/^gemini-[a-z0-9.-]{3,60}$/.test(p.model))return show('Check the Gemini model ID.');
   if(p.target&&usage().filter(r=>r.day===today()).reduce((n,r)=>n+r.tokens,0)>=p.target)return show('Daily token target reached.');
   if(!confirm('Send the displayed context and selected file to Google Gemini?'))return;
   wait(true);show('');
   try{
    const parts:object[]=[{text:JSON.stringify(context)}];
    if(p.files&&file){
     if(file.size>5000000)throw Error('Choose a file below 5 MB.');
     parts.push({inlineData:{mimeType:file.type,data:(await dataUrl(file)).split(',')[1]}});
    }
    const body=JSON.stringify({contents:[{parts}],generationConfig:p.max?{maxOutputTokens:p.max}:undefined});
    if(body.length>8000000)throw Error('Reduce the selected context.');
    const id=crypto.randomUUID();
    const result=await new Promise<{reply:string;error?:string;tokens:number;input?:number}>((ok,fail)=>{
     const timeout=setTimeout(()=>{window.removeEventListener('pip-online-result',handler);fail(Error('Request timed out'))},60000);
     function handler(e:Event){
       const r=(e as CustomEvent).detail;if(r.id!==id)return;
       window.removeEventListener('pip-online-result',handler);clearTimeout(timeout);ok(r);
     }
     window.addEventListener('pip-online-result',handler);bridge.ask(id,p.model,body);
    });
    show(result.error||result.reply);
    localStorage.setItem('pip.mobile.usage',JSON.stringify([...usage().filter(r=>Date.now()-r.at<604800000),{day:today(),at:Date.now(),tokens:result.tokens||0,input:result.input||0,model:p.model,error:result.error}]));
   }catch(e){show(String(e))}finally{wait(false)}
 }
 return <details className="online-review"><summary>Ask Gemini</summary>
   <p>Type your question in Message Pip, then review below. Replies here are temporary.</p>
   {p.notes&&<label>Note<Picker value={note} onValueChange={picked=>select(picked)}><option value="">None</option>{data.notes.map(n=><option value={n.id} key={n.id}>{n.title}</option>)}</Picker></label>}
   {p.files&&<label>Attach file<input type="file" accept="image/*,application/pdf,text/plain" onChange={e=>attach(e.target.files?.[0])}/></label>}
   <pre>{JSON.stringify(context,null,2)}</pre>
   <button disabled={busy||!text.trim()} onClick={send}>{busy?'Waiting for Gemini…':'Send reviewed request'}</button>
   <p role="status">{reply}</p>
 </details>
}
