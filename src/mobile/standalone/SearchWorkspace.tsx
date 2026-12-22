import {useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {List,Search,usePhone,type Route} from './shared';

export function SearchWorkspace(){
 const {data,go}=usePhone();
 const [query,search]=useState('');
 const rows:{kind:string;title:string;route:Route;id:string;match:string}[]=[];
 function include(kind:string,route:Route,id:string,title:string,body=''){
   const i=title.toLocaleLowerCase().indexOf(query.trim().toLocaleLowerCase());
   const j=body.toLocaleLowerCase().indexOf(query.trim().toLocaleLowerCase());
   if(i>=0||j>=0)rows.push({kind,title,route,id,match:j>=0?body.slice(Math.max(0,j-35),j+80):''});
 }
 if(query.trim()){
   data.tasks.forEach(t=>include(t.time?'Planner':'Task','Task',t.id,t.title,t.details));
   data.notes.forEach(n=>include('Note','Read',n.id,n.title,n.body+' '+n.assets.map(a=>a.name).join(' ')));
   data.goals.forEach(g=>include('Goal','Goal',g.id,g.title,g.milestones.map(m=>m.title).join(' ')));
   data.subjects.forEach(s=>include('Subject','Subject',s.id,s.title,s.topics.map(t=>[t.unit,t.chapter,t.title].join(' ')).join(' ')));
   data.exams.forEach(e=>include('Exam','Exam',e.id,e.title,e.room));
   data.cards.forEach(c=>include('Flashcard','Deck',c.deckId,c.front,c.back));
   data.quizzes.forEach(q=>include('Practice','Test',q.id,q.title,q.questions.map(v=>v.prompt).join(' ')));
   data.logs.forEach(l=>include('Focus','Record',l.id,l.title,l.date));
 }
 return <>
   <Search value={query} set={search}/>
   <small>{query.trim()?rows.length+(rows.length===1?' match':' matches'):'Find notes, syllabus topics, tasks and study materials offline.'}</small>
   {query.trim()&&<List items={rows} render={r=><button className="link" key={r.kind+r.id+r.title} onClick={()=>go(r.route,r.id)}><span className="grow">{r.title}<small>{r.kind}{r.match && ' · '+r.match}</small></span><ChevronRight size={18}/></button>}/>}
 </>
}
