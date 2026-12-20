import { useState } from 'react';
import { ArrowUpRight, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronRight, CircleCheck,
  Clock, FileText, Layers, ListChecks, Paperclip, Pin, Play, Plus, Target, Trophy } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../../context/AppContext';
import type { FlashcardDeck, FlashcardItem, NoteItem, PracticeQuiz, Subject, TaskItem } from '../../types/studyflow';
import { localDay } from '../../domain/dateTime';
import { uniqueHistory } from '../../study/history';
import { focusCredits } from '../../utils/focusCredits';
import { calculateSubjectProgress } from '../../utils/studyLogic';
import { chapterNumber, groupedChapters, stripSyllabusNumberPrefix } from '../../utils/syllabusHierarchy';
import { markdownToPlainPreview } from '../../assistant/markdownNormalize';
import { getChapterStats, type DetailTab } from './subjectHelpers';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { Checkbox } from '../ui/checkbox';
import { Progress } from '../ui/progress';
import { ChoiceSelect, Finder } from '../work/Controls';

const matches = (query:string,...fields:string[]) =>
  fields.some(text=>text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
const shortDate = (date:string) => {
  const value = new Date(date.length===10 ? date+'T12:00:00' : date);
  return Number.isFinite(+value) ? value.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}) : date;
};

