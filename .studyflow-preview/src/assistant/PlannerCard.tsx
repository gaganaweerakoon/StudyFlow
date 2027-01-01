import { validSeriesEnd, endHint } from '../study/seriesEnd';
import { recurringWeekdays } from '../desktop/legacy';
import { useState } from 'react';
import { CalendarDays, Timer, Repeat, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { RemoveBlock } from '../components/shell/RemoveBlock';
import { formatHourLabel } from '../utils/studyLogic';
import { validPlannerSlot } from '../study/plannerSlot';
import { MAX_FOCUS_MINUTES } from '../utils/focusTimerLogic';
import { dayIndex, dayNames, matchingBlocks, type PlannerDraft } from './plannerPrompt';
import type { StudySession } from '../types/studyflow';
import type { PipFocusStart } from './pipFocusStart';
import './plannerCard.css';

export interface PlannerTurn {
  id: string;
  draft: PlannerDraft;
  allowed: () => boolean;
  finish: (text: string) => void;
  start: (start: PipFocusStart) => boolean;
}

export function PlannerCard({ turn }: { turn: PlannerTurn }) {
  const app = useApp();
  const [d,set] = useState(turn.draft);
  const [editing,edit] = useState(d.needsReview);
  const [selected,select] = useState('');
  const [target,setTarget] = useState<StudySession>();
  const [error,warn] = useState('');
  const patch = (fields: Partial<PlannerDraft>) => { set({...d,...fields}); warn(''); };
  const focus = d.kind==='focus';
  const remove = d.kind==='remove';
  const timed = !focus || d.mode==='Countdown' || d.mode==='Custom';
  const subjectVisible = focus || d.blockType==='study' || d.blockType==='class';
  const subjects = app.subjects.filter(s=>!s.archived);
  const subjectId = subjectVisible ? d.subjectId : '';
  const subject = subjects.find(s=>s.id===subjectId);
  const matches = remove ? matchingBlocks(d,d.date ? app.readAgendaDateSessions(d.date) : app.sessions) : [];
  const [all,showAll] = useState(false);
  const choices = !remove ? [] : all || !matches.length ? [...app.sessions].sort((a,b)=>a.date.localeCompare(b.date)||a.startHour-b.startHour) : matches;
  const seriesIds = new Set(matches.map(s=>s.id.replace(/-\d{4}-\d\d-\d\d$/, '')));
  const canSuggest = !all && matches.length && (choices.length===1 ||
    (d.scope!=='one' && seriesIds.size===1 && matches[0].recurring));
  const current = choices.find(s=>s.id===selected) ?? (canSuggest ? choices[0] : undefined);
  const days = d.repeat==='daily' ? [0,1,2,3,4,5,6] : d.repeat==='weekly' ? d.days : [];
  const minutes = d.mode==='Pomodoro' && focus ? app.preferences.pomodoroFocusMin || 50 : timed ? d.minutes : undefined;
  const max = focus ? MAX_FOCUS_MINUTES : 1440;
  const title = d.title.trim() || (focus ? 'Focused Study Session' : '');
  const when = d.repeat==='daily' ? 'Daily' : d.repeat==='weekly' ? 'Every '+days.map(i=>dayNames[i]).join(', ') : 'Once';
  const summary = [days.length && d.endDate ? 'Through '+d.endDate : '',focus ? d.mode : d.blockType==='free'?'Free time':d.blockType[0].toUpperCase()+d.blockType.slice(1),
    subject?.name, !focus && d.date, !focus && d.time, minutes && minutes+' min', !focus && when].filter(Boolean).join(' · ');
  const apply = () => {
    if (!turn.allowed()) return warn('The workspace changed. Please send a fresh request.');
    if (remove) {
      if (!current) return warn('Choose the exact block to remove.');
      setTarget(current);
      return;
    }
    if (subjectId && !subject) return warn('Please pick a current subject.');
    if (timed && (!minutes || !Number.isInteger(minutes) || minutes<1 || minutes>max))
      return warn('Choose a duration from 1 to '+max+' minutes.');
    if (!title || title.length>160) return warn('Choose a title up to 160 characters.');
    const [hours,mins]=d.time.split(':').map(Number);
    const slot={date:d.date,startHour:hours+mins/60,durationHours:(minutes??0)/60,zone:Intl.DateTimeFormat().resolvedOptions().timeZone};
    if (!focus && (!validPlannerSlot(slot) || !d.repeat || (d.repeat==='weekly' && !days.length)))
      return warn('Choose a date, time and repeat pattern, including at least one day for weekly blocks.');
    if (!focus && days.length && d.invalidEnd) return warn('Choose a valid end date or select No end date.');
    if (!focus && days.length && !validSeriesEnd(d.date, days, d.endDate)) return warn(endHint);
    if (editing) {warn('');edit(false);return;}
    if (focus) {
      if (!turn.start({mode:d.mode, minutes, taskTitle:title, subjectId})) {
        warn('A timer is already active or has changed. Check Focus before starting another.');
        return;
      }
    } else {
      app.addSession({ title,subjectId,date:d.date,dayIndex:dayIndex(d.date),startHour:slot.startHour,
        durationHours:slot.durationHours,status:'upcoming',blockType:d.blockType,countsTowardStudy:subjectVisible,recurring:!!days.length },days,false,days.length ? d.endDate : '');
    }
    turn.finish((focus?'Started':'Scheduled')+' “'+title+'” · '+summary+'.');
  };
  if (d.kind==='end') return <SeriesEndCard turn={turn}/>;
  return <section className="sf-prompt" aria-label="Pip planner action">
    <h3>{remove?<Trash2 size={18}/>:focus?<Timer size={18}/>:<CalendarDays size={18}/>}
      {remove?'Choose the scheduled block':editing?focus?'How should I set the timer?':'When should I schedule it?':title}</h3>
    {remove ? <>
      {!matches.length && <p>I couldn’t find an exact match. Which block did you mean?</p>}
      <label>{matches.length && !all ? 'Matching blocks' : 'All scheduled blocks'}
        <select value={current?.id??''} onChange={e=>select(e.target.value)}>
          <option value="">Select a block</option>
          {choices.map(s=><option key={s.id} value={s.id}>{s.date} · {formatHourLabel(s.startHour)} · {s.title}{s.recurring?' · Repeats':''}</option>)}
        </select></label>
      {matches.length>0 && !all && <button onClick={()=>{showAll(true);select('');}}>Show all blocks</button>}
      {current && <p>{current.title} · {current.date} · {formatHourLabel(current.startHour)}{current.recurring?' · Repeats':''}</p>}
      {target && <RemoveBlock session={target} initial={d.scope} authorized={turn.allowed} close={scope=>{
        setTarget(undefined);
        if (scope) turn.finish('Removed '+(scope==='series'?'the entire series':scope==='future'?'this and future occurrences':'one block')+' for “'+target.title+'” · '+target.date+'.');
      }}/>}
    </> : editing ? <>
      <label>Title{focus?' (optional)':''}<input maxLength={160} value={d.title} placeholder={focus?'Focused Study Session':'Block title'} onChange={e=>patch({title:e.target.value})}/></label>
      <div className="sf-fields">
        {focus ? <label>Timer<select value={d.mode} onChange={e=>patch({mode:e.target.value as PlannerDraft['mode']})}>
          {['Countdown','Custom','Pomodoro','Stopwatch'].map(m=><option key={m}>{m}</option>)}</select></label> :
          <label>Block type<select value={d.blockType} onChange={e=>patch({blockType:e.target.value as PlannerDraft['blockType']})}>
            <option value="study">Study</option><option value="class">Class</option><option value="sleep">Sleep</option><option value="free">Free time</option>
          </select></label>}
        {subjectVisible && <label>Subject<select value={d.subjectId} onChange={e=>patch({subjectId:e.target.value})}>
          <option value="">Unassigned</option>{subjects.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {!focus && <>
          <label>Start date<input type="date" value={d.date} onChange={e=>patch({date:e.target.value,days:d.days.length?d.days:e.target.value?[dayIndex(e.target.value)]:[]})}/></label>
          <label>Start time<input type="time" value={d.time} onChange={e=>patch({time:e.target.value})}/></label></>}
        {timed && <label>Duration (min)<input type="number" min={1} max={max} value={d.minutes??''} onChange={e=>patch({minutes:Number(e.target.value)||undefined})}/></label>}
        {!focus && <label>Repeat<select value={d.repeat} onChange={e=>patch({repeat:e.target.value as PlannerDraft['repeat'],days:d.days.length?d.days:d.date?[dayIndex(d.date)]:[]})}>
          <option value="">Choose repeat</option><option value="once">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>}
      </div>
      {!focus && d.repeat && d.repeat!=='once' &&
        <label>End date (optional)<input type="date" min={d.date} value={d.endDate}
          onChange={e=>patch({endDate:e.target.value, invalidEnd:!e.target.value && d.invalidEnd})}/>
          {d.invalidEnd && <span role="alert">Which day should the repeats end? <button type="button" onClick={()=>patch({invalidEnd:false,endDate:''})}>No end date</button></span>}
          <span>{d.endDate ? 'Includes this day if scheduled.' : 'Leave blank to repeat indefinitely.'}</span>
        </label>}
      {!focus && d.repeat==='weekly' && <div className="sf-days" role="group" aria-label="Repeat each week on">
        {dayNames.map((day,i)=><button key={day} aria-label={day} aria-pressed={days.includes(i)}
          onClick={()=>patch({days:days.includes(i)?days.filter(x=>x!==i):[...days,i].sort()})}>{day.slice(0,3)}</button>)}</div>}
      {focus && !timed && <p>{minutes?'Uses your '+minutes+' minute Pomodoro setting.':'Stopwatch runs until you stop it.'}</p>}
    </> : <p>{summary}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="sf-actions">
      <button onClick={()=>turn.finish('Cancelled. No changes made.')}>Cancel</button>
      {!editing && !remove && <button onClick={()=>edit(true)}>Edit</button>}
      <button className="sf-apply" onClick={apply} disabled={remove&&!current}>
        {remove?<><Repeat size={15}/>Review deletion</>:editing?'Review':focus?'Start timer':'Add to planner'}</button>
    </div>
  </section>;
}

function SeriesEndCard({turn}:{turn:PlannerTurn}) {
  const app = useApp();
  // Hold the exact reviewed rule. A concurrent edit must invalidate the decision.
  const [rules] = useState(()=>app.recurringSeries.slice());
  const d = turn.draft;
  const matches = rules.filter(row => {
    const title = String(row.title || '').toLowerCase();
    const named = !!title && d.title.toLowerCase().includes(title);
    const bySubject = d.subjectId && row.studyflowSubjectId === d.subjectId;
    return named || (bySubject && (d.blockType!=='class' || row.blockType==='class'));
  });
  const [id,choose] = useState(matches.length===1 ? String(matches[0].id) : '');
  const rule = rules.find(row => String(row.id)===id);
  const [date,setDate] = useState(d.endDate);
  const [clear,setClear] = useState(d.clearEnd);
  const [error,setError] = useState('');
  const apply = () => {
    if (!rule || (!clear && !date)) return setError('Select a series and choose an end date or No end date.');
    const end=clear?'':date;
    if (!validSeriesEnd(String(rule.valid_from||''),recurringWeekdays(rule),end)) return setError(endHint);
    if (!turn.allowed() || !app.setSeriesEnd(rule,end)) return setError('The series changed. Please open a fresh request.');
    turn.finish('Updated “'+rule.title+'”'+(end?' to repeat through '+end+'.':' to repeat without an end date.'));
  };
  return <section className="sf-prompt" aria-label="Review end date">
    <h3><Repeat size={18}/>Change the end date</h3>
    <label>Recurring block<select value={id} onChange={e=>{choose(e.target.value);setError('');}}>
      <option value="">Choose a series</option>
      {rules.map(r=><option key={String(r.id)} value={String(r.id)}>{String(r.title)} · {recurringWeekdays(r).map(i=>dayNames[i].slice(0,3)).join(', ')} · {String(r.start_time)} · {String(r.valid_from||'')}</option>)}
    </select></label>
    {rule && <p>Current end date · {String(rule.valid_until || 'No end date')}</p>}
    <label>End date (inclusive)<input type="date" disabled={clear} value={clear?'':date}
      min={String(rule?.valid_from||'')} onChange={e=>{setDate(e.target.value);setError('');}}/></label>
    <label style={{display:'flex',alignItems:'center'}}><input type="checkbox" checked={clear}
      onChange={e=>{setClear(e.target.checked);setError('');}}/> No end date</label>
    <p>This changes the entire series. Individually edited blocks stay in place.</p>
    {error && <p role="alert">{error}</p>}
    <div className="sf-actions">
      <button onClick={()=>turn.finish('Cancelled. No changes made.')}>Cancel</button>
      <button className="sf-apply" disabled={!rule || (!clear && !date)} onClick={apply}>{clear?'Clear end date':'Save end date'}</button>
    </div>
  </section>;
}
