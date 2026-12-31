import { Pin, ChevronDown, Flame, Shield, Smartphone } from 'lucide-react';
import { levelFor, xpPerLevel, type Progress } from './progress';

export function ProgressPanel({xp,pending=0,streak,source,awards,pins,onPin}:{
  xp:number;pending?:number;streak:number;source:'Windows'|'Phone';
  awards:Progress['pcAwards'];pins:string[];onPin:(pins:string[])=>void;
}){
  const level=levelFor(xp);
  return <section className="sf-progress" aria-label="Study progress">
    <div><strong>{source === 'Phone' && <Shield size={24} aria-hidden/>}Level {level}</strong><span>{xp.toLocaleString()} XP</span><span>{source === 'Phone' && <Flame size={16} aria-hidden/>}{streak} day streak</span></div>
    <progress aria-label="Level progress" value={xp%xpPerLevel} max={xpPerLevel}/>
    <small>{xpPerLevel-xp%xpPerLevel} XP to level {level+1}{pending>0&&' · +'+pending+' XP pending sync'}</small>
    {awards.length>0&&<details>
      <summary>
        {source === 'Phone' && <Smartphone size={16} aria-hidden/>}
        {source} badges <small>{awards.length} earned · {pins.length} pinned</small>
        {source === 'Phone' && <ChevronDown size={16} aria-hidden/>}
      </summary>
      {awards.map(({id,title})=>{
        const active=pins.includes(id);
        return <button key={id} type="button" aria-pressed={active} title={active ? 'Unpin badge' : source === 'Phone' ? 'Pin as your featured phone badge' : 'Pin badge'}
          disabled={!active&&pins.length>=3}
          onClick={()=>onPin(active?pins.filter(pin=>pin!==id):source==='Phone'?[id]:[...pins,id])}>
          <Pin aria-hidden size={15} fill={active?'currentColor':'none'}/>{title}
        </button>;
      })}
    </details>}
  </section>;
}