export function studyTime(hours: number) {
  const minutes = Math.round(hours * 60);
  return [minutes >= 60 && `${Math.floor(minutes / 60)}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(' ');
}

function Metric({icon:Icon,label,value,caption}:{icon:typeof Clock;label:string;value:string;caption:string}) {
  return <Card className="subject-metric">
    <span><Icon/>{label}</span><strong>{value}</strong><small>{caption}</small>
  </Card>;
}

export function SubjectOverview({sub,tasks,progress,weekly,open,changeTab}:{
  sub:Subject; tasks:TaskItem[]; progress:ReturnType<typeof calculateSubjectProgress>;
  weekly:{total:number;completed:number};open:(id:string)=>void;changeTab:(tab:DetailTab)=>void;
}) {
  const {focusHistory,toggleTaskStatus} = useApp();
  const today = localDay();
  const credits = uniqueHistory(focusHistory).filter(log=>log.subjectId===sub.id)
    .flatMap(log=>focusCredits(log)).filter(row=>row.seconds>0 && row.day<=today);
  const last = credits.map(row=>row.day).sort().at(-1);
  const hours = credits.reduce((sum,row)=>sum+row.seconds,0)/3600 || sub.totalHours;
  const groups = groupedChapters(sub).filter(g=>!g.unit.archived)
    .map(g=>({...g, chapters:g.chapters.filter(ch=>!ch.archived)})).filter(g=>g.chapters.length);
  const upcoming = tasks.filter(t=>t.status!=='done').sort((a,b)=>(a.dueDate||'~').localeCompare(b.dueDate||'~'));
  const done = tasks.filter(t=>t.status==='done');
  const taskRow = (task:TaskItem) => <label className="agenda-item" key={task.id}>
    <Checkbox checked={task.status==='done'} aria-label={'Toggle '+task.title} onCheckedChange={()=>toggleTaskStatus(task.id)}/>
    <span>{task.title}<small><CalendarDays/>{task.dueDate ? shortDate(task.dueDate) : task.dueLabel || 'No due date'}</small></span>
  </label>;
  return <>
    <div className="subject-metrics">
      <Metric icon={BookOpen} label="Syllabus progress" value={progress.percent+'%'} caption={progress.completed+' of '+progress.total+' topics'}/>
      <Metric icon={Clock} label="Total study time" value={studyTime(hours)||'0m'}
        caption={last ? 'Last studied '+shortDate(last) : sub.lastStudied?.trim() || 'No sessions logged'}/>
      <Metric icon={Target} label="This week" value={studyTime(weekly.completed)||'0m'}
        caption={weekly.total ? studyTime(weekly.total)+' planned' : 'No time planned'}/>
    </div>
    <div className="subject-overview">
      <Card className="subject-panel">
        <header><h2><Layers/>Chapter mastery</h2>
          <Button size="sm" variant="ghost" onClick={()=>changeTab('chapters')}>Syllabus<ChevronRight/></Button>
        </header>
        {!groups.length && <p>No active chapters yet.</p>}
        {groups.map(({unit,number,chapters})=>{
          const stats = calculateSubjectProgress(chapters);
          return <details className="mastery-group" key={unit.id}>
            <summary><ChevronRight className="twist"/><Badge className="work-subject">{String(number).padStart(2,'0')}</Badge>
              <span>{stripSyllabusNumberPrefix(unit.title)}
                <small>{chapters.length} {chapters.length===1?'chapter':'chapters'} · {stats.completed}/{stats.total} topics</small>
              </span>
              <Progress value={stats.percent} aria-label={unit.title}/><b>{stats.percent}%</b>
            </summary>
            {chapters.map(ch=>{
              const stat = getChapterStats(ch);
              return <button key={ch.id} onClick={()=>open(ch.id)} aria-haspopup="dialog">
                <Badge className="work-subject">{chapterNumber(sub,ch.id)}</Badge>
                <span>{stripSyllabusNumberPrefix(ch.title)}<small>{stat.completed}/{stat.total} topics</small></span>
                <Progress value={stat.percent} aria-label={ch.title}/><b>{stat.percent}%</b>
              </button>;
            })}
          </details>;
        })}
      </Card>
      <Card className="subject-panel">
        <header><h2><ListChecks/>Open tasks ({upcoming.length})</h2>
          <Button variant="ghost" size="sm" onClick={()=>changeTab('tasks')}>All tasks<ChevronRight/></Button></header>
        {upcoming.length ? upcoming.map(taskRow) : <p>No open tasks.</p>}
        {!!done.length && <details><summary><ChevronRight className="twist"/>Completed ({done.length})</summary>{done.map(taskRow)}</details>}
      </Card>
    </div>
  </>;
}

export function SubjectNotes({sub,notes}:{sub:Subject;notes:NoteItem[]}) {
  const {createNote,setSelectedNoteId,setNotesSyllabusScope} = useApp();
  const [query,setQuery] = useState('');
  const visible = notes.filter(n=>matches(query,n.title,n.content,...n.tags)).sort((a,b)=>Number(b.pinned)-Number(a.pinned));
  function open(id?:string) {
    setNotesSyllabusScope({subjectId:sub.id});
    if (id) setSelectedNoteId(id);
    else createNote(sub.id,'fld-all');
    location.hash='notes';
  }
  return <>
    <div className="panel-tools">
      <Finder label="Search notes" placeholder="Search titles, notes and tags" value={query} onChange={setQuery}/>
      <Button onClick={()=>open()}><Plus/>New note</Button>
    </div>
    {!visible.length && <Card className="work-empty"><FileText/>{query?'No matching notes':'No notes for this subject yet'}</Card>}
    <div className="subject-notes">{visible.map(n=><Card key={n.id}>
      <button className="note-preview" onClick={()=>open(n.id)}>
        <span className="panel-line"><span className="syllabus-icon"><FileText/></span>
          <strong>{n.title||'Untitled note'}</strong>{n.pinned && <Pin/>}<ArrowUpRight/></span>
        <span className="note-excerpt">{markdownToPlainPreview(n.content)|| (n.pdf ? 'PDF document' : 'Start writing…')}</span>
        <span className="note-foot"><Clock/>Updated {n.updatedAt}
          {!!n.attachments.length && <><Paperclip/>{n.attachments.length}</>}
          {n.tags.slice(0,3).map(tag=><Badge key={tag} className="work-subject">{tag}</Badge>)}
        </span>
      </button>
    </Card>)}</div>
  </>;
}

export function SubjectCards({decks,cards}:{decks:FlashcardDeck[];cards:FlashcardItem[]}) {
  const {setStudyResourceToOpen} = useApp();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('');
  const groups = decks.map(deck=>{
    const all = cards.filter(c=>c.deckId===deck.id);
    const visible = all.filter(c=>matches(query,deck.title,c.front,c.back) &&
      (!filter || (filter==='due' ? c.dueToday : c.mastery===filter)));
    return {deck,all,visible};
  }).filter(g=>g.visible.length || (!filter && !query));
  return <>
    <div className="panel-tools">
      <Finder label="Search flashcards" placeholder="Search decks, questions and answers" value={query} onChange={setQuery}/>
      <ChoiceSelect label="Filter flashcards" value={filter} onChange={setFilter}>
        <option value="">All cards</option><option value="due">Due today</option>
        <option value="new">New</option><option value="learning">Learning</option><option value="mature">Mature</option>
      </ChoiceSelect>
      <Button variant="outline" onClick={()=>location.hash='flashcards'}>All decks<ArrowUpRight/></Button>
    </div>
    {!groups.length && <Card className="work-empty"><Layers/>{decks.length?'No matching cards':'No decks for this subject yet'}</Card>}
    {groups.map(({deck,all,visible})=><Card key={deck.id} className="subject-panel">
      <header>
        <h2><Layers/><span>{deck.title}</span></h2>
        <span>{visible.length===all.length?all.length:visible.length+' of '+all.length} {all.length===1?'card':'cards'} · {all.filter(c=>c.dueToday).length} due</span>
        <Button size="sm" disabled={!all.length} onClick={()=>{
          setStudyResourceToOpen({route:'flashcards',id:deck.id});location.hash='flashcards';
        }}><Play/>Study deck</Button>
      </header>
      {!all.length && <p>No cards in this deck.</p>}
      {visible.map(c=><details className="card-question" key={c.id}>
        <summary><ChevronRight className="twist"/><span>{c.front}</span>
          <Badge className="work-subject">{c.mastery}</Badge><small>Interval {c.intervalDays}d</small>
        </summary>
        <p>{c.back}</p>
      </details>)}
    </Card>)}
  </>;
}

export function SubjectPerformance({sub,quizzes}:{sub:Subject;quizzes:PracticeQuiz[]}) {
  const attempts = quizzes.flatMap(q=>(q.attempts??[]).map(a=>({title:q.title,at:a.at,score:a.score})))
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const scores = attempts.map(a=>a.score);
  const latest = attempts.at(-1);
  const recent = attempts.slice(-10);
  const action = <Button variant="outline" size="sm" onClick={()=>location.hash='practice'}>Practice tests<ArrowUpRight/></Button>;
  if (!latest) return <Card className="work-empty"><ChartNoAxesCombined/>No attempts recorded for {sub.name} yet.{action}</Card>;
  return <>
    <div className="subject-metrics">
      <Metric icon={Target} label="Average score" value={Math.round(scores.reduce((a,b)=>a+b,0)/scores.length)+'%'}
        caption={scores.length+(scores.length===1?' attempt':' attempts')+' recorded'}/>
      <Metric icon={Trophy} label="Best score" value={Math.max(...scores)+'%'} caption="Across all attempts"/>
      <Metric icon={CircleCheck} label="Latest score" value={latest.score+'%'} caption={shortDate(latest.at)}/>
    </div>
    <Card className="subject-panel">
      <header><h2><ChartNoAxesCombined/>Practice scores</h2><span>Latest {recent.length} {recent.length===1?'attempt':'attempts'}</span>{action}</header>
      <div className="performance-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={recent} margin={{top:12,right:26,left:0,bottom:0}}>
            <CartesianGrid vertical={false} stroke="var(--border-subtle)" strokeDasharray="4 4"/>
            <XAxis dataKey="at" tickMargin={9} height={36} tickFormatter={d=>shortDate(d)} tickLine={false} axisLine={false}
              tick={{fill:'var(--quiet)',fontSize:12}} interval="preserveStartEnd" minTickGap={20}/>
            <YAxis domain={[0,100]} ticks={[0,25,50,75,100]} unit="%" axisLine={false} tickLine={false} tick={{fill:'var(--quiet)',fontSize:12}}/>
            <Tooltip labelFormatter={d=>shortDate(String(d))} contentStyle={{background:'var(--bg-elevated)',border:'1px solid var(--border-subtle)',borderRadius:8}}/>
            <Line dataKey="score" name="Score" unit="%" stroke={sub.color} strokeWidth={2.5} dot={{r:4,fill:'var(--bg-surface)'}} isAnimationActive={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
    <Card className="subject-panel">
      <header><h2><Clock/>Attempt history</h2></header>
      {attempts.slice().reverse().map((a,i)=><div className="attempt-line" key={i}>
        <span>{a.title}</span><small>{shortDate(a.at)}</small><Progress value={a.score} aria-label={a.title}/><b>{a.score}%</b>
      </div>)}
    </Card>
  </>;
}
