import {Check, Clock3, X} from 'lucide-react';
import {Button} from '../ui/button';
import {ChoiceSelect, WorkDialog} from '../work/Controls';
import {useCalendarZone} from '../../study/calendarZone';
import './recordEditor.css';
import React, {useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useApp} from '../../context/AppContext';
import type {FocusHistoryItem} from '../../types/studyflow';
import {localClock} from '../../study/intervals';
import {possibleOverlap,recordSeconds,recordStart,studyRecord} from '../../utils/studyRecords';
import {formatFocusElapsedSeconds} from '../../utils/focusTimerLogic';

const button = 'rounded-lg px-3 py-2 border border-[var(--border-strong)] text-sm font-medium';
const primary = button+' bg-[var(--accent)] text-white';
function Dialog({children}:React.PropsWithChildren) {
  const ref=useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(()=>{ref.current?.showModal();},[]);
  return createPortal(<dialog ref={ref} onCancel={e=>e.preventDefault()}
    className="m-auto max-w-[94vw] w-[420px] max-h-[90vh] rounded-2xl p-5 bg-[var(--bg-surface)] text-[var(--text-primary)] backdrop:bg-black/50 shadow-xl space-y-4">
    {children}
  </dialog>,document.body);
}

export function InterruptedFocus() {
  const {focusTimer:timer,subjects,resetFocusTimer,toggleFocusRunning,triggerCompleteFocusSession,setRoute}=useApp();
  const [show,setShow]=useState(()=>!timer.completionModalOpen && timer.phase==='focus' && !timer.running &&
    !!(timer.startedAtMs || timer.elapsedSeconds));
  const [discard,setDiscard]=useState(false);
  if (!show) return null;
  return <Dialog>
    <h2 className="font-semibold text-xl">Interrupted focus session</h2>
    <p>{subjects.find(s=>s.id===timer.subjectId)?.name} · {timer.taskTitle}</p>
    <p>Recovered <strong>{formatFocusElapsedSeconds(timer.elapsedSeconds)}</strong> of active study. The timer is paused. Time away was excluded.</p>
    {discard ? <>
      <p>Discard the recovered time permanently?</p>
      <button className={button} onClick={()=>setDiscard(false)}>Go back</button>
      <button className={button} onClick={()=>{resetFocusTimer();setShow(false);}}>Confirm discard</button>
    </> : <div className="flex flex-wrap gap-2">
      <button className={primary} onClick={()=>{setRoute('focus');toggleFocusRunning();setShow(false);}}>Resume</button>
      <button className={button} disabled={!timer.elapsedSeconds} onClick={()=>{setRoute('focus');triggerCompleteFocusSession();setShow(false);}}>Save elapsed work</button>
      <button className={button} onClick={()=>{setRoute('focus');setShow(false);}}>Review paused timer</button>
      <button className={button} onClick={()=>setDiscard(true)}>Discard</button>
    </div>}
  </Dialog>;
}

