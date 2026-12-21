import { BookOpen, CalendarDays, ChartNoAxesCombined, CircleHelp, FileText, ListChecks, NotebookTabs, Timer } from 'lucide-react';
import { useAssistant } from './AssistantContext';
import { useApp } from '../context/AppContext';
import { getEditionCapabilities } from '../domain/capabilities';

export function PhoneStart({study, review}:{study:()=>void; review:()=>void}) {
  const pip = useAssistant();
  const app = useApp();
  const access = pip.includeContext && pip.pipPrivacy.study;
  const permitted = (groups:string[]) => access && !pip.draftMentions.dismissedChannels.some(c=>groups.includes(c));
  const today = getEditionCapabilities().pipTodayBrief && permitted(['tasks','calendar','syllabus','focus']);
  const read = (command:string) => void pip.send(false,command);
  const noteAccess = pip.evidence.materials.length>0;
  const shortcuts = [
    {label:'Agenda', icon:CalendarDays, color:'purple', action:()=>read('/agenda'), show:permitted(['calendar','tasks'])},
    {label:'Deadlines', icon:ListChecks, color:'coral', action:()=>read('/due this week'), show:permitted(['tasks'])},
    {label:'Progress', icon:ChartNoAxesCombined, color:'green', action:()=>read('/progress'), show:permitted(['calendar','tasks','syllabus','focus'])},
    {label:'Study tools', icon:BookOpen, color:'blue', action:study, show:true},
    {label:'Commands', icon:CircleHelp, color:'purple', action:()=>read('/help'), show:!access},
  ];
  return <div className="phone-start">
    <section className="phone-hero">
      <p>{new Intl.DateTimeFormat(undefined,{weekday:'long',month:'short',day:'numeric'}).format(new Date())}</p>
      <h2>Ready to<br/>study?</h2>
      <button type="button" onClick={()=>today ? pip.setTodayView('now') : app.setRoute('focus')}>
        {today ? <CalendarDays/> : <Timer/>}{today ? 'My day':'Focus timer'}
      </button>
    </section>
    <h2>Quick actions</h2>
    <div className="phone-quick">
      {shortcuts.filter(item=>item.show).map(({label,icon:Icon,action,color})=>
        <button key={label} type="button" data-color={color} onClick={action}><span><Icon/></span>{label}</button>)}
    </div>
    <h2>Study materials</h2>
    <button type="button" className="phone-material" onClick={noteAccess ? review : study}>
      <span>{noteAccess?<FileText/>:<NotebookTabs/>}</span>
      <div><strong>{noteAccess?'Review sources':'Build a lesson'}</strong>
        <small>{noteAccess?'Find passages in your notes and PDFs':'Make flashcards and quizzes from text'}</small></div>
    </button>
  </div>;
}
