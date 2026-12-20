import { useState } from 'react';
import { ArrowDownAZ, ArrowDownZA, ArrowUpDown, BookOpen, Check, ChevronRight, FileText, Paperclip, Pin } from 'lucide-react';
import type { NoteItem, Subject } from '../../types/studyflow';
import { markdownToPlainPreview } from '../../assistant/markdownNormalize';
import { syllabusLinkLabels } from '../../utils/syllabusHierarchy';
import { Finder, tone } from '../work/Controls';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { SUBJECT_ICONS } from '../subjects/subjectHelpers';
import './noteLibrary.css';

const fileCount = (n:NoteItem) => n.attachments.length + Number(!!n.pdf && !n.attachments.some(a=>a.name===n.pdf?.name));
const filters = ['All','Pinned','Files'] as const;
const orders = ['Pinned first','Title A–Z','Title Z–A'] as const;

export function useNoteLibrary(notes:NoteItem[], subjects:Subject[]) {
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<typeof filters[number]>('All');
  const [order,setOrder] = useState<typeof orders[number]>('Pinned first');
  const term = query.trim().toLocaleLowerCase();
  const found = !term ? notes : notes.filter(n=>{
    const sub = subjects.find(s=>s.id===n.subjectId);
    return [n.title,n.content,sub?.name,sub?.code,...n.tags,...syllabusLinkLabels(sub,n.syllabusLinks),
      ...n.attachments.map(a=>a.name),n.pdf?.name].some(field=>field?.toLocaleLowerCase().includes(term));
  });
  const results = {All:found,Pinned:found.filter(n=>n.pinned),Files:found.filter(n=>fileCount(n)>0)};
  const visible = [...results[filter]].sort((a,b)=>order==='Pinned first'
    ? Number(!!b.pinned)-Number(!!a.pinned)
    : a.title.localeCompare(b.title,undefined,{numeric:true,sensitivity:'base'})*(order==='Title A–Z'?1:-1));
  function reset() { setFilter('All'); setQuery(''); }
  return {query,setQuery,filter,setFilter,order,setOrder,results,visible,reset};
}

export function NoteFilters({library,children}:{library:ReturnType<typeof useNoteLibrary>;children?:React.ReactNode}) {
  const {query,setQuery,order,setOrder,filter,setFilter,results} = library;
  const [open,setOpen] = useState(false);
  return <div className="note-filters">
    <div className="note-search">
      <Finder label="Search notes" placeholder="Search notes" value={query} onChange={setQuery}/>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="icon" aria-label="Sort notes" title={order}>
            {order==='Pinned first'?<ArrowUpDown/>:order==='Title Z–A'?<ArrowDownZA/>:<ArrowDownAZ/>}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="work note-popover w-44 p-1" align="end">
          {orders.map(o=><Button key={o} variant="ghost" className="w-full justify-between" aria-pressed={order===o}
            onClick={()=>{setOrder(o);setOpen(false)}}>{o}{order===o&&<Check/>}</Button>)}
        </PopoverContent>
      </Popover>
      {children}
    </div>
    <div className="note-tabs" role="group" aria-label="Filter notes">
      {filters.map(f=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>
        {f}<span>{results[f].length}</span>
      </button>)}
    </div>
  </div>;
}

export function NotePreview({note:n,subject,active,onOpen}:{
  note:NoteItem;subject?:Subject;active?:boolean;onOpen:()=>void
}) {
  const files = fileCount(n);
  const excerpt = markdownToPlainPreview(n.content.slice(0,600));
  const links = syllabusLinkLabels(subject,n.syllabusLinks).join(' · ');
  return <button className="note-preview note-tile" onClick={onOpen} aria-current={active||undefined}>
    <span className="nt-title"><FileText/><strong dir="auto">{n.title||'Untitled note'}</strong>
      {n.pinned&&<Pin aria-label="Pinned" className="text-[var(--accent-text)]"/>}</span>
    {excerpt&&<span className="nt-excerpt" dir="auto">{excerpt}</span>}
    {links&&<span className="nt-links" title={links}>{links}</span>}
    <span className="nt-meta"><span>{n.updatedAt}</span>
      {!!files&&<span><Paperclip/>{files}</span>}
      {n.tags.slice(0,3).map(tag=><span key={tag} className="nt-tag">{tag}</span>)}
    </span>
  </button>;
}

export function NoteGroups({notes,subjects,selected,onOpen}:{
  notes:NoteItem[];subjects:Subject[];selected?:string;onOpen:(id:string)=>void
}) {
  const [closed,setClosed] = useState<string[]>([]);
  const groups = new Map<string,NoteItem[]>();
  const byId = new Map(subjects.map(s=>[s.id,s]));
  for(const note of notes) {
    const id = byId.has(note.subjectId)?note.subjectId:'';
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id)!.push(note);
  }
  return <>{[...subjects,undefined].map(sub=>{
    const id = sub?.id??'';
    const items = groups.get(id);
    if(!items) return null;
    const Icon = (sub&&SUBJECT_ICONS[sub.icon])||BookOpen;
    const open = !closed.includes(id);
    return <section key={id} style={tone(sub?.color)}>
      <button className="nt-group" aria-expanded={open}
        onClick={()=>setClosed(open?[...closed,id]:closed.filter(k=>k!==id))}>
        <ChevronRight className={open?'rotate-90':''}/><Icon/><span>{sub?.name||'General'}</span><small>{items.length}</small>
      </button>
      {open&&items.map(n=><NotePreview key={n.id} note={n} subject={sub} active={selected===n.id} onOpen={()=>onOpen(n.id)}/>)}
    </section>;
  })}</>;
}
