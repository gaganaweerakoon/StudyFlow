import { useState } from 'react';
import { Collapsible } from 'radix-ui';
import { ChevronRight, CircleCheck, CircleDashed, CircleDot, RotateCcw, ListChecks, Play } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { SyllabusActions } from './SyllabusCard';
import { getChapterStats } from './subjectHelpers';
import type { ChapterItem, Subject } from '../../types/studyflow';
import { chapterNumber, stripSyllabusNumberPrefix } from '../../utils/syllabusHierarchy';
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
      aria-label={text + ', ' + (i+1) + ' of 5'} data-lit={i+1 <= Math.round(value)}
      onClick={() => change(i+1)} />)}
  </div>;
}

export function ChapterEntry({sub,ch,grid,open,edit,remove}: {
  sub:Subject; ch:ChapterItem; grid:boolean; open:()=>void; edit:()=>void; remove:()=>void;
}) {
  const {toggleTopicCompletion, updateTopicConfidence, toggleArchiveChapter} = useApp();
  const [expanded,setExpanded] = useState(false);
  const [rating,setRating] = useState(0);
  const {percent,completed,total,avgConfidence} = getChapterStats(ch);
  const number = chapterNumber(sub,ch.id);
  const name = stripSyllabusNumberPrefix(ch.title);
  const state = chapterStatus(ch);
  const Icon = icons[state];
  const action = state === 'Completed' || state === 'Needs revision' ? 'Review' : grid ?
    (completed ? 'Continue' : 'Open chapter') : 'Study';
  const Shell = grid ? Card : 'div';
  return <Collapsible.Root className="chapter-entry" open={expanded} onOpenChange={v=>{setExpanded(v);setRating(0)}}>
    <Shell className={grid ? 'lesson-card' : 'chapter-line'} data-status={state}>
      <Collapsible.Trigger className="lesson-title" title={name}>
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
        <Button variant="ghost" size="sm" onClick={open}><Play />{action}</Button>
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
      {!total && <Button variant="ghost" onClick={open}>Open chapter to add topics</Button>}
      {ch.topics.map(t=><div className="lesson-topic" key={t.id}>
        <label><Checkbox checked={t.completed} onCheckedChange={()=>toggleTopicCompletion(sub.id,ch.id,t.id)} />
          {t.title}</label>
        <Rating label={t.title} value={t.confidence} change={n=>{setRating(0);updateTopicConfidence(sub.id,ch.id,t.id,n)}}/>
      </div>)}
    </Collapsible.Content>
  </Collapsible.Root>;
}
