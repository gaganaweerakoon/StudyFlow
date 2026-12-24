import React, {useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useApp} from '../../context/AppContext';
import type {FocusHistoryItem} from '../../types/studyflow';
import {localClock} from '../../study/intervals';
import {possibleOverlap,studyRecord} from '../../utils/studyRecords';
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
  const {subjects,tasks,focusHistory,saveStudyRecord}=useApp();
  const recordZone = original?.interval?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock=localClock(recordZone);
  const start=clock(original?.startedAtMs ?? Date.now()-1800000);
  const duration=Math.round((original?.durationMinutes ?? 30)*60);
  const [id]=useState(()=>original?.id ?? 'study-'+crypto.randomUUID());
  const [subject,setSubject]=useState(original?.subjectId || subjects.find(s=>!s.archived)?.id || '');
  const [task,setTask]=useState(original?.taskId ?? '');
  const [completed,setCompleted]=useState(false);
  const [warning,setWarning]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const input='block w-full border border-[var(--border-strong)] rounded-lg p-2 text-sm mt-1 bg-[var(--bg-surface)]';
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !saveStudyRecord) return;
    const form=new FormData(event.currentTarget);
    setError('');
    try {
      const linked=tasks.find(t=>t.id===task && t.subjectId===subject);
      if (task && !linked) throw Error('Choose a task in this subject or select No task.');
      const seconds=Number(form.get('hours'))*3600+Number(form.get('minutes'))*60+Number(form.get('seconds'));
      const entry=studyRecord(id,{subjectId:subject,task:linked,date:String(form.get('date')),time:String(form.get('time')),seconds,zone:recordZone},original);
      if (!warning && possibleOverlap(entry,focusHistory)) {
        setWarning('Possible duplicate or overlap with another study record. Check the time before saving both.');
        return;
      }
      setBusy(true);
      await saveStudyRecord(entry,original,completed);
      close();
    } catch(e) {setError(String(e));setBusy(false);}
  }
  return <Dialog>
    <h2 className="font-semibold text-xl">{original?'Edit study record':'Log study time'}</h2>
    <form className="space-y-3 text-sm" onSubmit={submit} onChange={()=>setWarning('')}>
      <div className="grid grid-cols-2 gap-3">
        <label>Date<input className={input} name="date" type="date" required defaultValue={original?.startedAtMs ? start.slice(0,10) : original?.completedAt.slice(0,10) ?? start.slice(0,10)} /></label>
        <label>Start time<input className={input} name="time" type="time" step="1" required defaultValue={original && !original.startedAtMs ? '' : start.slice(11)} /></label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(['hours','minutes','seconds'] as const).map((name,i)=><label key={name} className="capitalize">{name}
          <input className={input} type="number" min="0" max={i===0?24:59} name={name} required
            defaultValue={[Math.floor(duration/3600),Math.floor(duration/60)%60,duration%60][i]} /></label>)}
      </div>
      {original?.interval?.breaks.length ? <p>Changing the start or duration replaces the recorded pauses with one continuous interval.</p>:null}
      <label className="block">Subject<select className={input} required value={subject} onChange={e=>{setSubject(e.target.value);setTask('');setCompleted(false);}}>
        <option value="">Choose a subject</option>
        {subjects.filter(s=>!s.archived || s.id===original?.subjectId).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      <label className="block">Task (optional)<select className={input} value={task} onChange={e=>{setTask(e.target.value);setCompleted(false);}}>
        <option value="">No task</option>
        {tasks.filter(t=>t.subjectId===subject).map(t=><option value={t.id} key={t.id}>{t.title}</option>)}
      </select></label>
      {task && <label className="flex items-center gap-2"><input type="checkbox" checked={completed} onChange={e=>setCompleted(e.target.checked)}/> Mark task complete</label>}
      {error && <p role="alert">{error}</p>}
      {warning && <p role="alert">{warning}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" className={button} onClick={close} disabled={busy}>Cancel</button>
        <button className={primary} disabled={busy}>{busy?'Saving…':warning?'Save despite overlap':'Save study time'}</button>
      </div>
    </form>
  </Dialog>;
}
