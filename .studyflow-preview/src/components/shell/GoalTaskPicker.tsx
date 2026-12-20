import React,{useState} from 'react';
import {createPortal} from 'react-dom';
import {Link2,Search,X} from 'lucide-react';
import {useApp} from '../../context/AppContext';
import {WorkDialog,SubjectTag} from '../work/Controls';
import {Button} from '../ui/button';
import {Checkbox} from '../ui/checkbox';
import {localDay} from '../../domain/dateTime';
import {revealScroll} from '../ui/quietScroll';

export function GoalTaskPicker({excluded,link}:{excluded:(string|undefined)[],link:(id:string)=>void}){
  const {tasks,subjects}=useApp();
  const [open,setOpen]=useState(false);
  const [query,search]=useState('');
  const [status,setStatus]=useState('');
  const [subject,setSubject]=useState('');
  const [priority,setPriority]=useState('');
  const [sort,setSort]=useState('date');
  const [chosen,setChosen]=useState<string[]>([]);
  function clear(){search('');setStatus('');setPriority('');setSubject('');setSort('date')}
  function close(){setOpen(false);clear();setChosen([])}
  const available=tasks.filter(t=>!excluded.includes(t.id));
  const today=localDay();
  const results=available.filter(t=>{
    const sub=subjects.find(s=>s.id===t.subjectId);
    return (!subject||(t.subjectId||'general')===subject)&&(!priority||t.priority===priority)
      &&(!status||(status==='overdue'?t.status!=='done'&&t.dueDate&&t.dueDate<today:status==='open'?t.status!=='done':t.status===status))
      &&[t.title,sub?.name,sub?.code,t.dueDate].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  }).sort((a,b)=>sort==='title'?a.title.localeCompare(b.title):(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));
  return <>
    <Button className="w-full" variant="outline" type="button" onClick={()=>setOpen(true)} disabled={!available.length}>
      <Link2/>{available.length?'Link an existing task':'No more tasks to link'}
    </Button>
    {open&&createPortal(<WorkDialog label="Link existing tasks" onDismiss={close}>
      <div className="goal-picker" onKeyDown={e=>{if(e.key==='Enter'&&e.target instanceof HTMLInputElement)e.preventDefault()}}>
        <header className="flex items-center justify-between"><h2>Link existing tasks</h2>
          <Button variant="ghost" size="icon-sm" aria-label="Close task picker" onClick={close}><X/></Button></header>
        <label className="relative block"><Search size={15} className="absolute top-3 left-3"/>
          <input type="search" className="w-full pl-9 pr-2" aria-label="Search tasks" placeholder="Search tasks or subjects" value={query} onChange={e=>search(e.target.value)}/></label>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Filter by subject" value={subject} onChange={e=>setSubject(e.target.value)}>
            <option value="">All subjects</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}<option value="general">General</option>
          </select>
          <select aria-label="Filter by status" value={status} onChange={e=>setStatus(e.target.value)}>
            <option value="">All statuses</option><option value="open">Open</option><option value="todo">To do</option><option value="in_progress">In progress</option><option value="review">Review</option><option value="overdue">Overdue</option><option value="done">Completed</option>
          </select>
          <select aria-label="Filter by priority" value={priority} onChange={e=>setPriority(e.target.value)}>
            <option value="">All priorities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select>
          <select aria-label="Sort tasks" value={sort} onChange={e=>setSort(e.target.value)}>
            <option value="date">Due date ↑</option><option value="title">Title A–Z</option>
          </select>
        </div>
        <div className="flex justify-between items-center text-xs"><span>{results.length} results · {chosen.length} selected</span>
          <Button size="sm" variant="ghost" onClick={clear}>Clear filters</Button></div>
        <div className="goal-options quiet-scroll" onScroll={revealScroll}>
          {!results.length&&<p className="p-4 text-center">No matching tasks</p>}
          {results.map(t=><label key={t.id}>
            <Checkbox aria-label={t.title} checked={chosen.includes(t.id)} onCheckedChange={yes=>setChosen(prev=>yes?[...prev,t.id]:prev.filter(id=>id!==t.id))}/>
            <span>{t.title}<small><SubjectTag subject={subjects.find(s=>s.id===t.subjectId)}/> {t.dueDate||'No date'} · {t.priority} · {t.status==='done'?'Completed':t.status==='todo'?'To do':t.status.replace('_',' ')}</small></span>
          </label>)}
        </div>
        <footer className="flex gap-2 justify-end"><Button variant="ghost" onClick={close}>Cancel</Button>
          <Button disabled={!chosen.length} onClick={()=>{chosen.forEach(link);close()}}>Link {chosen.length||''} {chosen.length===1?'task':'tasks'}</Button></footer>
      </div>
    </WorkDialog>,document.body)}
  </>
}
