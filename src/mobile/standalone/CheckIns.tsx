import {useEffect,useRef,useState} from 'react';
import {duration,today,type Data} from './model';

export function CheckIns({data,now}:{data:Data;now:number}){
 const previous=useRef(data.timer?.id);
 const [message,show]=useState('');
 const p=data.preferences;
 const minute=Math.floor(now/60000);
 useEffect(()=>{
   const run=previous.current;
   previous.current=data.timer?.id;
   const stamp=new Date(now);
   const time=stamp.getHours()*60+stamp.getMinutes();
   if(!p||p.muted||data.timer||time>=1290||time<330){show('');return}
   if(document.hidden)return;
   function once(key:string,text:string){
     try{
       if(localStorage.getItem('pip.check.'+key)===today())return;
       localStorage.setItem('pip.check.'+key,today());
       show(text);
     }catch{/* Optional nudges must never block startup. */}
   }
   if(run&&p.after){
     const record=data.logs.find(l=>l.id===run);
     if(record)show('You logged '+duration(record.ms)+'. What would you like to remember?');
   }
   if(p.before){
     const next=data.tasks.find(t=>!t.done&&t.date===today()&&t.time&&Math.ceil((Date.parse(t.date+'T'+t.time)-now)/60000)===10);
     if(next)once('class.'+next.time,next.title+' starts in 10 minutes.');
   }
   if(p.recap&&time>=1230){
     const sum=data.logs.filter(l=>l.date===today()).reduce((n,l)=>n+l.ms,0);
     once('recap','Today · '+duration(sum)+' focused · '+data.tasks.filter(t=>t.date===today()&&t.done).length+' tasks done');
   }
 },[minute,data.timer?.id,data.logs,data.tasks,p]);
 if(!message)return null;
 return <div role="status" className="row"><span className="grow">Pip · {message}</span><button onClick={()=>show('')}>Dismiss</button></div>
}
