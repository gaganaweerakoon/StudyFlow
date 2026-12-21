import { useState } from 'react';
import { ArrowUpRight, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronRight, CircleCheck,
  Clock, FileText, Layers, Play, Plus, Target, Trophy } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../../context/AppContext';
import type { FlashcardDeck, FlashcardItem, NoteItem, PracticeQuiz, Subject } from '../../types/studyflow';
import { localDay } from '../../domain/dateTime';
import { uniqueHistory } from '../../study/history';
import { focusCredits } from '../../utils/focusCredits';
import { calculateSubjectProgress } from '../../utils/studyLogic';
import { NoteFilters, NotePreview, useNoteLibrary } from '../notes/NoteLibrary';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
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

export function SyllabusSummary({sub,progress,weekly}:{
  sub:Subject; progress:ReturnType<typeof calculateSubjectProgress>; weekly:{total:number;completed:number}
}) {
  const {focusHistory} = useApp();
  const today = localDay();
  const credits = uniqueHistory(focusHistory).filter(log=>log.subjectId===sub.id)
    .flatMap(log=>focusCredits(log)).filter(row=>row.seconds>0 && row.day<=today);
  const last = credits.map(row=>row.day).sort().at(-1);
  const hours = credits.reduce((sum,row)=>sum+row.seconds,0)/3600 || sub.totalHours;
  return <div className="syllabus-summary">
    <section><span><BookOpen/>Syllabus completion</span><b>{progress.percent}%</b>
      <Progress aria-label="Syllabus completion" value={progress.percent}/>
      <small>{progress.completed} of {progress.total} topics complete</small></section>
    <section><span><Target/>Weekly time goal</span><b>{studyTime(weekly.completed)||'0m'}</b>
      {!!weekly.total && <Progress aria-label="Weekly target" value={Math.min(100,100*weekly.completed/weekly.total)}/>}
      <small>{weekly.total ? studyTime(weekly.total)+' planned' : 'No time planned'}</small></section>
    <section><span><Clock/>Total study time</span><b>{studyTime(hours)||'0m'}</b></section>
    <section><span><CalendarDays/>Last studied</span><strong>{last ? shortDate(last) : sub.lastStudied?.trim() || 'No sessions yet'}</strong></section>
  </div>;
}

export function SubjectNotes({sub,notes}:{sub:Subject;notes:NoteItem[]}) {
  const {createNote,setSelectedNoteId,setNotesSyllabusScope,setRoute} = useApp();
  const library = useNoteLibrary(notes,[sub]);
  function open(id?:string) {
    setNotesSyllabusScope({subjectId:sub.id});
    if (id) setSelectedNoteId(id);
    else createNote(sub.id,'fld-all');
    setRoute('notes');
  }
  return <>
    <NoteFilters library={library}>
      <Button onClick={()=>open()}><Plus/>New note</Button>
    </NoteFilters>
    {!library.visible.length && <Card className="work-empty subject-blank"><FileText/>
      <strong>{notes.length?'No matching notes':'No notes for this subject yet'}</strong>
      {!!notes.length&&<Button size="sm" variant="outline" onClick={library.reset}>Clear filters</Button>}
    </Card>}
    <div className="subject-notes">{library.visible.map(n=><Card key={n.id}>
      <NotePreview note={n} subject={sub} onOpen={()=>open(n.id)}/>
    </Card>)}</div>
  </>;
}

export function SubjectCards({decks,cards}:{decks:FlashcardDeck[];cards:FlashcardItem[]}) {
  const {setStudyResourceToOpen,setRoute} = useApp();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState('');
  const groups = decks.map(deck=>{
    const all = cards.filter(c=>c.deckId===deck.id);
    const visible = all.filter(c=>matches(query,deck.title,c.front,c.back,c.hint||'') &&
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
      <Button variant="outline" onClick={()=>setRoute('flashcards')}>All decks<ArrowUpRight/></Button>
    </div>
    {!groups.length && <Card className="work-empty subject-blank"><Layers/><strong>{decks.length?'No matching cards':'No decks for this subject yet'}</strong>
      {(filter||query)&&<Button size="sm" variant="outline" onClick={()=>{setQuery('');setFilter('')}}>Clear filters</Button>}</Card>}
    {groups.map(({deck,all,visible})=><Card key={deck.id} className="subject-panel">
      <header>
        <h2><Layers/><span>{deck.title}</span></h2>
        <span>{visible.length===all.length?all.length:visible.length+' of '+all.length} {all.length===1?'card':'cards'} · {all.filter(c=>c.dueToday).length} due</span>
        <Button size="sm" disabled={!all.length} onClick={()=>{
          setStudyResourceToOpen({route:'flashcards',id:deck.id});setRoute('flashcards');
        }}><Play/>{all.some(c=>c.dueToday)?'Review due ('+all.filter(c=>c.dueToday).length+')':'Practice'}</Button>
      </header>
      {!all.length && <p>No cards in this deck.</p>}
      <CardQuestions visible={visible}/>
    </Card>)}
  </>;
}

export function SubjectPerformance({sub,quizzes}:{sub:Subject;quizzes:PracticeQuiz[]}) {
  const attempts = quizzes.flatMap(q=>(q.attempts??[]).map(a=>({title:q.title,at:a.at,score:a.score})))
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const scores = attempts.map(a=>a.score);
  const latest = attempts.at(-1);
  const recent = attempts.slice(-10);
  const {setRoute}=useApp();
  const action = <Button variant="outline" size="sm" onClick={()=>setRoute('practice')}>Practice tests<ArrowUpRight/></Button>;
  if (!latest) return <Card className="work-empty subject-blank"><ChartNoAxesCombined/><strong>No attempts recorded for {sub.name} yet.</strong>{action}</Card>;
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

export function CardQuestions({visible}:{visible:FlashcardItem[]}) {
  return <>
      {visible.map(c=><details className="card-question" key={c.id}>
        <summary><ChevronRight className="twist"/><span dir="auto">{c.front}</span>
          <Badge className="work-subject" data-mastery={c.mastery}>{c.mastery}</Badge><small>Interval {c.intervalDays}d</small>
        </summary>
        <p dir="auto">{c.back}</p>
      </details>)}
  </>;
}
