import { CalendarSync } from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { apply, undo } from './changes';
import { describe, eligible, clock, preview, blocked, time, type Preview } from './plan';
import { evidence, kind, taskLinks, type Kind } from './lessons';

const eventName = 'studyflow:pip-recover';

export function RecoveryButton({compact=false}:{compact?:boolean}) {
  return <button type="button" className={compact?"pip-trigger-btn pip-recovery-btn":"pip-reuse-btn self-start"} title="Recover a missed lesson" aria-label="Recover a missed lesson" aria-haspopup="dialog"
    onClick={() => window.dispatchEvent(new CustomEvent('studyflow:open-recovery'))}>
    {compact?<CalendarSync size={16}/>:"Recover a missed lesson"}
  </button>;
}

export function RecoveryDialog() {
  const app = useApp();
  const latest = useRef(app);
  const read = () => latest.current;
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [saving,setSaving] = useState(false);
  const [id,setId] = useState('');
  const [type,setType] = useState<Kind>('unknown');
  const [minutes,setMinutes] = useState('');
  const [expiry,setExpiry] = useState('');
  const [available,setAvailable] = useState(false);
  const [plan,setPlan] = useState<Preview>();
  const [receipt,setReceipt] = useState<ReturnType<typeof apply>>();
  const [message,setMessage] = useState('');
  const [open,setOpen] = useState(false);

  function choose(value: string) {
    const current = read();
    const row = current.sessions.find(s => s.id === value);
    const known = row && evidence(row,taskLinks(row,current.tasks)[0]).minutes;
    setId(value);
    setType(row ? kind(row) : 'unknown');
    setAvailable(false);
    setMinutes(known ? String(known) : '');
    setExpiry('');
    setPlan(undefined);
    setMessage('');
  }

  useLayoutEffect(() => { latest.current = app; });
  useLayoutEffect(() => {
    function show(value: string) {
      if (!dialog.current || busy.current || dialog.current.open) return false;
      choose(value);
      setOpen(true);
      dialog.current.showModal();
      return true;
    }
    const start = () => show('');
    function recover(event: Event) {
      const value = (event as CustomEvent).detail?.sessionId;
      if (event.defaultPrevented || !event.cancelable || typeof value !== 'string' || !value) return;
      const current = read();
      const rows = current.sessions.filter(s => s.id === value);
      if (rows.length === 1 && eligible(rows[0],clock(current,Date.now()).minute) && show(value)) event.preventDefault();
    }
    window.addEventListener('studyflow:open-recovery',start);
    window.addEventListener(eventName,recover);
    return () => {
      window.removeEventListener('studyflow:open-recovery',start);
      window.removeEventListener(eventName,recover);
    };
  },[]);

  async function change(index?: number) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage('');
    const reverting = index === undefined;
    try {
      if (reverting && receipt) {
        undo(read,flushSync,receipt);
        setReceipt(undefined);
      } else if (plan && index !== undefined) {
        setReceipt(apply(read,flushSync,plan,index));
      } else return;
      choose('');
      try {
        await read().confirmCompanionSnapshot();
        setMessage(reverting ? 'Recovery undone.' : 'Scheduled in Planner. Nothing was marked complete.');
      } catch {
        setMessage('Planner changed in memory. Saving could not be verified. Check Planner before closing StudyFlow.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Check Planner and preview again.');
      setPlan(undefined);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const {zone,minute} = open ? clock(app,Date.now()) : {zone:'',minute:0};
  const rows = open ? app.sessions.filter(s => eligible(s,minute)).sort((a,b) =>
    b.date.localeCompare(a.date) || b.startHour-a.startHour) : [];
  const selected = rows.find(s => s.id === id);
  const info = selected && evidence(selected,taskLinks(selected,app.tasks)[0]);
  return <dialog ref={dialog} aria-labelledby="recovery-title" onCancel={e => {if (busy.current) e.preventDefault();}}
    onClose={() => setOpen(false)}
    className="m-auto w-[min(94vw,560px)] max-h-[85vh] overflow-auto rounded-2xl bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xl backdrop:bg-black/40">
    {open && <div className="p-5 space-y-4 text-sm">
      <div className="flex justify-between items-center">
        <h2 id="recovery-title" className="font-semibold text-lg">Recover a missed lesson</h2>
        <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p className="text-xs text-[var(--text-secondary)]">Local preview · {zone} · No message sent to Gemini</p>
      <p role="status">{saving ? 'Checking local save…' : message}</p>
      {receipt && <div className="p-3 rounded-xl bg-[var(--accent-soft)]">
        {describe(receipt.after)}
        <button className="block underline mt-1" disabled={saving} onClick={() => void change()}>Undo last recovery</button>
      </div>}
      <fieldset disabled={saving} className="space-y-3 min-w-0" onChange={() => {setPlan(undefined); setMessage('');}}>
        {!rows.length ? <p>No past unfinished study sessions found.</p> :
          <label className="block">Which lesson did you miss?
            <select className="block w-full border rounded-lg p-2 mt-1 bg-[var(--bg-surface)]" value={id}
              onChange={e => choose(e.target.value)}>
              <option value="">Choose a past lesson</option>
              {rows.map(s => <option key={s.id} value={s.id}>{app.subjects.find(x=>x.id===s.subjectId)?.name} · {describe(s)} · {s.status}</option>)}
            </select>
          </label>}
        {selected && <>
          {kind(selected) === 'unknown' ?
            <label className="block">Lesson type
              <select className="ml-2 bg-[var(--bg-surface)] border rounded p-1" value={type} onChange={e => setType(e.target.value as Kind)}>
                <option value="unknown">Choose type</option><option value="recording">Recording</option><option value="live">Fixed live class</option>
              </select>
            </label> : <p>{type === 'live' ? 'Fixed live class · keep the original' : 'Recording · move this block'}</p>}
          <p>{info?.deferred ? 'Deferred lesson. Check its release first.' :
            'Replay access is unverified. '+(info?.minutes ? 'Check the saved length.' : 'Recording length unknown. Enter the verified length.')}</p>
          <label className="block">Whole recording (minutes)
            <input className="ml-2 w-24 rounded border p-1" type="number" min="1" step="1"
              value={minutes} onChange={e => setMinutes(e.target.value)} />
          </label>
          <label className="block">Verified expiry, if any
            <input className="block rounded border p-1" type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} />
          </label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={available}
            onChange={e => setAvailable(e.target.checked)} />
            I missed this lesson and checked replay access, length, deadlines and prerequisites{info?.practical ? ', including practical release' : ''}.
          </label>
          <button className="px-3 py-2 rounded-lg bg-[var(--accent-soft)] font-semibold" type="button"
            onClick={() => setPlan(preview(read(),{id,type,minutes:Number(minutes),expiry,available}))}>Preview times</button>
        </>}
      </fieldset>
      {plan && <section className="space-y-2" aria-live="polite">
        {plan.details.map(d => <p key={d}>{d}</p>)}
        {!plan.slots.length && plan.reasons.map(r => <p key={r}>{r}</p>)}
        {plan.slots.map((slot,i) => {
          const why = blocked(app,plan,slot);
          return <div key={i} className="rounded-xl p-3 border space-y-2">
            <p className="font-semibold">{i ? 'Alternative' : 'Earliest'} · {slot.date} · {time(slot.start)}–{time(slot.end)}</p>
            <p>Keep clear until {time(slot.end+30)}.</p>
            {why ? <p>Preview only. {why}</p> :
              <button type="button" className="rounded-lg px-3 py-2 bg-[var(--accent)] text-white"
                disabled={saving} onClick={() => void change(i)}>Confirm {slot.date} at {time(slot.start)}</button>}
          </div>;
        })}
        {!!plan.rejected.length && <details><summary>Why other dates failed ({plan.rejected.length})</summary>
          {plan.rejected.map(r => <p className="mt-1" key={r}>{r}</p>)}</details>}
      </section>}
    </div>}
  </dialog>;
}
