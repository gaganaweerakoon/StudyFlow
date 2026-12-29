import { useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { useAssistant } from '../../AssistantContext';
import { CatchUp } from '../../scheduling/CatchUp';
import BatchReview from '../actions/BatchReview';
import { choice, identity } from '../evidence';
import { EvidencePanel } from '../evidence/EvidencePanel';
import { pages, permitsPage } from './binding';
import { languages } from './useWorkspaceContext';
import type { Language, ScopedEntry } from './scoped';
import './context.css';

export function WorkspaceContext() {
  const panel = useAssistant().workspaceContextPanel;
  return <button type="button" className="pip-context-button" aria-haspopup="dialog"
    onClick={()=>panel.show(true)}>Context</button>;
}

const reasons = {
  study:'Study records · match tasks, decks and free time',
  notes:'Notes · cite pages you pin',
  files:'Attachments · read files you choose',
  memory:'Preferences · apply approved language and learning rules',
  history:'Recent chat · resolve follow-ups and avoid repeating questions',
};
const languageOptions = Object.entries(languages).map(([id,name])=><option value={id} key={id}>{name}</option>);
const minutes = (s:string) => Number(s.slice(0,2))*60+Number(s.slice(3));
const clock = (n:number) => [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
const describe = (rule:ScopedEntry['rule']) => {
  switch(rule.kind) {
    case 'language':return languages[rule.language];
    case 'hints':return 'Give hints first';
    case 'protectedTime':return 'Keep '+clock(rule.start)+'–'+clock(rule.end)+' free';
    case 'checkpoint':return 'Resume at page '+(rule.pageIndex+1)+(rule.cue?' · '+rule.cue:'');
  }
};

function SubjectMemory() {
  const pip=useAssistant();
  const panel=pip.workspaceContextPanel;
  const input=panel.read();
  const {profile,subject,app}=input;
  const [language,setLanguage]=useState<Language>('en');
  const [expiry,setExpiry]=useState('');
  const [cue,setCue]=useState('');
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const rows=app.preferences.pipScopedMemory?.entries.filter(e=>e.profile===profile && e.workspace===profile && e.subject===subject) ?? [];
  const pins=pages(input,'Resume').pins;
  const pin=pins.length===1 ? pins[0] : undefined;
  const expiresAt=expiry ? Date.parse(expiry) : undefined;
  const invalid=expiresAt!==undefined && !(expiresAt>Date.now());
  function save(rule:ScopedEntry['rule']) {
    if (invalid || (rule.kind==='checkpoint' && !pin)) return;
    const source=rule.kind==='checkpoint' && pin ? {kind:'note' as const,id:pin.key.id,
      revision:pin.key.revision,edition:pin.key.kind} : {kind:'user' as const};
    void panel.edit(rule.kind,{rule,source,...(expiresAt ? {expiresAt} : {})});
  }
  function resume(row:ScopedEntry) {
    if (row.rule.kind!=='checkpoint' || row.source.kind!=='note' || !permitsPage(panel.read(),row.source,row.rule.pageIndex)) return;
    const {id}=row.source;
    const note=app.notes.find(n=>n.id===id);
    if (!note) return;
    const key={profile,id:note.id,revision:note.updatedAt,kind:row.source.edition==='pdf'?'pdf' as const:'note' as const,
      pageIndex:row.rule.pageIndex,origin:'pin' as const};
    pip.evidence.change({documents:[choice(note)],mode:'source',pins:[identity(key)]});
    panel.close();
    pip.setChatTopic('');
  }
  return <details><summary>Subject preferences and resume points</summary>
    <p>Saved rules apply to this subject until they expire. Forget removes the current rule. Older backups may retain it.</p>
    {rows.map(row=>{
      const active=row.expiresAt===undefined || Date.now()<row.expiresAt;
      const available=row.rule.kind!=='checkpoint' || (row.source.kind==='note' && permitsPage(input,row.source,row.rule.pageIndex));
      return <div key={row.id}>
        <span>{active && available ? describe(row.rule) : active ? 'Source changed or excluded. Review it again.' : 'Expired '+row.rule.kind}</span>
        {row.expiresAt && <small> · {new Date(row.expiresAt).toLocaleString()}</small>}
        {active && available && row.rule.kind==='checkpoint' && <button onClick={()=>resume(row)}>Resume</button>}
        <button onClick={()=>void panel.edit(row.rule.kind)}>Forget {row.rule.kind}</button>
      </div>;
    })}
    <label>Expires locally (optional)<input type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
    {invalid && <p role="alert">Choose a future time.</p>}
    <label>Saved language<select value={language} onChange={e=>setLanguage(e.target.value as Language)}>{languageOptions}</select></label>
    <button disabled={invalid} onClick={()=>save({kind:'language',language})}>Review language</button>
    <button disabled={invalid} onClick={()=>save({kind:'hints'})}>Review hints first</button>
    <div><label>Keep free from<input type="time" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Until<input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></label>
      <button disabled={invalid || !start || !end || start>=end}
        onClick={()=>save({kind:'protectedTime',start:minutes(start),end:minutes(end)})}>Review protected time</button></div>
    {pin ? <><label>Resume cue (optional)<input maxLength={120} value={cue} onChange={e=>setCue(e.target.value)}/></label>
      <button disabled={invalid} onClick={()=>save({kind:'checkpoint',pageIndex:pin.ref.pageIndex,...(cue.trim()?{cue:cue.trim()}:{})})}>
        Review resume point · page {pin.ref.pageIndex+1}</button></> : <p>Pin one readable page in this subject to save a resume point.</p>}
  </details>;
}

function ReviewWindow() {
  const panel=useAssistant().workspaceContextPanel;
  const [date,setDate]=useState(panel.slot?.date??'');
  const [start,setStart]=useState(panel.slot?clock(panel.slot.start):'');
  const [end,setEnd]=useState(panel.slot?clock(panel.slot.end):'');
  return <details><summary>Available review window{panel.slot && ' · '+panel.slot.date+' '+clock(panel.slot.start)+'–'+clock(panel.slot.end)}</summary>
    <p>For a timed practice request, choose an uninterrupted window in {panel.read().zone}. Pip checks the calendar before review and save.</p>
    <label>Review date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>Available from<input type="time" value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Available until<input type="time" value={end} onChange={e=>setEnd(e.target.value)}/></label>
    <button disabled={!date || !start || !end || start>=end} onClick={()=>panel.changeSlot({date,start:minutes(start),end:minutes(end)})}>Use this window</button>
    {panel.slot && <button onClick={()=>panel.changeSlot()}>Remove window</button>}
  </details>;
}

// The provider owns this dialog even when the chat header is replaced by a
// floating composer. No permissions or source material cross the window bridge.
export function WorkspaceDialog() {
  const pip=useAssistant();
  const app=useApp();
  const p=pip.workspaceContextPanel;
  const ref=useRef<HTMLDialogElement>(null);
  const {result,open,subject,topic}=p;
  const {policy,temporary}=p.read();
  const [visited,setVisited]=useState(false);
  const visible=open && !result?.group;
  useLayoutEffect(()=>{
    if (!visible) return;
    setVisited(true);
    const el=ref.current!;
    el.showModal();
    return ()=>el.close();
  },[visible]);
  const subjects=policy.study ? app.subjects.filter(s=>!s.archived) : [];
  const topics=subjects.find(s=>s.id===subject)?.chapters.flatMap(c=>c.archived?[]:c.topics)??[];
  const regular=policy.study && !temporary;
  return <>
    {open && result?.group && <BatchReview key={result.group.batch.operation} {...result.group}
      onSubmitting={p.submitted} onReconcile={p.reconcile} onSaved={p.saved} onCancel={p.close}/>}
    <dialog className={visible?"pip-review pip-workspace":"pip-workspace"} ref={ref} aria-label="Pip context" onCancel={e=>{
      if(e.target===e.currentTarget){e.preventDefault();p.close();}
    }}>
      <header><strong>On this device</strong><h2>{result?'Pip’s reply':'What Pip can use'}</h2>
        {temporary && <p>Temporary chat · no saved preferences, history or workspace changes</p>}</header>
      <section>
        {visible && <>
          {result && <div className="pip-local-answer">
            <pre>{result.text}</pre>
            {result.citation && <button onClick={()=>{p.close();pip.setChatTopic(p.question);}}>{result.citation}</button>}
            {result.choices?.map((label,i)=><p key={i}>{label}</p>)}
            {result.dismiss && <button onClick={()=>{result.dismiss?.();p.close();}}>Dismiss suggestion</button>}
            {result.receipt?.kind==='verified' && <>
              {result.receipt.links.map((link,i)=><p key={i}>{link.label} · {link.itemId || link.route} {link.calendarDate}</p>)}
              {result.receipt.inverses.map(row=><button key={row.id} onClick={()=>void p.undo(row)}>Review undo · {row.change.kind==='undoBlock' && row.change.before.title}</button>)}
            </>}
          </div>}
          <details open={!result}><summary>Sources and permissions</summary>
            <label><input type="checkbox" checked={pip.includeContext} onChange={e=>pip.setIncludeContext(e.target.checked)}/>Use StudyFlow context</label>
            {Object.entries(reasons).map(([name,reason])=>{
              const key=name as keyof typeof reasons;
              return <label key={name}><input type="checkbox" checked={policy[key]} disabled={temporary || (!pip.includeContext && key!=='files') ||
                (key==='memory' && app.preferences.pipMemoryEnabled===false)} onChange={e=>pip.updatePipPrivacy({[key]:e.target.checked})}/>{reason}</label>;
            })}
            <p>History stays out when another source is excluded. Change persistent permissions in a regular chat.</p>
          </details>
          {policy.study && <label>Current subject<select value={subject} onChange={e=>p.changeSubject(e.target.value)}>
            <option value="">All subjects · ask if ambiguous</option>{subjects.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>}
          {subject && regular && <>
            <label>Card destination<select value={topic} onChange={e=>p.changeTopic(e.target.value)}>
              <option value="">Choose a topic</option>{topics.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
            {policy.memory && <><label>Language for this chat<select value={p.session??''} onChange={e=>p.changeSession(e.target.value as Language || undefined)}>
              <option value="">Use saved preference</option>{languageOptions}</select></label>
              <SubjectMemory key={subject}/></>}
            <ReviewWindow key={subject}/>
          </>}
          {policy.notes && <details><summary>Review and pin pages</summary>
            <EvidencePanel {...pip.evidence} materials={app.notes.filter(n=>!subject||n.subjectId===subject)}
              topic={p.question} result={pages(p.read(),p.question)}/>
          </details>}
          {regular && <button onClick={p.checkSaved}>Check last save</button>}
        </>}
        {visited && regular && <CatchUp onCalendar={p.setCalendar}/>}
      </section>
      <footer><button type="button" onClick={p.close}>Done</button></footer>
    </dialog>
  </>;
}
