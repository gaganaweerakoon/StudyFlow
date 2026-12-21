import { useState } from 'react';
import { WorkDialog, tone } from '../work/Controls';
import { BookOpen, X, FileText, CircleCheck, CircleDashed, CircleDot, RotateCcw, ListChecks, ArrowUp, ArrowDown, Trash2 } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Card } from '../ui/card';
import { Progress } from '../ui/progress';
import { SyllabusActions } from './SyllabusCard';
import { getChapterStats } from './subjectHelpers';
import type { ChapterItem, Subject } from '../../types/studyflow';
import { matchesSyllabusScope, normalizeSyllabus, chapterUnit, chapterNumber, stripSyllabusNumberPrefix } from '../../utils/syllabusHierarchy';
import { useApp } from '../../context/AppContext';

export function chapterStatus(ch: ChapterItem) {
  if (ch.topics.length && ch.topics.every(t => t.completed)) return 'Completed';
  if (ch.topics.some(t => !t.completed && t.revisionStatus === 'in_review')) return 'Needs revision';
  return ch.topics.some(t => t.completed) ? 'In progress' : 'Not started';
}
const icons = { Completed: CircleCheck, 'Needs revision': RotateCcw, 'In progress': CircleDot, 'Not started': CircleDashed };
export const confidenceLevels = ['Very weak','Weak','Moderate','Confident','Mastered'];
const levels=confidenceLevels;

export function useBulkConfidence(sub:Subject){
  const {editSyllabus}=useApp();
  const [last,remember]=useState<{id:string;topics:ChapterItem['topics'];value:number}|null>(null);
  function apply(ch:ChapterItem,value:number){
    remember({id:ch.id,topics:ch.topics,value});
    editSyllabus(sub.id,s=>({...s,chapters:s.chapters.map(c=>c.id===ch.id?
      {...c,topics:c.topics.map(t=>({...t,confidence:value,confidenceSet:true}))}:c)}));
  }
  const current=last && sub.chapters.find(c=>c.id===last.id);
  const canUndo=current && current.topics.length===last.topics.length && current.topics.every(t=>
    t.confidenceSet && t.confidence===last.value && last.topics.some(p=>p.id===t.id));
  const undo=canUndo && <div className="apply-rating" role="status">
    Updated confidence for {current.topics.length} topics
    <Button size="sm" variant="outline" onClick={()=>{
      editSyllabus(sub.id,s=>({...s,chapters:s.chapters.map(c=>c.id===last.id?{...c,topics:c.topics.map(t=>{
        const old=last.topics.find(p=>p.id===t.id);
        return old?{...t,confidence:old.confidence,confidenceSet:old.confidenceSet}:t;
      })}:c)}));
      remember(null)
    }}>Undo</Button>
    <Button size="sm" variant="ghost" onClick={()=>remember(null)}>Dismiss</Button>
  </div>;
  return {apply,undo};
}

function Rating({value, change, label}: {value:number; change:(n:number)=>void; label:string}) {
  return <div className="rating" role="group" aria-label={label + ' confidence ' + value + ' of 5'}>
    {levels.map((text,i) => <button key={text} title={text + ' · ' + (i+1) + '/5'}
      aria-pressed={value===i+1} aria-label={text + ', ' + (i+1) + ' of 5'} data-lit={i+1 <= Math.round(value)}
      onClick={() => change(i+1)} />)}
  </div>;
}

export function ChapterEntry({sub,ch,grid,open,edit,remove}: {
  sub:Subject; ch:ChapterItem; grid:boolean; open:(rating?:number)=>void; edit:()=>void; remove:()=>void;
}) {
  const {toggleArchiveChapter} = useApp();
  const {percent,completed,total,avgConfidence} = getChapterStats(ch);
  const number = chapterNumber(sub,ch.id);
  const name = stripSyllabusNumberPrefix(ch.title);
  const state = chapterStatus(ch);
  const Icon = icons[state];
  if(grid)return <div className="chapter-entry">
    <Card className="syllabus-card lesson-card" data-status={state}>
      <div className="syllabus-heading">
        <span className="syllabus-icon font-mono-num">{number}</span>
        <div className="min-w-0"><h2><button type="button" className="lesson-title" aria-haspopup="dialog" onClick={()=>open()}>{name}</button></h2></div>
        <SyllabusActions title={name} archived={ch.archived} onEdit={edit}
          onArchive={()=>toggleArchiveChapter(sub.id,ch.id)} onDelete={remove}/>
      </div>
      <div className="syllabus-meter">
        <div><span>{completed}/{total} topics</span><strong>{percent}%</strong></div>
        <Progress value={percent} aria-label={name}/>
      </div>
      <footer>
        <span className="lesson-state"><Icon/>{state}</span>
        <div className="lesson-rating relative" title="Confidence"><span>Confidence</span>
          {total?<Rating label={name} value={avgConfidence} change={open}/>:'Unrated'}
        </div>
      </footer>
    </Card>
  </div>;
  return <div className="chapter-entry">
    <div className="chapter-line" data-status={state}>
      <button aria-haspopup="dialog" onClick={()=>open()} aria-label={name} className="lesson-title" title={name}>
        <Badge>{number}</Badge>
        <strong>{name}</strong>
      </button>
      <span className="lesson-state" title={state}><Icon />{grid && state}</span>
      <span className="lesson-count"><ListChecks />{completed}/{total} {grid && 'topics'}</span>
      <div className="lesson-progress">
        <Progress value={percent} aria-label={name}/>
        <b>{percent}%</b>
      </div>
      <div className="lesson-rating">{grid && <span>Confidence</span>}
        {total ? <Rating label={name} value={avgConfidence} change={open} /> : '—'}
      </div>
      <div className="lesson-actions">
        <SyllabusActions title={name} archived={ch.archived} onEdit={edit}
          onArchive={()=>toggleArchiveChapter(sub.id,ch.id)} onDelete={remove} />
      </div>
    </div>
  </div>;
}

