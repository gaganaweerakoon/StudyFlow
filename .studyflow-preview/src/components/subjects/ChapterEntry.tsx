import { useState, useRef, useEffect } from 'react';
import { Collapsible } from 'radix-ui';
import { ChevronRight, CircleCheck, CircleDashed, CircleDot, RotateCcw, ListChecks, ArrowUp, ArrowDown, Trash2 } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { SyllabusActions } from './SyllabusCard';
import { getChapterStats } from './subjectHelpers';
import type { ChapterItem, Subject } from '../../types/studyflow';
import { matchesSyllabusScope, chapterNumber, stripSyllabusNumberPrefix } from '../../utils/syllabusHierarchy';
import { useApp } from '../../context/AppContext';

export function chapterStatus(ch: ChapterItem) {
  if (ch.topics.length && ch.topics.every(t => t.completed)) return 'Completed';
  if (ch.topics.some(t => !t.completed && t.revisionStatus === 'in_review')) return 'Needs revision';
  return ch.topics.some(t => t.completed) ? 'In progress' : 'Not started';
}
const icons = { Completed: CircleCheck, 'Needs revision': RotateCcw, 'In progress': CircleDot, 'Not started': CircleDashed };
const levels = ['Unfamiliar', 'Learning', 'Familiar', 'Confident', 'Very confident'];

function Rating({value, change, label}: {value:number; change:(n:number)=>void; label:string}) {
  return <div className="rating" role="group" aria-label={label + ' confidence ' + value + ' of 5'}>
    {levels.map((text,i) => <button key={text} title={text + ' · ' + (i+1) + '/5'}
      aria-pressed={value===i+1} aria-label={text + ', ' + (i+1) + ' of 5'} data-lit={i+1 <= Math.round(value)}
      onClick={() => change(i+1)} />)}
  </div>;
}

export function ChapterEntry({sub,ch,grid,reveal,earlier,later,edit,remove}: {
  sub:Subject; ch:ChapterItem; grid:boolean; reveal?:boolean; earlier?:()=>void; later?:()=>void; edit:()=>void; remove:()=>void;
}) {
  const {notes,createNote,setNotesSyllabusScope,setRoute,deleteTopic,addTopic,toggleTopicCompletion, updateTopicConfidence, toggleArchiveChapter} = useApp();
  const [expanded,setExpanded] = useState(false);
  const [rating,setRating] = useState(0);
  const {percent,completed,total,avgConfidence} = getChapterStats(ch);
  const number = chapterNumber(sub,ch.id);
  const name = stripSyllabusNumberPrefix(ch.title);
  const state = chapterStatus(ch);
  const Icon = icons[state];
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (!reveal) return;
    setExpanded(true);
    trigger.current?.focus({preventScroll:true});
    trigger.current?.scrollIntoView({block:'start'});
  },[reveal]);
  const scope = {subjectId:sub.id, unitId:ch.unitId, chapterId:ch.id};
  const showNotes = () => {setNotesSyllabusScope(scope); setRoute('notes')};
  const Shell = grid ? Card : 'div';
  return <Collapsible.Root className="chapter-entry" open={expanded} onOpenChange={v=>{setExpanded(v);setRating(0)}}>
    <Shell className={grid ? 'lesson-card' : 'chapter-line'} data-status={state}>
      <Collapsible.Trigger ref={trigger} aria-label={name} className="lesson-title" title={name}>
        <ChevronRight className="twist" /><Badge>{number}</Badge>
        <strong>{name}</strong>
      </Collapsible.Trigger>
      <span className="lesson-state" title={state}><Icon />{grid && state}</span>
      <span className="lesson-count"><ListChecks />{completed}/{total} {grid && 'topics'}</span>
      <div className="lesson-progress">
        {grid ? <svg viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r="19" />
          <circle cx="22" cy="22" r="19" pathLength="100" strokeDasharray="100" strokeDashoffset={100-percent} />
        </svg> : <Progress value={percent} aria-label={name}/>}
        <b>{percent}%</b>
      </div>
      <div className="lesson-rating">{grid && <span>Confidence</span>}
        {total ? <Rating label={name} value={rating || avgConfidence} change={v=>{setExpanded(true);setRating(v)}} /> : '—'}
      </div>
      <div className="lesson-actions">
        <SyllabusActions title={name} archived={ch.archived} onEdit={edit}
          onArchive={()=>toggleArchiveChapter(sub.id,ch.id)} onDelete={remove} />
      </div>
    </Shell>
    <Collapsible.Content className="lesson-topics">
      {rating > 0 && <div className="apply-rating">
        Set all {total} topics to {rating}/5?
        <Button size="sm" variant="outline" onClick={()=>setRating(0)}>Cancel</Button>
        <Button size="sm" onClick={()=>{
          ch.topics.forEach(t=>updateTopicConfidence(sub.id,ch.id,t.id,rating)); setRating(0);
        }}>Apply</Button>
      </div>}
      <div className="lesson-summary">
        <span role="progressbar" aria-label="Chapter completion" aria-valuenow={percent}>{completed}/{total} topics · {percent}%</span>
        <span>Confidence {total ? avgConfidence+'/5' : '—'}</span>
        {earlier && <Button variant="ghost" size="icon-xs" aria-label="Move chapter earlier" onClick={earlier}><ArrowUp/></Button>}
        {later && <Button variant="ghost" size="icon-xs" aria-label="Move chapter later" onClick={later}><ArrowDown/></Button>}
      </div>
      {ch.topics.map(t=><div className="lesson-topic" key={t.id}>
        <label><Checkbox aria-label={'Toggle completion for '+t.title} checked={t.completed} onCheckedChange={()=>toggleTopicCompletion(sub.id,ch.id,t.id)} />
          <span>{t.title}<small>{t.difficulty} · {t.completed ? 'Completed' : t.revisionStatus.replaceAll('_',' ')}</small></span></label>
        <Rating label={t.title} value={t.confidence} change={n=>{setRating(0);updateTopicConfidence(sub.id,ch.id,t.id,n)}}/>
        <Button variant="ghost" size="icon-xs" aria-label={'Delete topic '+t.title} onClick={()=>deleteTopic(sub.id,ch.id,t.id)}><Trash2/></Button>
      </div>)}
      <form className="topic-add" onSubmit={e=>{
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const title = String(data.get('topic')).trim();
        if (!title) return;
        addTopic(sub.id,ch.id,title,data.get('level') as 'easy'|'medium'|'hard');
        e.currentTarget.reset();
      }}>
        <input name="topic" aria-label="New topic title" placeholder="New topic" required />
        <select name="level" aria-label="Topic difficulty" defaultValue="medium">
          <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
        </select>
        <Button type="submit" size="sm">Add topic</Button>
      </form>
      <div className="lesson-summary">
        <Button variant="ghost" size="sm" onClick={showNotes}>Linked notes ({notes.filter(n=>matchesSyllabusScope(n,sub,{subjectId:sub.id,chapterId:ch.id})).length})</Button>
        <Button variant="outline" size="sm" onClick={()=>{
          createNote(sub.id,'fld-all',{title:name,syllabusLinks:{chapterIds:[ch.id]}});showNotes();
        }}>+ Create Note</Button>
      </div>
    </Collapsible.Content>
  </Collapsible.Root>;
}
