import {useEffect,useState} from 'react';
import {defaults, type Data} from './model';
import {usePhone} from './shared';
import {copies} from './storage';

export function Recovery({review,report}:{review:(d:Data)=>void;report:(s:string)=>void}) {
  const {data,save}=usePhone();
  const prefs=data.preferences??defaults;
  const [list,set]=useState<number[]>([]);
  const [selected,select]=useState<string[]>([]);
  const categories=['Study data','Subjects','Tasks','Calendar'];
  function failed(){report('Local recovery storage unavailable. Check free space.')}
  useEffect(()=>{copies.list().then(set,failed)},[]);
  async function snapshot(){
    await copies.add(data);
    set(await copies.list());
    report('Saved a local recovery copy.');
  }
  async function clear(){
    if(!selected.length || !confirm('Delete '+selected.join(', ')+' after making a recovery copy?'))return;
    try {
      await snapshot();
      const next=structuredClone(data);
      if(selected.includes('Study data')) Object.assign(next,{logs:[],timer:null,notes:[],draft:null,goals:[],exams:[],decks:[],cards:[],reviews:{},quizzes:[],attempts:[]});
      if(selected.includes('Subjects')) {
        next.subjects=[];
        for(const record of [...next.tasks,...next.logs,...next.goals,...next.notes,...next.exams,...next.decks,...next.quizzes,...next.attempts,next.draft,next.timer]) if(record) record.subject='';
      }
      next.tasks=next.tasks.filter(t=>!selected.includes(t.time?'Calendar':'Tasks'));
      const remaining=new Set(next.tasks.map(t=>t.id));
      for(const log of [...next.logs,next.timer]) if(log&&!remaining.has(log.task)) log.task='';
      if(selected.includes('Study data')) for(const t of next.tasks)t.goal='';
      save(next);
      select([]);
    }catch{failed()}
  }
  return <>
    <h2>Local backups</h2>
    <small>Keep eight recovery copies in app storage. Removing app data deletes these copies. Export JSON for a separate copy. Desktop SQLite files are incompatible with this phone format.</small>
    <label className="row"><input type="checkbox" checked={prefs.automatic} onChange={e=>save({preferences:{...prefs,automatic:e.target.checked}})}/>Automatic backups after changes, at most every 15 minutes</label>
    <button onClick={()=>snapshot().catch(failed)}>Back up now</button>
    <details><summary>Restore backup ({list.length})</summary>
      {list.map(time=><button key={time} onClick={()=>copies.read(time).then(review,failed)}>{new Date(time).toLocaleString()}</button>)}
    </details>
    <details><summary>Reset Data</summary>
      <p>Study data includes focus, goals, notes, exams, flashcards and practice. Calendar includes timed tasks. Subjects will be unlinked from retained records.</p>
      <label className="row"><input type="checkbox" checked={selected.length===categories.length} onChange={e=>select(e.target.checked?categories:[])}/>Select all categories</label>
      {categories.map(c=><label key={c} className="row"><input type="checkbox" checked={selected.includes(c)} onChange={e=>select(e.target.checked?[...selected,c]:selected.filter(k=>k!==c))}/>{c}</label>)}
      <button className="danger" disabled={!selected.length} onClick={clear}>Delete selected data</button>
    </details>
  </>
}