export function ChapterDialog({sub,ch,initialRating,dismiss,canMove}: {
  sub:Subject; ch:ChapterItem; initialRating?:number; dismiss:()=>void; canMove:boolean
}) {
  const [removeId,setRemoveId]=useState<string>();
  const {apply,undo}=useBulkConfidence(sub);
  const {notes,createNote,setNotesSyllabusScope,deleteTopic,addTopic,toggleTopicCompletion,updateTopicConfidence,reorderChapter} = useApp();
  const [rating,setRating] = useState(initialRating ?? 0);
  const {percent,completed,total,avgConfidence} = getChapterStats(ch);
  const name = stripSyllabusNumberPrefix(ch.title);
  const unit = chapterUnit(sub,ch);
  const siblings = normalizeSyllabus(sub).chapters.filter(c=>c.unitId===unit?.id);
  const index = siblings.findIndex(c=>c.id===ch.id);
  const scope = {subjectId:sub.id, unitId:unit?.id, chapterId:ch.id};
  const showNotes = () => {dismiss();setNotesSyllabusScope(scope);location.hash='notes'};
  return <WorkDialog label={name} onDismiss={dismiss}>
    <div className="chapter-sheet" style={tone(sub.color)}>
      <header>
        <div className="sheet-caption">
          <Badge className="work-subject"><BookOpen/>{sub.name}</Badge>
          <span>Chapter {chapterNumber(sub,ch.id)}</span>
          <Button variant="ghost" size="icon-sm" data-initial-focus aria-label="Close chapter" onClick={dismiss}><X/></Button>
        </div>
        <h2>{name}</h2>
        {unit && <p>{unit.title}</p>}
        <div className="sheet-stats">
          <div><b>{completed}/{total} topics</b><span>{percent}%</span>
            <Progress value={percent} aria-label="Chapter completion" />
          </div>
          <div><span>Average confidence</span><b>{avgConfidence ? avgConfidence+'/5' : 'Unrated'}</b>
            {!!total && <Rating label={name} value={rating || avgConfidence} change={setRating}/>}
          </div>
        </div>
      </header>
      <section className="sheet-body">
      {undo}
      {rating > 0 && <div className="apply-rating">
        Set all {total} topics to {rating}/5?
        <Button size="sm" variant="outline" onClick={()=>setRating(0)}>Cancel</Button>
        <Button size="sm" onClick={()=>{
          apply(ch,rating); setRating(0);
        }}>Apply</Button>
      </div>}
      <div className="sheet-caption">
        <h3>Topics</h3>
        {canMove && siblings.length>1 && <>
          <Button variant="ghost" size="icon-xs" disabled={index<=0} title="Move chapter earlier" aria-label="Move chapter earlier" onClick={()=>reorderChapter(sub.id,ch.id,-1)}><ArrowUp/></Button>
          <Button variant="ghost" size="icon-xs" disabled={index<0 || index===siblings.length-1} title="Move chapter later" aria-label="Move chapter later" onClick={()=>reorderChapter(sub.id,ch.id,1)}><ArrowDown/></Button>
        </>}
      </div>
      {ch.topics.map(t=><div className="lesson-topic" key={t.id}>
        <label><Checkbox aria-label={'Toggle completion for '+t.title} checked={t.completed} onCheckedChange={()=>toggleTopicCompletion(sub.id,ch.id,t.id)} />
          <span>{t.title}<small>{t.difficulty} · {t.completed ? 'Completed' : t.revisionStatus.replaceAll('_',' ')}</small></span></label>
        <Rating label={t.title} value={t.confidenceSet===false?0:t.confidence} change={n=>{setRating(0);updateTopicConfidence(sub.id,ch.id,t.id,n)}}/>
        {removeId===t.id?<div className="flex gap-1 items-center text-sm flex-wrap">Delete topic?
          <Button variant="outline" size="sm" onClick={()=>setRemoveId(undefined)}>Cancel</Button>
          <Button variant="destructive" size="sm" onClick={()=>{deleteTopic(sub.id,ch.id,t.id);setRemoveId(undefined)}}>Delete</Button>
        </div>:<Button variant="ghost" size="icon-xs" aria-label={'Delete topic '+t.title} onClick={()=>setRemoveId(t.id)}><Trash2/></Button>}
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
      </section>
      <footer className="sheet-caption">
        <Button variant="ghost" size="sm" onClick={showNotes}><FileText/>Linked notes ({notes.filter(n=>matchesSyllabusScope(n,sub,{subjectId:sub.id,chapterId:ch.id})).length})</Button>
        <Button variant="outline" size="sm" onClick={()=>{
          createNote(sub.id,'fld-all',{title:name,syllabusLinks:{chapterIds:[ch.id]}});showNotes();
        }}>+ Create Note</Button>
      </footer>
    </div>
  </WorkDialog>;
}