export function StudyRecordEditor({original,close}:{original?:FocusHistoryItem;close:()=>void}) {
  const {subjects,tasks,focusHistory,saveStudyRecord,pushToast,focusTimer}=useApp();
  const calendar=useCalendarZone();
  const [zone]=useState(original?.interval?.zone ?? calendar.zone);
  const clock=localClock(zone);
  const [start]=useState(()=>original ? recordStart(original) : Date.now()-1800000);
  const stamp=start==null ? '' : clock(start);
  const duration=original ? recordSeconds(original) : 1800;
  const [id]=useState(()=>original?.id ?? 'study-'+crypto.randomUUID());
  const [subject,setSubject]=useState(original?.subjectId ?? subjects.find(s=>!s.archived)?.id ?? '');
  const [task,setTask]=useState(original?.taskId ?? '');
  const [title,setTitle]=useState(original?.taskTitle ?? '');
  const [rating,setRating]=useState(original?.qualityRating ?? 0);
  const [completed,setCompleted]=useState(false);
  const [warning,setWarning]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const available=tasks.filter(t=>t.subjectId===subject);
  const linked=available.find(t=>t.id===task);
  const heading=original?'Edit study session':'Log study time';
  const dismiss=()=>{if (!busy) close()};
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !saveStudyRecord) return;
    const form=new FormData(event.currentTarget);
    setError('');
    try {
      if (task && !linked) throw Error('Choose a task in this subject or select No task.');
      const seconds=Number(form.get('hours'))*3600+Number(form.get('minutes'))*60+Number(form.get('seconds'));
      const entry=studyRecord(id,{title,rating,subjectId:subject,task:linked,date:String(form.get('date')),
        time:String(form.get('time')),seconds,zone},original);
      if (!warning && possibleOverlap(entry,focusHistory)) {
        setWarning('This may overlap another session. Check the time before saving both.');
        return;
      }
      setBusy(true);
      await saveStudyRecord(entry,original,completed);
      close();
      pushToast(original?'Study session updated':'Study time logged');
    } catch(e) {setError(e instanceof Error ? e.message : String(e));setBusy(false);}
  }
  return <WorkDialog label={heading} onDismiss={dismiss}>
    <form className="record-editor" onSubmit={submit} onChange={()=>{setWarning('');setError('')}}>
      <header>
        <span><Clock3 size={20}/></span>
        <div><h2>{heading}</h2><p>{original ? original.mode+' · ' : ''}{zone.replaceAll('_',' ')}</p></div>
        <Button aria-label="Close editor" type="button" size="icon-sm" variant="ghost" disabled={busy} onClick={dismiss}><X/></Button>
      </header>
      <fieldset disabled={busy}>
        <label>Topic<input name="title" placeholder={linked?.title || 'Independent study'}
          value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <div className="record-pair">
          <label>Date<input name="date" type="date" required max={clock(Date.now()).slice(0,10)}
            defaultValue={stamp.slice(0,10) || original?.completedAt.slice(0,10)} /></label>
          <label>Start time{start==null?' (optional)':''}<input name="time" type="time" step="1" required={start!=null}
            defaultValue={stamp.slice(11)} /></label>
        </div>
        <div className="record-duration">
          <div><strong>Logged time</strong>{original && <small>Saved · {duration===0 && original.durationMinutes>0 ? '<1s' : formatFocusElapsedSeconds(duration)}</small>}</div>
          <div className="record-fields">
            {['Hours','Minutes','Seconds'].map((name,i)=><label key={name}>
              <input type="number" min="0" max={i===0?Math.max(24,Math.floor(duration/3600)):59} name={name.toLowerCase()} required
                defaultValue={[Math.floor(duration/3600),Math.floor(duration/60)%60,duration%60][i]} />{name}
            </label>)}
          </div>
          {!!original?.interval?.breaks.length && start!=null && <p>Changing the date, start or duration replaces recorded pauses with one continuous session.</p>}
        </div>
        <div className="record-pair">
          <div>Subject
            <ChoiceSelect label="Subject" value={subject} onChange={value=>{setSubject(value);setTask('');setCompleted(false)}}>
              <option value="" disabled={original?.subjectId!==''}>{original?.subjectId===''?'Unassigned':'Choose a subject'}</option>
              {subjects.filter(s=>!s.archived || s.id===original?.subjectId).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </ChoiceSelect>
          </div>
          <div>Linked task
            <ChoiceSelect label="Linked task" value={task} onChange={value=>{setTask(value);setCompleted(false)}}>
              <option value="">No task</option>
              {task && !linked && <option value={task}>Unavailable task</option>}
              {available.map(t=><option value={t.id} key={t.id}>{t.title}</option>)}
            </ChoiceSelect>
          </div>
        </div>
        {linked && linked.status!=='done' && <label className="record-complete"><input type="checkbox" checked={completed}
          onChange={e=>setCompleted(e.target.checked)}/> Mark linked task complete</label>}
        <fieldset className="record-rating"><legend>Focus rating</legend>
          {['Unrated','20%','40%','60%','80%','100%'].map((label,i)=><label key={label}>
            <input type="radio" name="rating" checked={rating===i} onChange={()=>setRating(i)}/><span>{label}</span>
          </label>)}
        </fieldset>
      </fieldset>
      <footer>
        {(focusTimer.running || error || warning) && <p role="alert">{focusTimer.running?'Pause your timer before saving a session.':error || warning}</p>}
        <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy || focusTimer.running}><Check/>{busy?'Saving…':warning?'Save despite overlap':'Save study time'}</Button>
      </footer>
    </form>
  </WorkDialog>;
}
